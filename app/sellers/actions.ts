'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { fetchSellerCounts } from '@/lib/services/counters';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, requirePermission, type AuthContext } from '@/lib/auth/check-role';
import type { UserRole, SellerModerationStatus, ConnectionConfirmationStatus } from '@/types/database.types';
import { authenticateSotkaAdmin, fetchSellerDetail, logoutSotkaSession } from '@/lib/services/sotka-api';
import { syncSotkaSellers } from '@/lib/services/sotka-sync';
import { linkLeadToSellerAtomic } from '@/lib/services/lead-linking';
import { assignSellerToManager, deleteSellerConnections } from '@/lib/services/connections';
import { applySellersOrder, findSellerByKey, isSellerInScope, sellersOwnScopeFilter } from '@/lib/services/sellers';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { type SotkaSellerDetail, SotkaAuthError } from '@/lib/sotka';
import { ilikeAnyFilter } from '@/lib/api/search';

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

export interface GetSellersParams {
  page?: number;
  pageSize?: number;
  search?: string;
  moderation?: string;
  isActive?: string; // 'all' | 'true' | 'false'
  managerId?: string; // 'all' | 'unassigned' | string
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface SellersResponse {
  sellers: SellerItem[];
  totalCount: number;
  currentUserRole?: UserRole;
  currentUserId?: string;
  hasAvailableLeads?: boolean;
  error?: string;
}

export interface SellersStats {
  total: number;
  active: number;
  pendingModeration: number;
  totalBalance: number;
  assigned: number;
}

/**
 * Запрос свободных лидов для привязки к продавцу в области видимости модуля «Лиды»:
 * без «leads.view_all» — только назначенные сотруднику или созданные им
 */
function availableLeadsCountQuery(ctx: Pick<AuthContext, 'canViewAll' | 'profile'>) {
  const admin = createAdminClient();
  let query = admin
    .from('leads')
    .select('lead_id', { count: 'exact', head: true })
    .is('seller_phone', null)
    .neq('status', 'Отмена');

  if (!ctx.canViewAll('leads')) {
    query = query.or(`assigned_to.eq.${ctx.profile.user_id},created_by.eq.${ctx.profile.user_id}`);
  }
  return query;
}

/**
 * Получение списка продавцов с пагинацией, фильтрацией, связанным лидом и изоляцией
 */
export async function getSellers(params: GetSellersParams = {}): Promise<SellersResponse> {
  let authCtx;
  try {
    authCtx = await requireAuth();
  } catch (err: any) {
    return { sellers: [], totalCount: 0, error: err?.message || 'Пользователь не аутентифицирован' };
  }
  const { profile } = authCtx;

  // Доступ к реестру продавцов — право «sellers.menu»
  if (!authCtx.can('sellers.menu')) {
    return {
      sellers: [],
      totalCount: 0,
      currentUserRole: profile.role as UserRole,
      currentUserId: profile.user_id,
      error: 'Недостаточно прав: доступ к реестру продавцов закрыт',
    };
  }

  // Права роли могут превышать базовую RLS-роль: читаем сервисным клиентом с явным фильтром области
  const supabase = createAdminClient();
  const viewAll = authCtx.canViewAll('sellers');

  const {
    page = 1,
    pageSize = 50,
    search,
    moderation,
    isActive,
    managerId,
    sortBy = 'registered_at',
    sortOrder = 'desc',
  } = params;

  let query = supabase.from('sellers').select(
    `
      seller_phone,
      seller_name,
      store,
      balance,
      plan_name,
      plan_id,
      moderation,
      is_active,
      outlets_count,
      employees_count,
      brands,
      organization_id,
      registered_at,
      last_activity,
      manager_id,
      synced_at
    `,
    { count: 'exact' }
  );

  // СТРОГАЯ ИЗОЛЯЦИЯ без «sellers.view_all»: только свои продавцы либо свободные одобренные
  if (!viewAll) {
    if (managerId === 'unassigned') {
      query = query.is('manager_id', null).eq('moderation', 'approved');
    } else if (managerId === profile.user_id || managerId === 'my') {
      query = query.eq('manager_id', profile.user_id);
    } else {
      query = query.or(sellersOwnScopeFilter(profile.user_id));
    }
  } else {
    // С правом «видеть всех» доступен произвольный фильтр по модерации и консультанту
    if (moderation && moderation !== 'all') {
      query = query.eq('moderation', moderation as SellerModerationStatus);
    }

    if (managerId && managerId !== 'all') {
      if (managerId === 'unassigned') {
        query = query.is('manager_id', null);
      } else if (managerId === 'my') {
        query = query.eq('manager_id', profile.user_id);
      } else {
        query = query.eq('manager_id', managerId);
      }
    }
  }

  // Поиск по телефону, имени продавца или названию магазина
  if (search && search.trim()) {
    query = query.or(ilikeAnyFilter(['seller_phone', 'seller_name', 'store'], search));
  }

  // Фильтр по активности
  if (isActive && isActive !== 'all') {
    query = query.eq('is_active', isActive === 'true');
  }

  // Сортировка: по умолчанию по дате регистрации, с уникальным ключом в конце
  query = applySellersOrder(query, sortBy, sortOrder);

  // Пагинация
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  // Параллельная проверка наличия свободных лидов для привязки (в области видимости лидов)
  const [{ data: sellersData, count, error }, { count: availableLeadsCount }] = await Promise.all([
    query,
    availableLeadsCountQuery(authCtx),
  ]);

  const hasAvailableLeads = (availableLeadsCount || 0) > 0;

  if (error) {
    console.error('Ошибка при получении продавцов:', error);
    return {
      sellers: [],
      totalCount: 0,
      currentUserRole: profile.role as UserRole,
      currentUserId: profile.user_id,
      hasAvailableLeads,
      error: error.message,
    };
  }

  // Параллельное обогащение данными менеджеров и связанных лидов
  const managerIds = Array.from(
    new Set((sellersData || []).map((s) => s.manager_id).filter((id): id is string => Boolean(id)))
  );
  const sellerPhones = (sellersData || []).map((s) => s.seller_phone);

  const [managersResult, leadsResult, connectionsResult] = await Promise.all([
    managerIds.length > 0
      ? supabase
          .from('users')
          .select('user_id, full_name, role, login, color')
          .in('user_id', managerIds)
      : Promise.resolve({ data: null }),
    sellerPhones.length > 0
      ? supabase
          .from('leads')
          .select('lead_id, client_name, status, created_at, seller_phone')
          .in('seller_phone', sellerPhones)
      : Promise.resolve({ data: null }),
    sellerPhones.length > 0
      ? supabase
          .from('connections')
          .select('connection_id, seller_phone, manager_id, confirmation_status, rejection_reason, assigned_at')
          .in('seller_phone', sellerPhones)
          .order('assigned_at', { ascending: false })
      : Promise.resolve({ data: null }),
  ]);

  // Текущее подключение продавца — статус подтверждения администратором (037)
  const connectionsMap = new Map<string, NonNullable<SellerItem['connection']>>();
  if (connectionsResult.data) {
    for (const c of connectionsResult.data) {
      if (!connectionsMap.has(c.seller_phone)) {
        connectionsMap.set(c.seller_phone, {
          connection_id: c.connection_id,
          manager_id: c.manager_id,
          confirmation_status: c.confirmation_status,
          rejection_reason: c.rejection_reason,
        });
      }
    }
  }

  const managersMap = new Map<string, { user_id: string; full_name: string; role: string; login: string; color?: string }>();
  if (managersResult.data) {
    managersResult.data.forEach((m) => managersMap.set(m.user_id, m));
  }

  const leadsMap = new Map<string, LinkedLeadInfo>();
  if (leadsResult.data) {
    leadsResult.data.forEach((l) => {
      if (l.seller_phone) {
        leadsMap.set(l.seller_phone, {
          lead_id: l.lead_id,
          client_name: l.client_name,
          status: l.status,
          created_at: l.created_at,
        });
      }
    });
  }

  const enrichedSellers: SellerItem[] = (sellersData || []).map((seller) => ({
    ...seller,
    manager_user: seller.manager_id ? managersMap.get(seller.manager_id) || null : null,
    linked_lead: leadsMap.get(seller.seller_phone) || null,
    connection: connectionsMap.get(seller.seller_phone) || null,
  }));

  return {
    sellers: enrichedSellers,
    totalCount: count || 0,
    currentUserRole: profile.role as UserRole,
    currentUserId: profile.user_id,
    hasAvailableLeads,
  };
}

/**
 * Проверка наличия свободных лидов, доступных для привязки к продавцу
 */
export async function checkAvailableLeadsExist(): Promise<boolean> {
  try {
    const authCtx = await requireAuth();

    if (!authCtx.can('sellers.menu')) {
      return false;
    }

    const { count, error } = await availableLeadsCountQuery(authCtx);
    if (error) {
      console.error('Ошибка проверки наличия доступных лидов:', error);
      return false;
    }

    return (count || 0) > 0;
  } catch (err) {
    console.error('Ошибка в checkAvailableLeadsExist:', err);
    return false;
  }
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
 * Ручное связывание продавца с лидом (право «sellers.link_lead») с автоматическим
 * назначением консультанта из лида и мгновенным расчетом выплат в connections
 */
export async function linkSellerToLeadAction(
  sellerPhone: string,
  leadId: string
): Promise<{ success: boolean; error?: string; connectionFeeAmount?: number }> {
  try {
    const ctx = await requirePermission('sellers.link_lead');

    if (!sellerPhone || !leadId) {
      return { success: false, error: 'Не указан продавец или лид' };
    }

    const { data: sellerCheck } = await createAdminClient()
      .from('sellers')
      .select('seller_phone, manager_id, moderation')
      .eq('seller_phone', sellerPhone)
      .maybeSingle();

    if (sellerCheck && !isSellerInScope(ctx, sellerCheck)) {
      return { success: false, error: 'Продавец вне вашей области видимости' };
    }

    // Подключенный продавец: лид привязывается к существующему подключению (администратор или участник, 046)
    const result = await linkLeadToSellerAtomic(ctx, { leadId, sellerPhone, via: 'seller' });

    if (!result.success) {
      return { success: false, error: result.error || 'Ошибка при связывании продавца с лидом' };
    }

    revalidatePath('/sellers');
    revalidatePath('/leads');
    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/analytics');
    revalidatePath('/');

    return {
      success: true,
      connectionFeeAmount: result.connectionFeeAmount,
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'Сбой при связывании продавца с лидом' };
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



