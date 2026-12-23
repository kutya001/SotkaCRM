/**
 * Реестр продавцов в серверном режиме таблицы (GET /api/v1/sellers): одна страница из представления
 * crm_sellers_registry (070) — вкладка, группа организаций, фильтры страницы, поиск, фильтры колонок и уровни
 * сортировки считает база; счетчики вкладок и подписки — crm_seller_registry_facets.
 * Права проверяет маршрут: сюда приходит готовая область данных (scopeUserId).
 */
import { createAdminClient } from '@/lib/supabase/admin';
import {
  DEFAULT_SELLERS_SORT,
  SELLERS_REGISTRY_SPEC,
  SELLERS_REGISTRY_VIEW,
  SELLERS_SEARCH_COLUMNS,
  SELLER_SUBSCRIPTION_STATES,
} from '@/lib/sellers/registry';
import { parseFiltersParam, parsePaging, parseSortParam, registryFilterFields, registrySortFields } from '@/lib/registry/query';
import { applyRegistryFilters, applyRegistrySearch, applyRegistrySort, fetchRegistryPage } from '@/lib/registry/server';
import { sellersOwnScopeFilter } from '@/lib/services/sellers';
import { fetchSellerRegistryFacets } from '@/lib/services/counters';
import { readSellersSyncInfo } from '@/lib/services/sotka-sync';
import type { SellersSyncInfo } from '@/lib/sellers/sync-status';
import type { SellerItem, SellerRegistryFacets, SellersPageDto } from '@/lib/api/types';

/** Колонки представления для строки реестра (без служебных колонок сортировки) */
const LIST_COLUMNS = [
  'seller_phone',
  'seller_name',
  'store',
  'plan_id',
  'plan_name',
  'balance',
  'moderation',
  'is_active',
  'registered_at',
  'last_activity',
  'employees_count',
  'outlets_count',
  'brands',
  'organization_id',
  'manager_id',
  'synced_at',
  'is_deleted_from_source',
  'hq_topups_total',
  'hq_charges_total',
  'hq_tx_synced_at',
  'subscription_state',
  'hq_subscription_status',
  'hq_tariff',
  'hq_subscription_until',
  'hq_subscription_synced_at',
  'manager_full_name',
  'manager_role',
  'manager_login',
  'manager_color',
  'linked_lead_id',
  'linked_lead_client_name',
  'linked_lead_status',
  'linked_lead_created_at',
  'connection_id',
  'connection_manager_id',
  'connection_confirmation',
  'connection_rejection_reason',
].join(', ');

type RegistryRow = Record<string, any> & {
  seller_phone: string;
  manager_id: string | null;
  connection_id: string | null;
  connection_manager_id: string | null;
};

type StaffRef = { user_id: string; full_name: string; role: string; login: string; color: string | null };

/* Выборка PostgREST: отбор применяется и к странице, и к запросу одного итога — типы выборок разные */
type AnyQuery = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface SellersRegistryRequest {
  /** null — все продавцы (sellers.view_all), иначе свои и свободные одобренные */
  scopeUserId: string | null;
  /** Сотрудник, который смотрит реестр: вкладка «Мои продавцы» и фильтр «Мои» */
  meId: string;
  /**
   * Параметры: page, limit, search, sort, filters; tab (all | my | unassigned), orgs (approved | others),
   * active (all | true | false), manager (all | my | unassigned | идентификатор — проверен маршрутом),
   * subscription (all | active | inactive | unknown); phone — один продавец по номеру-ключу (без вкладок и фильтров)
   */
  params: URLSearchParams;
}

/** Строка представления → продавец реестра: консультант, лид и подключение — объектами, как раньше */
function toSellerItem(row: RegistryRow, participants: Map<string, StaffRef[]>): SellerItem {
  const {
    manager_full_name,
    manager_role,
    manager_login,
    manager_color,
    linked_lead_id,
    linked_lead_client_name,
    linked_lead_status,
    linked_lead_created_at,
    connection_id,
    connection_manager_id,
    connection_confirmation,
    connection_rejection_reason,
    ...seller
  } = row;
  return {
    ...(seller as SellerItem),
    manager_user:
      row.manager_id && manager_full_name != null
        ? { user_id: row.manager_id, full_name: manager_full_name, role: manager_role, login: manager_login, color: manager_color ?? undefined }
        : null,
    linked_lead: linked_lead_id
      ? { lead_id: linked_lead_id, client_name: linked_lead_client_name, status: linked_lead_status, created_at: linked_lead_created_at }
      : null,
    connection: connection_id
      ? {
          connection_id,
          // connections.manager_id — NOT NULL (подключивший сотрудник)
          manager_id: connection_manager_id as string,
          confirmation_status: connection_confirmation,
          rejection_reason: connection_rejection_reason,
          participants: participants.get(connection_id) || [],
        }
      : null,
  };
}

/** Участники текущих подключений страницы (043): основной первым, затем по времени добавления */
async function loadParticipants(rows: RegistryRow[]): Promise<Map<string, StaffRef[]>> {
  const result = new Map<string, StaffRef[]>();
  const connections = rows.filter((r) => r.connection_id) as (RegistryRow & { connection_id: string })[];
  if (connections.length === 0) return result;
  const admin = createAdminClient();
  const { data: partRows, error } = await admin
    .from('connection_participants')
    .select('connection_id, user_id, added_at')
    .in('connection_id', connections.map((c) => c.connection_id))
    .order('added_at', { ascending: true });
  if (error) throw error;

  const byConnection = new Map<string, string[]>();
  for (const r of partRows || []) {
    const list = byConnection.get(r.connection_id) || [];
    list.push(r.user_id);
    byConnection.set(r.connection_id, list);
  }
  const idsOf = (c: RegistryRow & { connection_id: string }) =>
    Array.from(new Set([c.connection_manager_id, ...(byConnection.get(c.connection_id) || [])].filter((id): id is string => Boolean(id))));

  const userIds = Array.from(new Set(connections.flatMap(idsOf)));
  const users = new Map<string, StaffRef>();
  if (userIds.length > 0) {
    const { data, error: usersError } = await admin.from('users').select('user_id, full_name, role, login, color').in('user_id', userIds);
    if (usersError) throw usersError;
    for (const u of data || []) users.set(u.user_id, { ...u, color: u.color ?? null });
  }
  for (const c of connections) {
    result.set(
      c.connection_id,
      idsOf(c).map((id) => users.get(id) || { user_id: id, full_name: 'Сотрудник', role: '', login: '', color: null })
    );
  }
  return result;
}

/** Страница реестра продавцов и счетчики вкладок, подписки и «Организаций» */
export async function listSellersRegistryPage({ scopeUserId, meId, params }: SellersRegistryRequest): Promise<SellersPageDto> {
  const admin = createAdminClient();
  const { page, limit } = parsePaging(params, 50);
  const phone = (params.get('phone') || '').trim().slice(0, 32);
  const search = (params.get('search') || '').slice(0, 200);
  const tab = params.get('tab') || 'all';
  const others = params.get('orgs') === 'others';
  const active = params.get('active');
  const manager = params.get('manager');
  const subscription = params.get('subscription');
  const sort = parseSortParam(params.get('sort'), registrySortFields(SELLERS_REGISTRY_SPEC));
  const filters = parseFiltersParam(params.get('filters'), registryFilterFields(SELLERS_REGISTRY_SPEC));

  /** Отбор строк (без сортировки и страницы): один и тот же для страницы и для пересчета итога */
  const narrow = (input: AnyQuery): AnyQuery => {
    let query = input;
    // Область данных: без «sellers.view_all» — свои и свободные одобренные
    if (scopeUserId) query = query.or(sellersOwnScopeFilter(scopeUserId));
    // Один продавец (обновление открытой карточки): только область и номер
    if (phone) return query.eq('seller_phone', phone);

    // Группа «Организации»: прошедшие модерацию или другие (на модерации, отклоненные, заблокированные)
    query = others ? query.neq('moderation', 'approved') : query.eq('moderation', 'approved');

    if (tab === 'my') query = query.eq('manager_id', meId);
    else if (tab === 'unassigned') query = query.is('manager_id', null);

    if (active === 'true' || active === 'false') query = query.eq('is_active', active === 'true');
    if (manager && manager !== 'all') {
      if (manager === 'unassigned') query = query.is('manager_id', null);
      else query = query.eq('manager_id', manager === 'my' ? meId : manager);
    }
    if (subscription && (SELLER_SUBSCRIPTION_STATES as readonly string[]).includes(subscription)) {
      query = query.eq('subscription_state', subscription);
    }

    query = applyRegistrySearch(query, search, { textColumns: SELLERS_SEARCH_COLUMNS, phoneColumn: 'seller_phone' });
    return applyRegistryFilters(query, filters, SELLERS_REGISTRY_SPEC);
  };

  // Счетчики не ломают реестр: при ошибке — null («—» на странице)
  const facetsPromise: Promise<SellerRegistryFacets | null> = phone
    ? Promise.resolve(null)
    : fetchSellerRegistryFacets(scopeUserId, meId, others).catch((err) => {
        console.error('[sellers] счетчики реестра:', err);
        return null;
      });

  const syncPromise: Promise<SellersSyncInfo | null> = phone
    ? Promise.resolve(null)
    : readSellersSyncInfo().catch((err) => {
        console.error('[sellers] время синхронизации:', err);
        return null;
      });

  const [{ rows, total }, facets, sync] = await Promise.all([
    fetchRegistryPage<RegistryRow>({
      client: admin,
      view: SELLERS_REGISTRY_VIEW,
      columns: LIST_COLUMNS,
      keyColumn: 'seller_phone',
      narrow,
      order: (query) => applyRegistrySort(query, sort, SELLERS_REGISTRY_SPEC, DEFAULT_SELLERS_SORT),
      page,
      limit,
    }),
    facetsPromise,
    syncPromise,
  ]);

  const participants = await loadParticipants(rows);
  return {
    items: rows.map((row) => toSellerItem(row, participants)),
    total,
    page,
    limit,
    facets,
    sync,
  };
}
