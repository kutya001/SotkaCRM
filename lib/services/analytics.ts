/** Сводка аналитики за период (маршрут GET /api/v1/analytics/summary) */
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/auth/check-role';
import { fetchSalaryOperationsForSummary } from '@/lib/payroll/server';
import { sumSalaryOperations } from '@/lib/payroll/classify';
import type { CancelReasonCount, LeadStatusCounts } from '@/lib/leads/stats';
import { fetchLeadCounts, fetchSellerCounts } from '@/lib/services/counters';
import { periodTimestampBounds, validatePeriod } from '@/lib/analytics/period';

export interface AnalyticsSummaryResult {
  leads: LeadStatusCounts;
  /** Отмены за период по причинам (051; старые отмены без кода — «Не указана») */
  cancelReasons: CancelReasonCount[];
  payouts: {
    totalAccrued: number;
    /** Выплаты, включая авансы */
    totalPaid: number;
    /** Авансы — детализация, уже входят в totalPaid */
    totalAdvances: number;
    totalDeductions: number;
    transactionsCount: number;
  };
  sellers: {
    total: number;
    active: number;
    pending: number;
    totalBalance: number;
  };
}

/**
 * Сводка аналитики: лиды, созданные за период, по текущим статусам и причинам отмены; операции по ЗП
 * с датой операции в периоде; продавцы — на сегодня. startDate / endDate — «ГГГГ-ММ-ДД» включительно
 * (день по Бишкеку), без них — за все время.
 * Доступ: analytics.menu; область: analytics.view_all — все сотрудники, иначе только свои показатели.
 * Лиды и продавцы считает база (SQL-функции миграции 063, без потолка 1000 строк), операции по ЗП —
 * по правилам реестра «Операций по ЗП» (lib/payroll). Ошибка любой части — ошибка сводки, а не нули.
 */
export async function getAnalyticsSummary(
  startDate?: string,
  endDate?: string
): Promise<{ success: boolean; data?: AnalyticsSummaryResult; error?: string }> {
  try {
    const ctx = await requirePermission('analytics.menu');
    const viewAll = ctx.canViewAll('analytics');
    const scopeUserId = viewAll ? null : ctx.profile.user_id;
    const period = { fromDate: startDate || null, toDate: endDate || null };
    const periodError = validatePeriod(period);
    if (periodError) return { success: false, error: periodError };
    const bounds = periodTimestampBounds(period);

    const [leads, sellers, salaryRows] = await Promise.all([
      // Лиды за период: все или назначенные мне либо созданные мной
      fetchLeadCounts({ userId: scopeUserId, from: bounds.from, to: bounds.to }),
      // Продавцы: все или закрепленные за мной
      fetchSellerCounts(scopeUserId, 'own'),
      // Область задается явно в коде (права проверены выше), выборка — сервисным клиентом
      fetchSalaryOperationsForSummary(createAdminClient(), scopeUserId ?? undefined, {
        from: period.fromDate ?? undefined,
        to: period.toDate ?? undefined,
      }),
    ]);

    const salary = sumSalaryOperations(salaryRows);

    return {
      success: true,
      data: {
        leads: leads.counts,
        cancelReasons: leads.cancelReasons,
        payouts: {
          totalAccrued: salary.accrued,
          totalPaid: salary.paid,
          totalAdvances: salary.advances,
          totalDeductions: salary.deducted,
          transactionsCount: salary.count,
        },
        sellers: {
          total: sellers.total,
          active: sellers.active,
          pending: sellers.pendingModeration,
          totalBalance: sellers.totalBalance,
        },
      },
    };
  } catch (err: any) {
    console.error('Unhandled error in getAnalyticsSummaryAction:', err);
    return { success: false, error: err?.message || 'Ошибка загрузки аналитики' };
  }
}
