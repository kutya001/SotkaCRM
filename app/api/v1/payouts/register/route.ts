import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { PayrollRegisterPaySchema } from '@/lib/validations';
import { SETTLEMENT_MONTH_REGEX } from '@/lib/payroll/classify';
import { currentMonthISO } from '@/lib/utils/format';
import { fetchPayrollRegister, runBulkPayout } from '@/lib/services/payroll-admin';
import { summarizeRegister } from '@/lib/payroll/register';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';

/**
 * Ведомость за расчетный месяц (065): по каждому сотруднику остаток на начало, начислено, удержано,
 * выплачено (в т.ч. аванс) и остаток на конец. Права: payouts.menu и payouts.view_all.
 * GET ?month=ГГГГ-ММ (по умолчанию — текущий месяц по Бишкеку).
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('payouts.menu');
    if (!ctx.canViewAll('payouts')) {
      return apiError('Ведомость по всем сотрудникам доступна с правом «Видеть операции всех сотрудников»', 'FORBIDDEN', 403);
    }
    const month = new URL(req.url).searchParams.get('month') || currentMonthISO();
    if (!SETTLEMENT_MONTH_REGEX.test(month)) {
      return apiError('Расчетный месяц должен быть в формате ГГГГ-ММ', 'VALIDATION_ERROR', 400);
    }
    const rows = await fetchPayrollRegister(month);
    return apiSuccess({ month, rows, totals: summarizeRegister(rows) });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Выплата по ведомости одной транзакцией (065): «Выплата ЗП» каждому выбранному сотруднику.
 * Права: payouts.create, payouts.bulk и payouts.view_all. Если остаток сотрудника изменился после открытия
 * ведомости, не проводится ни одна выплата (409 PAYROLL_REGISTER_STALE).
 * body: { month, payment_method, actual_date?, comment?, items: [{ user_id, amount, expected_balance }] }
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('payouts.create');
    await requirePermission('payouts.bulk');
    if (!ctx.canViewAll('payouts')) {
      return apiError('Выплата по ведомости доступна с правом «Видеть операции всех сотрудников»', 'FORBIDDEN', 403);
    }
    const body = await req.json().catch(() => null);
    const parsed = PayrollRegisterPaySchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || 'Некорректные данные', 'VALIDATION_ERROR', 400);
    }
    const result = await runBulkPayout(parsed.data, ctx.profile.user_id);
    scheduleTelegramDispatch();
    return apiSuccess({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
