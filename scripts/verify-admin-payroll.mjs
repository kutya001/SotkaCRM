// Проверка пакета «Администратор» (миграция 065): ведомость за месяц и массовая выплата по ней, «Долг сотрудника»,
// предпросмотр начислений и долей при подтверждении, вкладка «Ожидают» по умолчанию.
// Запуск: node --experimental-strip-types scripts/verify-admin-payroll.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BALANCE_STATE_LABELS,
  balanceLabel,
  balanceState,
  buildBulkPayoutPlan,
  canPayRow,
  defaultPayAmount,
  isRegisterRowEmpty,
  overpayAmount,
  parsePayrollRegister,
  roundSom,
  selectedByDefault,
  summarizeRegister,
} from '../lib/payroll/register.ts';
import {
  groupAccrualPreview,
  parseAccrualPreviewRows,
  parseConfirmationPreview,
  previewTotal,
  sumConfirmationShares,
} from '../lib/payroll/accrual-preview.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- Остаток: к выплате, долг, рассчитан ------------------------------------------------------------------
{
  assert.equal(balanceState(100), 'to_pay');
  assert.equal(balanceState(-0.5), 'debt');
  assert.equal(balanceState(0.004), 'settled', 'меньше тыйына — рассчитан');
  assert.equal(balanceState(-0.004), 'settled');
  assert.equal(balanceLabel(-100), 'Долг сотрудника');
  assert.equal(balanceLabel(250), 'К выплате');
  assert.equal(BALANCE_STATE_LABELS.settled, 'Рассчитан');
  assert.equal(roundSom(0.1 + 0.2), 0.3);
  assert.equal(overpayAmount(100, 150), 50);
  assert.equal(overpayAmount(100, 100), 0);
  assert.equal(overpayAmount(-40, 60), 60, 'при долге вся выплата — сверх остатка');
  assert.equal(overpayAmount(100.1, 100.2), 0.1);
}

// --- Разбор ведомости и итоги -----------------------------------------------------------------------------
const raw = [
  {
    user_id: 'u1',
    full_name: 'Айбек',
    is_active: true,
    opening_balance: '100.00',
    accrued: '750',
    deducted: '50',
    paid: '300',
    advances: '100',
    closing_balance: '500.00',
    operations: 4,
  },
  { user_id: 'u2', full_name: 'Бакыт', is_active: true, opening_balance: 0, accrued: 0, deducted: 0, paid: 200, advances: 200, closing_balance: -200, operations: 1 },
  { user_id: 'u3', full_name: 'Чынара', is_active: false, opening_balance: 300, accrued: 0, deducted: 0, paid: 0, advances: 0, closing_balance: 300, operations: 0 },
  { user_id: 'u4', full_name: 'Дана', is_active: true, opening_balance: 0, accrued: 0, deducted: 0, paid: 0, advances: 0, closing_balance: 0, operations: 0 },
  { full_name: 'без id' },
  null,
];
const rows = parsePayrollRegister(raw);
{
  assert.equal(rows.length, 4, 'строки без user_id отбрасываются');
  assert.equal(rows[0].closing_balance, 500);
  assert.equal(rows[0].advances, 100);
  assert.deepEqual(parsePayrollRegister(null), []);
  assert.deepEqual(parsePayrollRegister({}), []);

  assert.equal(isRegisterRowEmpty(rows[3]), true, 'без движения');
  assert.equal(isRegisterRowEmpty(rows[2]), false, 'есть остаток — не пустая');
  assert.equal(canPayRow(rows[2]), false, 'заблокированному не выплачиваем');
  assert.equal(selectedByDefault(rows[0]), true);
  assert.equal(selectedByDefault(rows[1]), false, 'долг — не выбран');
  assert.equal(selectedByDefault(rows[2]), false, 'заблокирован — не выбран');
  assert.equal(defaultPayAmount(rows[0]), 500);
  assert.equal(defaultPayAmount(rows[1]), 0);

  const t = summarizeRegister(rows);
  assert.equal(t.opening, 400);
  assert.equal(t.accrued, 750);
  assert.equal(t.paid, 500);
  assert.equal(t.advances, 300);
  assert.equal(t.closing, 600);
  assert.equal(t.toPay, 800, 'к выплате — сумма положительных остатков');
  assert.equal(t.debt, 200, 'долг — сумма отрицательных остатков по модулю');
}

// --- План массовой выплаты --------------------------------------------------------------------------------
{
  const plan = buildBulkPayoutPlan(rows, new Set(['u1', 'u2', 'u3']), { u2: 50 });
  assert.deepEqual(
    plan.items,
    [
      { user_id: 'u1', amount: 500, expected_balance: 500 },
      { user_id: 'u2', amount: 50, expected_balance: -200 },
    ],
    'заблокированный пропущен, остаток передается для сверки'
  );
  assert.equal(plan.total, 550);
  assert.deepEqual(plan.overpaid, ['u2'], 'выплата при долге — переплата');
  assert.deepEqual(plan.invalid, []);

  const bad = buildBulkPayoutPlan(rows, new Set(['u1', 'u4']), { u1: 0 });
  assert.deepEqual(bad.items, []);
  assert.deepEqual(bad.invalid, ['u1', 'u4'], 'нулевая сумма — ошибка');

  const over = buildBulkPayoutPlan(rows, new Set(['u1']), { u1: 600.005 });
  assert.equal(over.items[0].amount, 600.01, 'сумма округляется до тыйына');
  assert.deepEqual(over.overpaid, ['u1']);
}

// --- Предпросмотр начисления ------------------------------------------------------------------------------
{
  const prev = parseAccrualPreviewRows([
    { employee_id: 'u1', operation_type: 'accrual_maintenance', settlement_month: '2027-01', amount: '150', connection_id: 'c1', note: 'Сопровождение' },
    { employee_id: 'u2', operation_type: 'accrual_maintenance', settlement_month: '2027-01', amount: 150, connection_id: 'c1', note: '' },
    { employee_id: 'u1', operation_type: 'accrual_connection', settlement_month: '2027-01', amount: 0.1, connection_id: null, note: 'Бонус' },
    { employee_id: 'u1', operation_type: 'accrual_connection', settlement_month: '2027-01', amount: 0.2, connection_id: 'c2', note: 'Бонус' },
    { amount: 5 },
  ]);
  assert.equal(prev.length, 4, 'строки без сотрудника отбрасываются');
  assert.equal(previewTotal(prev), 300.3, 'сумма без ошибки float');
  const groups = groupAccrualPreview(prev);
  assert.equal(groups[0].employee_id, 'u1', 'сначала с большей суммой');
  assert.equal(groups[0].connectionCount, 2);
  assert.equal(groups[0].connectionAmount, 0.3);
  assert.equal(groups[0].maintenanceAmount, 150);
  assert.equal(groups[0].total, 150.3);
  assert.equal(groups[1].total, 150);
  assert.deepEqual(parseAccrualPreviewRows(null), []);
}

// --- Доли при подтверждении -------------------------------------------------------------------------------
{
  const conf = parseConfirmationPreview({
    success: true,
    connections: [
      { connection_id: 'c1', was_pending: true, accrual_month: '2026-12', maintenance_month_start: '2027-01', connection_fee: 750 },
      { connection_id: 'c2', was_pending: false, accrual_month: null, maintenance_month_start: null },
      { connection_id: 'c3', was_pending: true, accrual_month: '2026-12', maintenance_month_start: '2027-01' },
    ],
    rows: [
      { connection_id: 'c1', employee_id: 'u1', amount: 375, settlement_month: '2026-12', note: 'Бонус за подключение (доля 1/2)' },
      { connection_id: 'c1', employee_id: 'u2', amount: '375', settlement_month: '2026-12', note: 'Бонус за подключение (доля 2/2)' },
      { connection_id: 'c3', employee_id: 'u1', amount: 500, settlement_month: '2026-12', note: 'Бонус за подключение' },
    ],
  });
  assert.equal(conf.length, 3);
  assert.equal(conf[0].wasPending, true);
  assert.equal(conf[0].bonusMonth, '2026-12');
  assert.equal(conf[0].maintenanceStart, '2027-01');
  assert.equal(conf[0].total, 750);
  assert.deepEqual(conf[0].shares.map((s) => s.share), ['1/2', '1/2'], '«(доля 2/2)» — второй из двух, доля 1/2');
  assert.equal(conf[1].wasPending, false);
  assert.deepEqual(conf[1].shares, []);
  assert.equal(conf[2].shares[0].share, '', 'один участник — без доли');

  const sum = sumConfirmationShares(conf);
  assert.deepEqual(sum, [
    { employee_id: 'u1', amount: 875, count: 2 },
    { employee_id: 'u2', amount: 375, count: 1 },
  ]);
  assert.deepEqual(parseConfirmationPreview(null), []);
}

// --- Миграция 065 -----------------------------------------------------------------------------------------
{
  const sql = read('supabase/migrations/065_admin_payroll.sql');
  for (const fn of [
    'crm_salary_kind',
    'crm_payroll_register',
    'crm_salary_balance',
    'crm_bulk_payout',
    'crm_preview_accruals',
    'crm_preview_confirmation',
  ]) {
    assert.ok(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}(`), `функция ${fn}`);
  }
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/, 'миграция только добавляет: применяется через MCP без подтверждения');
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated"), 'сотрудникам функции недоступны');
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION %s TO service_role"));
  assert.ok(sql.includes("'public.crm_bulk_payout(jsonb, text, date, text, text, uuid)'"), 'права на полную сигнатуру');
  assert.ok(sql.includes("HINT = 'PAYROLL_REGISTER_STALE'"), 'устаревшая ведомость — отказ целиком');
  assert.ok(sql.includes('FOR UPDATE'), 'сотрудник блокируется на время сверки остатка');
  assert.ok(sql.includes('process_employee_payout_atomic('), 'выплата — через общий атомарный путь');
  assert.equal((sql.match(/MESSAGE = 'CRM_PREVIEW_ROLLBACK'/g) || []).length, 2, 'оба предпросмотра откатывают изменения');
  assert.ok(sql.includes("accrue_connection_bonuses_v2(") && sql.includes('accrue_selected_connections('), 'предпросмотр — те же движки');
  assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));
}

// --- Маршруты, клиент, интерфейс --------------------------------------------------------------------------
{
  const handler = read('lib/api/handler.ts');
  assert.ok(handler.includes("err?.hint === 'PAYROLL_REGISTER_STALE'"), 'устаревшая ведомость → 409');

  const register = read('app/api/v1/payouts/register/route.ts');
  assert.ok(register.includes("requirePermission('payouts.menu')"));
  assert.ok(register.includes("requirePermission('payouts.create')") && register.includes("requirePermission('payouts.bulk')"));
  assert.ok((register.match(/canViewAll\('payouts'\)/g) || []).length >= 2, 'ведомость и выплата — только со всеми операциями');
  assert.ok(register.includes('PayrollRegisterPaySchema'));
  assert.ok(register.includes('scheduleTelegramDispatch()'));

  const accrual = read('app/api/v1/connections/accrual-preview/route.ts');
  assert.ok(accrual.includes("requirePermission('connections.accrue')"));
  assert.ok(accrual.includes("requirePermission('connections.bulk')"), 'выбранным — как массовое начисление');
  assert.ok(accrual.includes('connectionOwnScopeFilter'), 'без view_all — только свои подключения');

  const confirmRoute = read('app/api/v1/connections/confirmation-preview/route.ts');
  assert.ok(confirmRoute.includes("requirePermission('connections.confirm')"));

  const service = read('lib/services/payroll-admin.ts');
  for (const rpc of ['crm_payroll_register', 'crm_bulk_payout', 'crm_preview_accruals', 'crm_preview_confirmation']) {
    assert.ok(service.includes(`rpc('${rpc}'`), `сервис вызывает ${rpc}`);
  }

  const validations = read('lib/validations/index.ts');
  assert.ok(validations.includes('export const PayrollRegisterPaySchema'));
  assert.ok(validations.includes('export const AccrualPreviewSchema'));
  assert.ok(validations.includes('export const ConfirmationPreviewSchema'));

  const client = read('lib/api/client.ts');
  assert.ok(client.includes("'/api/v1/payouts/register"), 'клиент: ведомость');
  assert.ok(client.includes("'/api/v1/connections/accrual-preview'"));
  assert.ok(client.includes("'/api/v1/connections/confirmation-preview'"));

  const types = read('types/database.types.ts');
  for (const rpc of ['crm_payroll_register', 'crm_bulk_payout', 'crm_preview_accruals', 'crm_preview_confirmation']) {
    assert.ok(types.includes(`${rpc}: {`), `типы: ${rpc}`);
  }

  const modal = read('components/payouts/PayrollRegisterModal.tsx');
  assert.ok(modal.includes("err?.code === 'PAYROLL_REGISTER_STALE'"), 'устаревшая ведомость перечитывается');
  assert.ok(modal.includes('buildBulkPayoutPlan('));
  assert.ok(modal.includes('api.payouts.payRegister('));

  const payouts = read('app/payouts/page.tsx');
  assert.ok(payouts.includes('data-tour="payouts-register"'), 'кнопка «Ведомость»');
  assert.ok(payouts.includes('<PayrollRegisterModal'));
  assert.ok(payouts.includes('долг сотрудников'), 'итог: долг сотрудников вместо переплаты');

  const sheet = read('components/payouts/PayrollSheetModal.tsx');
  assert.ok(sheet.includes('balanceLabel('), 'расчетный лист: «Долг сотрудника»');
  assert.ok(sheet.includes('в т.ч. аванс'), 'аванс — часть выплаченного, а не удержание');
  assert.ok(read('components/profile/EmployeePayslipTab.tsx').includes('balanceLabel('));

  const accrueModal = read('components/connections/AccrueBonusesModal.tsx');
  assert.ok(accrueModal.includes('api.connections.previewAccrual('), 'окно «Начисления» — с предпросмотром');
  assert.ok(accrueModal.includes('Начислять нечего'));
  assert.ok(accrueModal.includes('<AccrualPreviewPanel'));

  const page = read('app/connections/page.tsx');
  assert.ok(page.includes('api.connections.previewConfirmation(ids)'), 'подтверждение — с долями');
  assert.ok(page.includes('<ConfirmationSharesPreview previews={previews} nameOf={nameOf} />'));
  assert.ok(page.includes('connection_ids: selectedConnectionIds'), 'начислить выбранным — с предпросмотром');
  assert.ok(page.includes("setConfirmationTab('pending')"), 'вкладка «Ожидают» по умолчанию');
  assert.ok(!page.includes('conn.tariff_connection_fee || conn.connection_fee'), 'прежняя неточная сумма бонуса убрана');

  const tours = read('lib/onboarding/tours.ts');
  assert.ok(tours.includes("target: 'payouts-register'"), 'шаг тура «Ведомость»');
  const help = read('lib/module-help.ts');
  assert.ok(help.includes('Долг сотрудника'));
  assert.ok(help.includes('кому и сколько будет начислено'));
}

console.log('verify-admin-payroll: OK');
