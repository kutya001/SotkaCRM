'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { fetchSellerCounts } from '@/lib/services/counters';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, requirePermission } from '@/lib/auth/check-role';
import type { SellerModerationStatus, ConnectionConfirmationStatus } from '@/types/database.types';
import { authenticateSotkaAdmin, fetchSellerDetail, logoutSotkaSession } from '@/lib/services/sotka-api';
import { syncSotkaSellers } from '@/lib/services/sotka-sync';
import { assignSellerToManager, deleteSellerConnections } from '@/lib/services/connections';
import { findSellerByKey } from '@/lib/services/sellers';
import { type SotkaSellerDetail, SotkaAuthError } from '@/lib/sotka';

/** Бюджет времени синхронизации продавцов (serverless-функция Vercel, maxDuration маршрута — 60 с) */
const SYNC_TIME_BUDGET_MS = 20_000;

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
 * Назначение/изменение консультанта продавца с автоматической фиксацией связи в connections
 * и расчетом вознаграждения для зарплат и выплат (право «sellers.assign»)
 * Поддерживает сброс обратно на null («Без консультанта»)
 */
export async function assignSellerManager(
  sellerPhone: string,
  managerId: string | null
): Promise<{ success: boolean; error?: string }> {
  try {
    const ctx = await requirePermission('sellers.assign');
    const { profile } = ctx;

    if (!sellerPhone) {
      return { success: false, error: 'Не указан номер телефона продавца' };
    }

    // Подключение сразу подтверждено, если у назначающего есть право подтверждать (миграция 037);
    // иначе ожидает подтверждения
    const confirmation = ctx.can('connections.confirm') ? 'confirmed' : 'pending';
    const res = await assignSellerToManager({
      sellerPhone,
      managerId,
      actor: profile,
      confirmation,
    });
    if (!res.success) {
      return { success: false, error: res.error };
    }

    // Без права подтверждать: запрос администраторам с составом и одноразовой ссылкой (044)
    if (confirmation === 'pending' && res.connectionId) {
      const h = await headers();
      const host = h.get('x-forwarded-host') || h.get('host');
      const proto = h.get('x-forwarded-proto') || 'https';
      const { notifyConnectionPendingToAdmins } = await import('@/lib/services/connection-notifications');
      await notifyConnectionPendingToAdmins({ connectionId: res.connectionId, appOrigin: host ? `${proto}://${host}` : null }).catch(
        (err) => console.warn('[assignSellerManager] Уведомление администраторам не отправлено:', err)
      );
    }

    revalidatePath('/sellers');
    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/analytics');
    revalidatePath('/');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка назначения консультанта' };
  }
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

/**
 * Синхронизация реестра продавцов из Sotka HQ (кнопка «Синхронизировать»): общий сервис syncSotkaSellers
 * (lib/services/sotka-sync.ts) — тот же путь, что и ночной Vercel Cron. Без limit — с позиции курсора до конца
 * реестра или до бюджета времени (следующий запуск продолжит с того же места); с limit — одна порция с offset.
 */
export async function syncSellersFromSotka(
  offset = 0,
  limit?: number
): Promise<{
  success: boolean;
  syncedCount: number;
  total: number;
  /** Реестр пройден до конца */
  done: boolean;
  /** С какой позиции продолжит следующий запуск */
  nextOffset: number;
  error?: string;
  errorCode?: string;
}> {
  let token = '';
  try {
    await requirePermission('sellers.sync');
    token = await authenticateSotkaAdmin();
    const res = await syncSotkaSellers({
      token,
      offset: limit !== undefined ? offset : undefined,
      limit,
      startedAt: Date.now(),
      timeBudgetMs: SYNC_TIME_BUDGET_MS,
    });

    revalidatePath('/sellers');
    revalidatePath('/leads');
    revalidatePath('/analytics');
    revalidatePath('/');

    return { success: true, syncedCount: res.syncedCount, total: res.total, done: res.done, nextOffset: res.nextOffset };
  } catch (err: any) {
    console.error('[syncSellersFromSotka] Сбой синхронизации продавцов:', err);
    return {
      success: false,
      syncedCount: 0,
      total: 0,
      done: false,
      nextOffset: 0,
      error: err.message || 'Ошибка синхронизации продавцов с Sotka API',
      errorCode: err instanceof SotkaAuthError ? err.code : undefined,
    };
  } finally {
    if (token) await logoutSotkaSession(token);
  }
}

/**
 * Получение детальной карточки продавца напрямую из внешнего API Sotka HQ
 * GET /api/private/v1/admin/sellers-overview/{organization_id}/
 */
export async function getSellerDetailFromSotka(
  organizationId: number | string
): Promise<{ success: boolean; detail?: SotkaSellerDetail; error?: string }> {
  try {
    await requirePermission('sellers.sync');
    const token = await authenticateSotkaAdmin();
    const detail = await fetchSellerDetail(token, organizationId);
    return { success: true, detail };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Ошибка получения детальной информации продавца из Sotka API',
    };
  }
}

/**
 * Безвозвратное удаление продавца (право «sellers.delete») с каскадной очисткой связок
 */
export async function deleteSellerPermanently(
  sellerPhoneOrId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePermission('sellers.delete');
    const supabase = createAdminClient();

    // 1. Находим продавца (в sellers нет колонки seller_id: ищем по organization_id или телефону)
    const seller = await findSellerByKey(supabase, sellerPhoneOrId, ['seller_phone'] as const);
    if (!seller) {
      return { success: false, error: 'Продавец не найден' };
    }
    const targetPhone = seller.seller_phone;

    // 2. Подключения удаляются вместе с начислениями в обоих регистрах; при выплатах — отказ без изменений
    const connRes = await deleteSellerConnections(targetPhone);
    if (!connRes.success) return { success: false, error: connRes.error };

    // 3. Отвязываем лиды
    await supabase
      .from('leads')
      .update({ seller_phone: null, linked_at: null, status: 'Назначен' } as any)
      .eq('seller_phone', targetPhone);

    // 4. Удаляем самого продавца
    const { error: delErr } = await supabase
      .from('sellers')
      .delete()
      .eq('seller_phone', targetPhone);

    if (delErr) throw delErr;

    revalidatePath('/sellers');
    revalidatePath('/leads');
    revalidatePath('/connections');
    revalidatePath('/analytics');
    revalidatePath('/');

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка полного удаления продавца' };
  }
}

