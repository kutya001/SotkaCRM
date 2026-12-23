// Проверка пакета «Деньги» (миграции 072, 073): ставка 0% — «не начислять», несколько «Выплат ЗП» за месяц,
// проверка полей при правке операции и подключения, расчетный месяц в обеих колонках, нет создания подключения в обход.
// Запуск: node --experimental-strip-types scripts/verify-payroll-rules.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONNECTION_PERCENT, DEFAULT_MAINTENANCE_PERCENT, percentOr, rateFromRpc } from '../lib/payroll/rates.ts';
import { accrualSkipNotes, parseAccrualSkips } from '../lib/payroll/accrual-skips.ts';
import { ConnectionUpdateSchema, PayoutUpdateSchema } from '../lib/validations/index.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- Ставка: 0 — это ставка, по умолчанию — только когда ее нет -------------------------------------------
{
  const def = { connectionPercent: DEFAULT_CONNECTION_PERCENT, maintenancePercent: DEFAULT_MAINTENANCE_PERCENT };
  assert.deepEqual(def, { connectionPercent: 30, maintenancePercent: 10 });
  assert.deepEqual(rateFromRpc([{ connection_percent: 0, maintenance_percent: 0 }]), { connectionPercent: 0, maintenancePercent: 0 });
  assert.deepEqual(rateFromRpc([{ connection_percent: '0.00', maintenance_percent: '12.50' }]), { connectionPercent: 0, maintenancePercent: 12.5 });
  assert.deepEqual(rateFromRpc({ connection_percent: 25, maintenance_percent: 5 }), { connectionPercent: 25, maintenancePercent: 5 });
  for (const empty of [[], null, undefined, [{}], [{ connection_percent: null, maintenance_percent: null }]]) {
    assert.deepEqual(rateFromRpc(empty), def, 'ставка не задана');
  }
  assert.equal(percentOr('', 30), 30);
  assert.equal(percentOr('x', 30), 30);
  assert.equal(percentOr(-1, 30), 30);

  // `|| 30` превращает 0% в 30%
  for (const f of ['lib/services/connections.ts', 'lib/services/connection-notifications.ts', 'app/connections/actions.ts', 'app/connections/page.tsx']) {
    assert.ok(!/percent\)?\s*\|\|/i.test(read(f)), `${f}: ставка 0% заменяется значением по умолчанию`);
  }
}

// --- Правка операции ЗП -----------------------------------------------------------------------------------
{
  const ok = (v) => PayoutUpdateSchema.safeParse(v).success;
  assert.ok(ok({ amount: 100.5, settlement_month: '2026-12', actual_date: '2026-12-23', note: 'x' }));
  assert.ok(ok({ note: null }));
  assert.ok(ok({ status: 'completed' }));
  for (const bad of [
    null,
    {},
    { amount: 0 },
    { amount: -5 },
    { amount: 'abc' },
    { amount: 1e12 },
    { settlement_month: '2026-13' },
    { settlement_month: '' },
    { actual_date: '2026-02-31' },
    { actual_date: '23.12.2026' },
    { status: 'whatever' },
    { user_id: 'x', note: 'x' },
    { operation_type: 'payout' },
  ]) {
    const r = PayoutUpdateSchema.safeParse(bad);
    assert.ok(!r.success, `принято: ${JSON.stringify(bad)}`);
    if (bad) assert.match(r.error.issues[0].message, /[а-я]/i, `сообщение по-русски: ${JSON.stringify(bad)}`);
  }
  const svc = read('lib/services/payouts.ts');
  const fn = svc.slice(svc.indexOf('export async function updatePayout('), svc.indexOf('export async function createPayout('));
  assert.ok(fn.includes('patch.settlement_month =') && fn.includes('patch.accrual_month ='), 'месяц — в обеих колонках');
}

// --- Правка подключения -----------------------------------------------------------------------------------
{
  const ok = (v) => ConnectionUpdateSchema.safeParse(v).success;
  assert.ok(ok({ client_status: 'готов' }));
  assert.ok(ok({ maintenance_months_total: 24 }));
  for (const bad of [
    {},
    { client_status: 'расторгнут' },
    { maintenance_months_total: 0 },
    { maintenance_months_total: 25 },
    { maintenance_months_total: 1.5 },
    { connection_fee_amount: 100000 },
    { plan_price: 1 },
    { manager_id: '00000000-0000-4000-8000-000000000001' },
  ]) {
    assert.ok(!ok(bad), `принято: ${JSON.stringify(bad)}`);
  }
}

// --- Подключение не создается в обход подтверждения ---------------------------------------------------------
{
  assert.ok(!read('app/api/v1/connections/route.ts').includes('export async function POST('), 'POST /api/v1/connections удален');
  assert.ok(!read('lib/auth/permissions-catalog.ts').includes('connections.create'), 'право без применения');
}

// --- Причины пропуска и миграции ----------------------------------------------------------------------------
{
  const notes = accrualSkipNotes(parseAccrualSkips({ connection_zero_rate: 2, maintenance_zero_rate: 1 }));
  assert.equal(notes.length, 2);
  for (const n of notes) assert.ok(n.includes('ставка') && n.includes('0%'));

  const sql = read('supabase/migrations/072_zero_rate_and_repeat_payouts.sql');
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/i, '072 применяется через MCP без ручного подтверждения');
  assert.ok(sql.includes('COALESCE(v_conn.connection_fee_percent, v_conn_pct, 30)'));
  assert.ok(sql.includes('COALESCE(v_maint_pct, 10)'));
  assert.ok(sql.includes('NOT v_has_bonus AND NOT v_zero_bonus'), 'сопровождение не ждет бонуса при ставке 0%');
  assert.ok(sql.includes('CHECK (amount >= 0)'));
  assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));
  assert.ok(read('supabase/migrations/073_allow_repeat_salary_payout.sql').includes('DROP INDEX IF EXISTS public.idx_payouts_unique_salary_period'));
}

console.log('verify-payroll-rules: OK');
