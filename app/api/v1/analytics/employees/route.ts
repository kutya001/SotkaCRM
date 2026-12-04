import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchLeadCounts, fetchPlanFacts } from '@/lib/services/counters';
import { addDaysISO, parsePeriodParams, periodTimestampBounds } from '@/lib/analytics/period';
import { todayISODate } from '@/lib/utils/format';

/** Начало «всего времени» для факта подключений (crm_plan_facts требует обе даты) */
const EPOCH_DATE = '2000-01-01';

/**
 * Разрез по сотрудникам (analytics.employees): по каждому активному консультанту за период —
 * назначенные ему лиды, созданные в периоде (всего, подписано, конверсия), и подтвержденные подключения
 * по дате подтверждения (участник подключения получает его целиком, как в факте планов, 6.2-а).
 * GET ?startDate=ГГГГ-ММ-ДД&endDate=ГГГГ-ММ-ДД (включительно, Бишкек); без них — за все время.
 * Считает база (063): по запросу на сотрудника, без потолка 1000 строк.
 */
export async function GET(req: NextRequest) {
  try {
    await requirePermission('analytics.employees');
    const period = parsePeriodParams(new URL(req.url).searchParams);
    if (period.error) return apiError(period.error, 'VALIDATION_ERROR', 400);
    const bounds = periodTimestampBounds(period);

    const { data: consultants, error: userErr } = await createAdminClient()
      .from('users')
      .select('user_id, full_name, role, login, color')
      .eq('is_active', true)
      .eq('role', 'consultant')
      .order('full_name');
    if (userErr) throw userErr;
    const users = consultants || [];

    // Подключения: конец периода в crm_plan_facts — исключительно (следующий день)
    const factStart = period.fromDate || EPOCH_DATE;
    const factEnd = addDaysISO(period.toDate || todayISODate(), 1);
    const [leadCounts, facts] = await Promise.all([
      Promise.all(users.map((u) => fetchLeadCounts({ userId: u.user_id, scope: 'assigned', from: bounds.from, to: bounds.to }))),
      fetchPlanFacts(users.map((u) => ({ plan_id: u.user_id, user_id: u.user_id, period_start: factStart, period_end: factEnd }))),
    ]);

    const leaderboard = users
      .map((u, i) => {
        const { total, signed } = leadCounts[i].counts;
        return {
          employee_id: u.user_id,
          name: u.full_name,
          role: u.role,
          color: u.color,
          total_leads: total,
          signed_leads: signed,
          conversion_rate: total > 0 ? Math.round((signed / total) * 1000) / 10 : 0,
          connections: facts.get(u.user_id) ?? 0,
        };
      })
      .sort((a, b) => b.connections - a.connections || b.signed_leads - a.signed_leads || b.total_leads - a.total_leads);

    return apiSuccess({ leaderboard, period: { start_date: period.fromDate, end_date: period.toDate } });
  } catch (err) {
    return handleApiError(err);
  }
}
