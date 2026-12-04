'use server';

import { fetchSellerCounts } from '@/lib/services/counters';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, requirePermission } from '@/lib/auth/check-role';
import type { SellerModerationStatus, ConnectionConfirmationStatus } from '@/types/database.types';
import { deleteSellerPermanently as deleteSellerPermanentlyService } from '@/lib/services/seller-management';

export interface LinkedLeadInfo {
  lead_id: string;
  client_name: string;
  status: string;
  created_at: string;
}

export interface SellerItem {
  seller_id?: string;
  seller_phone: string;
  seller_name: string;
  store: string;
  balance: number;
  plan_name: string;
  plan_id: string | null;
  moderation: SellerModerationStatus;
  is_active: boolean;
  is_deleted_from_source?: boolean;
  outlets_count: number;
  employees_count: number;
  brands: string | null;
  organization_id: string | null;
  registered_at: string | null;
  last_activity: string | null;
  manager_id: string | null;
  synced_at: string;
  /** Итоги транзакций Sotka HQ (миграция 040): пополнения, списания и момент обновления */
  hq_topups_total?: number | null;
  hq_charges_total?: number | null;
  hq_tx_synced_at?: string | null;
  /** Подписка организации в Sotka HQ (047): active / inactive / unknown (не распознана или не проверялась) */
  subscription_state?: 'active' | 'inactive' | 'unknown';
  hq_subscription_status?: string | null;
  hq_tariff?: string | null;
  hq_subscription_until?: string | null;
  hq_subscription_synced_at?: string | null;
  manager_user?: {
    user_id: string;
    full_name: string;
    role: string;
    login: string;
    color?: string;
  } | null;
  linked_lead?: LinkedLeadInfo | null;
  /** Текущее подключение продавца (статус подтверждения администратором, миграция 037) */
  connection?: {
    connection_id: string;
    manager_id: string;
    confirmation_status: ConnectionConfirmationStatus;
    rejection_reason?: string | null;
    /** Участники подключения (043): основной первым */
    participants?: { user_id: string; full_name: string; role: string; login: string; color: string | null }[];
  } | null;
}

export interface SellersStats {
  total: number;
  active: number;
  pendingModeration: number;
  totalBalance: number;
  assigned: number;
}

/**
 * Получение агрегированной статистики по базе продавцов с учетом роли
 */
export async function getSellersStats(): Promise<SellersStats | null> {
  const authCtx = await requireAuth().catch(() => null);
  if (!authCtx || !authCtx.can('sellers.menu')) return null;
  // Считает база (crm_seller_counts, 063) в области реестра: без sellers.view_all — свои и свободные одобренные.
  // null — не посчиталось: в карточках «—», а не нули
  try {
    const counts = await fetchSellerCounts(authCtx.canViewAll('sellers') ? null : authCtx.profile.user_id, 'registry');
    return {
      total: counts.total,
      active: counts.active,
      pendingModeration: counts.pendingModeration,
      totalBalance: counts.totalBalance,
      assigned: counts.assigned,
    };
  } catch (err) {
    console.error('[sellers] счетчики:', err);
    return null;
  }
}

/**
 * Получение списка сотрудников для назначения консультантом
 */
export async function getManagersList(): Promise<
  { user_id: string; full_name: string; role: string; login: string; color?: string }[]
> {
  const authCtx = await requireAuth().catch(() => null);
  if (!authCtx || !authCtx.can('sellers.menu')) return [];

  // Справочник сотрудников для назначения (базовый enum здесь — данные, а не решение о доступе)
  const { data, error } = await createAdminClient()
    .from('users')
    .select('user_id, full_name, role, login, color')
    .eq('is_active', true)
    .in('role', ['admin', 'consultant', 'supervisor'])
    .order('full_name', { ascending: true });

  if (error) {
    console.error('Ошибка при получении списка консультантов:', error);
    return [];
  }

  return (data as any) || [];
}

/**
 * Получение свободных лидов для привязки к продавцу
 * Приоритезирует статус 'Подписан'
 */
export async function getAvailableLeadsForSellerLinking(
  onlySigned: boolean = false
): Promise<{
  leads: {
    lead_id: string;
    client_name: string;
    phone: string;
    country_code?: string | null;
    status: string;
    assigned_to: string | null;
    assigned_user?: {
      user_id: string;
      full_name: string;
      color?: string;
    } | null;
    created_at: string;
  }[];
  error?: string;
}> {
  try {
    const ctx = await requirePermission('sellers.menu');
    const { profile } = ctx;

    let query = createAdminClient()
      .from('leads')
      .select(`
        lead_id,
        client_name,
        phone,
        country_code,
        status,
        assigned_to,
        created_at,
        assigned_user:users!leads_assigned_to_fkey(user_id, full_name, color)
      `)
      .is('seller_phone', null)
      .neq('status', 'Отмена');

    // Область видимости модуля «Лиды»: без «leads.view_all» — только свои
    if (!ctx.canViewAll('leads')) {
      query = query.or(`assigned_to.eq.${profile.user_id},created_by.eq.${profile.user_id}`);
    }

    if (onlySigned) {
      query = query.eq('status', 'Подписан');
    }

    query = query.order('created_at', { ascending: false }).limit(100);

    const { data, error } = await query;

    if (error) {
      return { leads: [], error: error.message };
    }

    const sortedLeads = ((data as any) || []).sort((a: any, b: any) => {
      if (a.status === 'Подписан' && b.status !== 'Подписан') return -1;
      if (a.status !== 'Подписан' && b.status === 'Подписан') return 1;
      return 0;
    });

    return { leads: sortedLeads };
  } catch (err: any) {
    return { leads: [], error: err.message || 'Ошибка загрузки доступных лидов' };
  }
}

/** Обертка для страницы: логика — `deleteSellerPermanently` в `@/lib/services/seller-management` */
export async function deleteSellerPermanently(...args: Parameters<typeof deleteSellerPermanentlyService>) {
  return deleteSellerPermanentlyService(...args);
}
