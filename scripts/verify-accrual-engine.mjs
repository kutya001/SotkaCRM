// Проверка пакета «Единый движок начислений» (миграция 066): одна SQL-функция для обеих кнопок,
// бонус только при платном тарифе (2-а), срок сопровождения подряд с доначислением и сгоранием (8-а),
// уволенные без сопровождения (7-а), передача продавца без сброса подключения (1-а), причины пропуска.
// Запуск: node --experimental-strip-types scripts/verify-accrual-engine.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isPaidPlan, isTrialPlan, paidPlanPrice } from '../lib/payroll/paid-plan.ts';
import { ACCRUAL_SKIP_KEYS, accrualSkipNotes, parseAccrualSkips } from '../lib/payroll/accrual-skips.ts';
import { addMonthsISO } from '../lib/utils/format.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- Платный тариф (2-а) -----------------------------------------------------------------------------------
{
  assert.equal(isTrialPlan('PLN-ПРОБНЫЙТАРИФ', 'Пробный тариф'), true);
  assert.equal(isTrialPlan('PLN-X', 'Пробный'), true, 'по названию');
  assert.equal(isTrialPlan('PLN-BIZ', 'Бизнес'), false);
  assert.equal(isPaidPlan({ plan_id: 'PLN-BIZ', plan_name: 'Бизнес', price: 4999 }), true);
  assert.equal(isPaidPlan({ plan_id: 'PLN-ПРОБНЫЙТАРИФ', plan_name: 'Пробный тариф', price: 1 }), false, 'пробный с ценой 1 — не платный');
  assert.equal(isPaidPlan({ plan_id: 'PLN-NEW', plan_name: 'Новый', price: 0 }), false, 'тариф без цены — не платный');
  assert.equal(isPaidPlan({ plan_id: 'PLN-NEW', plan_name: 'Новый', price: '2599' }), true, 'цена строкой');
  assert.equal(isPaidPlan(null), false);
  assert.equal(isPaidPlan({ plan_id: null, plan_name: null, price: 100 }), false, 'без тарифа');
  assert.equal(paidPlanPrice({ plan_id: 'PLN-BASE', plan_name: 'Базовый', price: 1499 }), 1499);
  assert.equal(paidPlanPrice({ plan_id: 'PLN-ПРОБНЫЙТАРИФ', plan_name: 'Пробный тариф', price: 1 }), 0);
}

// --- Сдвиг месяца (как crm_month_add) ---------------------------------------------------------------------
{
  assert.equal(addMonthsISO('2026-12', 1), '2027-01');
  assert.equal(addMonthsISO('2026-01', -1), '2025-12');
  assert.equal(addMonthsISO('2026-05', 0), '2026-05');
  assert.equal(addMonthsISO('2026-11', 14), '2028-01');
  assert.equal(addMonthsISO('2026-1', 1), null, 'неверный месяц');
  assert.equal(addMonthsISO(null, 1), null);
}

// --- Причины пропуска ---------------------------------------------------------------------------------------
{
  const skips = parseAccrualSkips({
    connection_waiting_paid_plan: 2,
    maintenance_inactive_burned: '1',
    maintenance_no_staff: -3,
    maintenance_skipped_same_month: 'x',
    total_created: 5,
  });
  assert.deepEqual(Object.keys(skips).sort(), [...ACCRUAL_SKIP_KEYS].sort());
  assert.equal(skips.connection_waiting_paid_plan, 2);
  assert.equal(skips.maintenance_inactive_burned, 1);
  assert.equal(skips.maintenance_no_staff, 0, 'отрицательное — 0');
  assert.equal(skips.maintenance_skipped_same_month, 0, 'не число — 0');
  const notes = accrualSkipNotes(skips);
  assert.equal(notes.length, 2);
  assert.ok(notes[0].includes('ждет платного тарифа: 2 подкл.'));
  assert.ok(notes[1].includes('сгорел'));
  assert.deepEqual(accrualSkipNotes(null), []);
  assert.deepEqual(accrualSkipNotes(parseAccrualSkips(undefined)), []);
  for (const n of accrualSkipNotes(Object.fromEntries(ACCRUAL_SKIP_KEYS.map((k) => [k, 1])))) {
    assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(n), 'без emoji');
  }
}

// --- Миграция 066 -------------------------------------------------------------------------------------------
{
  const sql = read('supabase/migrations/066_unified_accrual_engine.sql');
  assert.ok(!/\b(DROP|DELETE|TRUNCATE)\b/i.test(sql), 'без DROP/DELETE/TRUNCATE (MCP ждет ручного подтверждения)');
  for (const fn of [
    'crm_month_add',
    'crm_month_diff',
    'crm_plan_is_paid',
    'crm_connection_rates',
    'crm_maintenance_staff',
    'crm_accrue_connections',
    'accrue_connection_bonuses_v2',
    'accrue_selected_connections',
    'run_maintenance_billing',
    'fn_connection_auto_accrual',
    'trg_telegram_on_connection',
  ]) {
    assert.ok(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}(`), `функция ${fn}`);
  }
  // Обертки и триггер подтверждения — через один движок
  const wrappers = ['accrue_connection_bonuses_v2', 'accrue_selected_connections', 'run_maintenance_billing', 'fn_connection_auto_accrual'];
  for (const fn of wrappers) {
    const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    const body = sql.slice(start, sql.indexOf('$$;', start));
    assert.ok(body.includes('crm_accrue_connections('), `${fn} вызывает crm_accrue_connections`);
    assert.ok(!body.includes('INSERT INTO public.employee_payouts'), `${fn} не пишет начисления сам`);
  }
  // Действующий движок — последняя версия (072)
  const latest = read('supabase/migrations/072_zero_rate_and_repeat_payouts.sql');
  const core = latest.slice(latest.indexOf('CREATE OR REPLACE FUNCTION public.crm_accrue_connections('));
  for (const key of ACCRUAL_SKIP_KEYS) assert.ok(core.includes(`'${key}'`), `движок возвращает ${key}`);
  assert.ok(sql.includes('crm_plan_is_paid('), 'платный тариф проверяет база');
  assert.ok(/пробн/i.test(sql), 'пробный тариф — не платный');
  assert.ok(sql.includes("Телефон: +' || ltrim(NEW.seller_phone, '+')"), 'телефон в Telegram без двойного плюса');
  assert.ok(sql.includes('Бонус за подключение начислится, когда у продавца будет платный тариф'));
  assert.ok(sql.includes("TO service_role"), 'EXECUTE только у service_role');
  assert.ok(sql.includes("NOTIFY pgrst, 'reload schema'"));
  assert.ok(sql.includes('Неверный расчетный месяц'), 'неверный месяц — русская ошибка');
}

// --- Код: цены, передача, пропуски ------------------------------------------------------------------------
{
  for (const f of ['lib/services/connections.ts', 'app/api/v1/connections/route.ts', 'app/leads/mapping-actions.ts', 'app/api/sync/sotka/route.ts', 'app/sellers/actions.ts', 'lib/services/seller-management.ts']) {
    assert.ok(!/\b2500\b/.test(read(f)), `${f}: нет цены 2500 по умолчанию`);
  }
  const svc = read('lib/services/connections.ts');
  assert.ok(svc.includes('async function transferConfirmedConnection('), 'передача подтвержденного подключения');
  assert.ok(svc.includes("existing.confirmation_status === 'confirmed'"), 'подтвержденное не пересоздается');
  const transfer = svc.slice(svc.indexOf('async function transferConfirmedConnection('), svc.indexOf('export async function assignSellerToManager('));
  assert.ok(!transfer.includes("from('connections')"), 'передача не меняет само подключение');
  assert.ok(!transfer.includes('paidPayoutsBlock'), 'выплаты передаче не мешают');
  assert.ok(transfer.includes('month >= current'), 'сопровождение — с текущего месяца');
  assert.ok(svc.includes('isPaidPlan(planData)'), 'цена только у платного тарифа');

  for (const f of ['app/api/v1/connections/accrue-all/route.ts', 'app/api/v1/connections/batch/route.ts', 'app/api/v1/connections/accrual-preview/route.ts']) {
    assert.ok(read(f).includes('accrualSkipNotes('), `${f}: причины пропуска`);
  }
  assert.ok(read('lib/services/payroll-admin.ts').includes('parseAccrualSkips(res.engine)'));
  assert.ok(read('components/connections/AccrualPreviewPanel.tsx').includes('accrualSkipNotes(preview.skips)'));
  assert.ok(read('app/connections/page.tsx').includes('accrualSkipNotes(parseAccrualSkips(res))'));
  assert.ok(read('components/connections/AccrueBonusesModal.tsx').includes('месяц сгорает'));
  assert.ok(read('lib/services/connection-notifications.ts').includes("rpc('crm_connection_rates'"), 'сумма бонуса в Telegram — по движку');
  assert.ok(read('types/database.types.ts').includes('crm_accrue_connections: {'));

  const help = read('lib/module-help.ts');
  assert.ok(help.includes('платный тариф'), 'справка: бонус при платном тарифе');
  assert.ok(help.includes('сгорает'), 'справка: сгоревший месяц');
}

// --- Пакет 9: один путь начислений, старые пути удалены (миграция 068) ---------------------------------------
{
  const gone = [
    'app/connections/maintenance-actions.ts',
    'app/api/v1/connections/maintenance/billing/route.ts',
    'app/api/v1/connections/maintenance/fk/route.ts',
    'app/api/v1/payouts/calculate/route.ts',
    'app/api/v1/payouts/[id]/status/route.ts',
    'app/api/v1/connections/[id]/accruals/[accrualId]/route.ts',
    'components/connections/MaintenanceBillingModal.tsx',
  ];
  for (const f of gone) assert.ok(!existsSync(new URL(`../${f}`, import.meta.url)), `${f}: старый путь начислений вернулся`);

  // Код CRM не вызывает выведенные функции и не пишет в старую таблицу сопровождения
  const walk = (dir) =>
    readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true })
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .map((f) => `${dir}/${f}`);
  for (const f of [...walk('app'), ...walk('lib'), ...walk('components')]) {
    const src = read(f);
    assert.ok(!/rpc\(\s*'(run_maintenance_billing|calculate_payout_accruals|link_lead_to_seller_legacy_\w+)'/.test(src), `${f}: вызов выведенной функции`);
    assert.ok(!/from\('client_maintenance'\)\s*\.(insert|update|upsert)\(/.test(src), `${f}: запись в client_maintenance`);
  }

  const sql = read('supabase/migrations/068_retire_legacy_functions.sql');
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/i, '068 применяется через MCP без ручного подтверждения');
  for (const sig of [
    'link_lead_to_seller_legacy_4args(uuid, character varying, uuid, uuid)',
    'link_lead_to_seller_legacy_5args(uuid, character varying, uuid, uuid, uuid)',
    'run_maintenance_billing(character varying)',
  ]) {
    assert.ok(sql.includes(sig), `068: ${sig}`);
  }
  assert.ok(sql.includes('FROM PUBLIC, anon, authenticated, service_role'), '068: право вызова отозвано и у service_role');
  assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));
}

console.log('verify-accrual-engine: OK');
