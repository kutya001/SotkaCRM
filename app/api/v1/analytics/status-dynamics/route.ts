import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchLeadStatusDynamics } from '@/lib/services/counters';
import { parsePeriodParams, periodTimestampBounds } from '@/lib/analytics/period';

/**
 * GET /api/v1/analytics/status-dynamics?startDate=ГГГГ-ММ-ДД&endDate=ГГГГ-ММ-ДД — динамика смен статуса лидов:
 * сколько раз в день (по Бишкеку) каждый сотрудник перевел лиды в каждый статус (журнал lead_events, 071).
 * С analytics.view_all — все сотрудники, без него — только свои смены. Без дат — за все время.
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('analytics.menu');
    const period = parsePeriodParams(new URL(req.url).searchParams);
    if (period.error) return apiError(period.error, 'VALIDATION_ERROR', 400);
    const bounds = periodTimestampBounds(period);
    const all = ctx.canViewAll('analytics');
    const me = ctx.profile.user_id;

    const admin = createAdminClient();
    const [dynamics, usersRes] = await Promise.all([
      fetchLeadStatusDynamics({ from: bounds.from, to: bounds.to, actorId: all ? null : me }),
      all
        ? admin.from('users').select('user_id, full_name, short_name, color, is_active')
        : admin.from('users').select('user_id, full_name, short_name, color, is_active').eq('user_id', me),
    ]);
    if (usersRes.error) throw usersRes.error;
    const employees = (usersRes.data || []).map((u) => ({
      user_id: u.user_id,
      name: (u.short_name || '').trim() || u.full_name || 'Без имени',
      color: u.color ?? null,
      is_active: u.is_active !== false,
    }));

    return apiSuccess({
      cells: dynamics.cells,
      actors: dynamics.actors,
      employees,
      leads_total: dynamics.leads,
      journal_start: dynamics.journal_start,
      scope: all ? 'all' : 'own',
      me,
      period: { start_date: period.fromDate, end_date: period.toDate },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
