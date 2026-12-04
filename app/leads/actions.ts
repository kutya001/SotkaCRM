'use server';

import { requireAuth } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import type { LeadStatusCounts } from '@/lib/leads/stats';
import { fetchLeadCounts } from '@/lib/services/counters';
import type { LeadStatus } from '@/types/database.types';

export type { LeadItem } from '@/lib/api/types';

/**
 * Получение списка активных консультантов и администраторов (кандидаты в ответственные)
 */
export async function getConsultantsList(): Promise<
  { user_id: string; full_name: string; role: string; login: string; color?: string }[]
> {
  const authCtx = await requireAuth().catch(() => null);
  if (!authCtx) return [];

  const { data, error } = await createAdminClient()
    .from('users')
    .select('user_id, full_name, role, login, color')
    .eq('is_active', true)
    .in('role', ['admin', 'consultant'])
    .order('full_name', { ascending: true });

  if (error) {
    console.error('Error fetching consultants:', error);
    return [];
  }

  return (data as any) || [];
}

/**
 * Счетчики вкладок модуля «Лиды»: все статусы, «На сегодня» (звонки, встречи, отложенные, пробные).
 * Считает база (`crm_lead_counts`, миграция 063) в области видимости сотрудника.
 * null — не удалось посчитать: вкладки показываются без чисел, а не с нулями.
 */
export async function getLeadsStats(): Promise<LeadStatusCounts | null> {
  const authCtx = await requireAuth().catch(() => null);
  if (!authCtx || !authCtx.can('leads.menu')) return null;
  try {
    const { counts } = await fetchLeadCounts({
      userId: authCtx.canViewAll('leads') ? null : authCtx.profile.user_id,
    });
    return counts;
  } catch (err) {
    console.error('[leads] счетчики вкладок:', err);
    return null;
  }
}

