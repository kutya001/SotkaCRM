import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, handleApiError } from '@/lib/api/handler';
import { currentMonthISO } from '@/lib/utils/format';
import {
  fetchConnectionCounts,
  fetchLeadCounts,
  fetchSalaryMonthTotals,
  fetchSellerCounts,
} from '@/lib/services/counters';

/**
 * GET /api/v1/dashboard/kpi — показатели главной страницы.
 * Каждый блок считается в области данных сотрудника: без права «<модуль>.view_all» —
 * только свои лиды, продавцы, подключения (основной участник или участник) и операции по ЗП.
 * Считает база (SQL-функции миграции 063), без потолка 1000 строк. В ответе есть scope по модулям,
 * чтобы страница подписывала карточки («Мои продавцы» и т. п.).
 */
export async function GET(_req: NextRequest) {
  try {
    const { profile, canViewAll } = await requirePermission('dashboard.menu');
    const me = profile.user_id;

    const scope = {
      leads: canViewAll('leads') ? 'all' : 'own',
      sellers: canViewAll('sellers') ? 'all' : 'own',
      connections: canViewAll('connections') ? 'all' : 'own',
      payouts: canViewAll('payouts') ? 'all' : 'own',
    } as const;

    const [leads, sellers, connections, salary] = await Promise.all([
      fetchLeadCounts({ userId: scope.leads === 'all' ? null : me }),
      fetchSellerCounts(scope.sellers === 'all' ? null : me, 'own'),
      fetchConnectionCounts(scope.connections === 'all' ? null : me),
      fetchSalaryMonthTotals(currentMonthISO(), scope.payouts === 'all' ? null : me),
    ]);

    const { total, open, signed, cancelled } = leads.counts;
    const conversionRate = total > 0 ? Math.round((signed / total) * 1000) / 10 : 0;

    return apiSuccess({
      total_leads: total,
      open_leads: open,
      signed_leads: signed,
      cancelled_leads: cancelled,
      conversion_rate: conversionRate,
      active_sellers: sellers.active,
      total_sellers: sellers.total,
      total_sellers_balance: sellers.totalBalance,
      total_connections: connections.confirmed,
      // Начисления (оклад, бонусы, сопровождение) за текущий расчетный месяц — по правилам «Операций по ЗП»
      month_payouts: salary.accrued,
      scope,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
