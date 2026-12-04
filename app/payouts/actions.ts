'use server';

import { fetchSalaryMonths } from '@/lib/services/counters';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/auth/check-role';
import { PG_UUID_REGEX } from '@/lib/validations';
import { classifySalaryOperation, summarizeSalaryPeriod, SETTLEMENT_MONTH_REGEX } from '@/lib/payroll/classify';
import { fetchSalaryOperationsForSummary } from '@/lib/payroll/server';
import { currentMonthISO } from '@/lib/utils/format';

export interface PayoutsStats {
  /** Остаток на начало расчетного месяца (0 при «все периоды») */
  openingBalance: number;
  totalAccrued: number;
  totalDeductions: number;
  /** Выплачено, включая авансы */
  totalPaid: number;
  /** Авансы — детализация, уже входят в totalPaid */
  totalAdvances: number;
  /** Остаток на конец: openingBalance + totalAccrued − totalDeductions − totalPaid */
  closingBalance: number;
  transactionsCount: number;
  accrualsCount: number;
  deductionsCount: number;
  payoutsCount: number;
}

/**
 * Сводные показатели по операциям ЗП за расчетный месяц (или за все время):
 * остаток на начало, начислено, удержано, выплачено (включая авансы), остаток на конец.
 * employeeId — фильтр по сотруднику (без payouts.view_all сотрудник всегда видит только себя).
 */
export async function getPayoutsStats(
  accrualMonth?: string,
  employeeId?: string
): Promise<PayoutsStats | null> {
  let ctx;
  try {
    ctx = await requirePermission('payouts.menu');
  } catch {
    return null;
  }
  const { profile } = ctx;

  let scopeEmployeeId: string | undefined;
  if (!ctx.canViewAll('payouts')) {
    scopeEmployeeId = profile.user_id;
  } else if (employeeId && employeeId !== 'all' && PG_UUID_REGEX.test(employeeId)) {
    scopeEmployeeId = employeeId;
  }

  const month = accrualMonth && SETTLEMENT_MONTH_REGEX.test(accrualMonth) ? accrualMonth : undefined;

  let rows;
  try {
    // Область видимости задана выше, выборка — сервисным клиентом
    rows = await fetchSalaryOperationsForSummary(createAdminClient(), scopeEmployeeId);
  } catch (err) {
    // null — итоги не посчитались: страница показывает «—», а не нули
    console.error('Error loading salary operations summary:', err);
    return null;
  }

  const summary = summarizeSalaryPeriod(rows, month);
  const periodRows = month
    ? rows.filter((r) => (r.settlement_month || r.accrual_month) === month)
    : rows;

  let accrualsCount = 0;
  let deductionsCount = 0;
  let payoutsCount = 0;
  for (const row of periodRows) {
    const kind = classifySalaryOperation(row);
    if (kind === 'accrual') accrualsCount++;
    else if (kind === 'deduction') deductionsCount++;
    else payoutsCount++;
  }

  return {
    openingBalance: summary.openingBalance,
    totalAccrued: summary.accrued,
    totalDeductions: summary.deducted,
    totalPaid: summary.paid,
    totalAdvances: summary.advances,
    closingBalance: summary.closingBalance,
    transactionsCount: periodRows.length,
    accrualsCount,
    deductionsCount,
    payoutsCount,
  };
}

/**
 * Получение списка активных сотрудников для селекторов (payouts.menu)
 */
export async function getEmployeesList(): Promise<
  { user_id: string; full_name: string; role: string; login: string; color?: string }[]
> {
  try {
    await requirePermission('payouts.menu');
  } catch {
    return [];
  }

  const { data } = await createAdminClient()
    .from('users')
    .select('user_id, full_name, role, login, color')
    .eq('is_active', true)
    .order('full_name');

  return data || [];
}

/**
 * Получение списка доступных расчетных месяцев (payouts.menu; без payouts.view_all — по своим операциям)
 */
export async function getPayoutMonthsList(): Promise<string[]> {
  const currentMonth = currentMonthISO();

  let ctx;
  try {
    ctx = await requirePermission('payouts.menu');
  } catch {
    return [currentMonth];
  }

  // Все расчетные месяцы считает база (crm_salary_months, 063): раньше выборка обрезалась на 1000 операций
  try {
    return await fetchSalaryMonths(ctx.canViewAll('payouts') ? null : ctx.profile.user_id, currentMonth);
  } catch (err) {
    console.error('[payouts] список месяцев:', err);
    return [currentMonth];
  }
}
