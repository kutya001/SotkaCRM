/**
 * Ведомость за расчетный месяц и массовая выплата по ней (миграция 065, crm_payroll_register / crm_bulk_payout).
 * Остаток на конец = остаток на начало + начислено − удержано − выплачено (аванс — часть «выплачено»).
 * Положительный остаток — «К выплате», отрицательный — «Долг сотрудника» (выплатили больше начисленного).
 * Файл чистый: используется окном ведомости, расчетным листом, «Операциями по ЗП» и scripts/verify-admin-payroll.mjs.
 */

export interface PayrollRegisterRow {
  user_id: string;
  full_name: string;
  is_active: boolean;
  opening_balance: number;
  accrued: number;
  deducted: number;
  /** Выплачено, включая авансы */
  paid: number;
  /** Авансы — часть paid */
  advances: number;
  closing_balance: number;
  /** Операций в этом месяце */
  operations: number;
}

export type BalanceState = 'to_pay' | 'debt' | 'settled';

export const BALANCE_STATE_LABELS: Record<BalanceState, string> = {
  to_pay: 'К выплате',
  debt: 'Долг сотрудника',
  settled: 'Рассчитан',
};

/** Сумма в тыйынах: целые не накапливают ошибку float */
function toTiyin(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function roundSom(value: number): number {
  return toTiyin(value) / 100;
}

/** Состояние остатка: меньше тыйына — рассчитан */
export function balanceState(closing: number): BalanceState {
  const t = toTiyin(closing);
  if (t > 0) return 'to_pay';
  if (t < 0) return 'debt';
  return 'settled';
}

export function balanceLabel(closing: number): string {
  return BALANCE_STATE_LABELS[balanceState(closing)];
}

/** Ответ базы → строки ведомости (числа из numeric приходят строками или числами) */
export function parsePayrollRegister(raw: unknown): PayrollRegisterRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && typeof (r as any).user_id === 'string')
    .map((r) => ({
      user_id: String(r.user_id),
      full_name: String(r.full_name ?? ''),
      is_active: r.is_active !== false,
      opening_balance: roundSom(Number(r.opening_balance)),
      accrued: roundSom(Number(r.accrued)),
      deducted: roundSom(Number(r.deducted)),
      paid: roundSom(Number(r.paid)),
      advances: roundSom(Number(r.advances)),
      closing_balance: roundSom(Number(r.closing_balance)),
      operations: Number(r.operations) || 0,
    }));
}

/** Строка без движения: нет операций в месяце и нулевые остатки */
export function isRegisterRowEmpty(row: PayrollRegisterRow): boolean {
  return row.operations === 0 && toTiyin(row.opening_balance) === 0 && toTiyin(row.closing_balance) === 0;
}

/** Можно ли выплатить по ведомости: сотрудник активен (заблокированному операции не проводятся) */
export function canPayRow(row: PayrollRegisterRow): boolean {
  return row.is_active;
}

/** Выбрана ли строка по умолчанию: активный сотрудник с остатком к выплате */
export function selectedByDefault(row: PayrollRegisterRow): boolean {
  return canPayRow(row) && balanceState(row.closing_balance) === 'to_pay';
}

/** Сумма к выплате по умолчанию — весь положительный остаток */
export function defaultPayAmount(row: PayrollRegisterRow): number {
  return balanceState(row.closing_balance) === 'to_pay' ? row.closing_balance : 0;
}

/** На сколько выплата больше остатка (станет долгом сотрудника); 0 — не больше */
export function overpayAmount(closingBalance: number, amount: number): number {
  const over = toTiyin(amount) - Math.max(toTiyin(closingBalance), 0);
  return over > 0 ? over / 100 : 0;
}

export interface RegisterTotals {
  opening: number;
  accrued: number;
  deducted: number;
  paid: number;
  advances: number;
  closing: number;
  /** Сумма положительных остатков */
  toPay: number;
  /** Сумма долгов сотрудников (положительное число) */
  debt: number;
}

export function summarizeRegister(rows: PayrollRegisterRow[]): RegisterTotals {
  const t = { opening: 0, accrued: 0, deducted: 0, paid: 0, advances: 0, closing: 0, toPay: 0, debt: 0 };
  for (const row of rows) {
    t.opening += toTiyin(row.opening_balance);
    t.accrued += toTiyin(row.accrued);
    t.deducted += toTiyin(row.deducted);
    t.paid += toTiyin(row.paid);
    t.advances += toTiyin(row.advances);
    const closing = toTiyin(row.closing_balance);
    t.closing += closing;
    if (closing > 0) t.toPay += closing;
    else t.debt -= closing;
  }
  return {
    opening: t.opening / 100,
    accrued: t.accrued / 100,
    deducted: t.deducted / 100,
    paid: t.paid / 100,
    advances: t.advances / 100,
    closing: t.closing / 100,
    toPay: t.toPay / 100,
    debt: t.debt / 100,
  };
}

export interface BulkPayoutItem {
  user_id: string;
  amount: number;
  /** Остаток в ведомости, по которой принято решение: база сверяет его перед выплатой */
  expected_balance: number;
}

export interface BulkPayoutPlan {
  items: BulkPayoutItem[];
  total: number;
  /** Сотрудники, кому выплата больше остатка (останется долг) */
  overpaid: string[];
  /** Выбраны, но сумма не задана или не больше нуля */
  invalid: string[];
}

/**
 * План выплаты: выбранные строки с суммами. Заблокированные пропускаются (их не выбрать),
 * пустая или нулевая сумма — в invalid (кнопка выплаты недоступна).
 */
export function buildBulkPayoutPlan(
  rows: PayrollRegisterRow[],
  selected: ReadonlySet<string>,
  amounts: Readonly<Record<string, number | undefined>>
): BulkPayoutPlan {
  const items: BulkPayoutItem[] = [];
  const overpaid: string[] = [];
  const invalid: string[] = [];
  let total = 0;
  for (const row of rows) {
    if (!selected.has(row.user_id) || !canPayRow(row)) continue;
    const amount = roundSom(Number(amounts[row.user_id] ?? defaultPayAmount(row)));
    if (!(amount > 0)) {
      invalid.push(row.user_id);
      continue;
    }
    if (overpayAmount(row.closing_balance, amount) > 0) overpaid.push(row.user_id);
    items.push({ user_id: row.user_id, amount, expected_balance: row.closing_balance });
    total += toTiyin(amount);
  }
  return { items, total: total / 100, overpaid, invalid };
}
