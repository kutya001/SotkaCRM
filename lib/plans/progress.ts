import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchPlanFacts } from '@/lib/services/counters';
import { planProgressStatus, periodElapsedShare, type PlanPeriodKind } from '@/lib/plans/periods';
import { todayISODate } from '@/lib/utils/format';

export const PLAN_SELECT = 'plan_id, scope, user_id, period_kind, period_start, period_end, target_count, note, created_by, created_at, updated_at';

export interface PlanRow {
  plan_id: string;
  scope: 'personal' | 'team';
  user_id: string | null;
  period_kind: PlanPeriodKind;
  period_start: string;
  period_end: string;
  target_count: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlanUserRef {
  user_id: string;
  full_name: string;
  login: string;
  role: string;
  color: string | null;
  is_active: boolean;
}

/**
 * Факт по планам (решение 6.2-а): подтвержденные подключения по дате подтверждения (Бишкек) внутри периода.
 * Персональный план засчитывает подключение целиком каждому участнику (основному и остальным),
 * общий план — каждое подключение один раз. Считает база (`crm_plan_facts`, миграция 063).
 */
export async function withPlanProgress(plans: PlanRow[]) {
  const admin = createAdminClient() as unknown as SupabaseClient<any>;
  const today = todayISODate();

  const userIds = Array.from(new Set(plans.map((p) => p.user_id).filter((id): id is string => Boolean(id))));
  const [{ data: users, error: usersError }, facts] = await Promise.all([
    userIds.length
      ? admin.from('users').select('user_id, full_name, login, role, color, is_active').in('user_id', userIds)
      : Promise.resolve({ data: [] as PlanUserRef[], error: null }),
    fetchPlanFacts(
      plans.map((p) => ({
        plan_id: p.plan_id,
        user_id: p.scope === 'team' ? null : p.user_id,
        period_start: p.period_start,
        period_end: p.period_end,
      }))
    ),
  ]);
  if (usersError) throw usersError;
  const usersMap = new Map<string, PlanUserRef>(((users || []) as PlanUserRef[]).map((u) => [u.user_id, u]));

  return plans.map((p) => {
    const actual = facts.get(p.plan_id) ?? 0;
    const status = planProgressStatus(actual, p.target_count, p.period_start, p.period_end, today);
    const percent = p.target_count > 0 ? Math.min(999, Math.round((actual / p.target_count) * 100)) : 0;
    return {
      ...p,
      user: p.user_id ? usersMap.get(p.user_id) || null : null,
      actual_count: actual,
      percent,
      remaining: Math.max(0, p.target_count - actual),
      progress_status: status,
      elapsed_share: periodElapsedShare(p.period_start, p.period_end, today),
    };
  });
}

