'use server';

import { requireAuth } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import type { LeadStatusCounts } from '@/lib/leads/stats';
import { fetchLeadCounts } from '@/lib/services/counters';
import type { LeadStatus } from '@/types/database.types';

export interface LeadItem {
  lead_id: string;
  created_at: string;
  client_name: string;
  phone: string;
  country_code: string;
  status: LeadStatus;
  instagram: string | null;
  comment: string | null;
  created_by: string;
  assigned_to: string | null;
  seller_phone: string | null;
  linked_at: string | null;
  updated_at: string;
  cancel_reason?: string | null;
  cancelled_at?: string | null;
  /** Причина отмены из списка (051) */
  cancel_reason_code?: string | null;
  /** Дата встречи — статус «Встреча» (051) */
  meeting_at?: string | null;
  /** Дата следующего контакта — статус «Перезвонить» (051) */
  next_contact_at?: string | null;
  /** Окончание пробного периода — статус «Пробный период» (055) */
  trial_until?: string | null;
  /** Когда вернуться к клиенту — статус «Отложен» (059) */
  postponed_until?: string | null;
  /** Оператор по номеру (beeline | o | mega, '' — не определен): вычисляется в браузере для колонки и фильтра */
  operator?: string;
  /** Анкета лида (052): название точки, владелец, адрес, желаемый тариф из справочника plans */
  point_name?: string | null;
  owner_name?: string | null;
  address?: string | null;
  preferred_plan_id?: string | null;
  assigned_user?: {
    user_id: string;
    full_name: string;
    role: string;
    color?: string;
  } | null;
  created_user?: {
    user_id: string;
    full_name: string;
    role: string;
    color?: string;
  } | null;
}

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

