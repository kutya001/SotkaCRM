import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, handleApiError } from '@/lib/api/handler';
import { LEAD_STATUSES } from '@/lib/leads/status-rules';
import { STATUS_COUNT_KEY } from '@/lib/leads/stats';
import { fetchLeadCounts } from '@/lib/services/counters';

export async function GET(_req: NextRequest) {
  try {
    const { profile, canViewAll } = await requirePermission('dashboard.menu');

    // Область данных: без «leads.view_all» — только свои лиды; считает база (063)
    const { counts } = await fetchLeadCounts({ userId: canViewAll('leads') ? null : profile.user_id });

    return apiSuccess({
      stages: LEAD_STATUSES.map((status) => ({
        stage: STATUS_COUNT_KEY[status],
        label: status,
        count: counts[STATUS_COUNT_KEY[status]],
      })),
      total: counts.total,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
