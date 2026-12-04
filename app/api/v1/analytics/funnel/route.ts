import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, handleApiError } from '@/lib/api/handler';
import { LEAD_STATUSES } from '@/lib/leads/status-rules';
import { STATUS_COUNT_KEY } from '@/lib/leads/stats';
import { fetchLeadCounts } from '@/lib/services/counters';

/** Воронка лидов: analytics.menu; область лидов — leads.view_all либо свои (назначенные или созданные) */
export async function GET(_req: NextRequest) {
  try {
    const ctx = await requirePermission('analytics.menu');

    // Считает база (063), без потолка 1000 строк
    const { counts } = await fetchLeadCounts({ userId: ctx.canViewAll('leads') ? null : ctx.profile.user_id });
    const total = counts.total;
    const calcPercent = (val: number) => (total > 0 ? Math.round((val / total) * 1000) / 10 : 0);

    return apiSuccess({
      steps: LEAD_STATUSES.map((status) => {
        const count = counts[STATUS_COUNT_KEY[status]];
        return { step: STATUS_COUNT_KEY[status], label: status, count, percent: calcPercent(count) };
      }),
      total_leads: total,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
