/**
 * Реестр продавцов в серверном режиме таблицы: колонки DataJournal → колонки представления
 * crm_sellers_registry (070), поиск, порядок по умолчанию и разбор счетчиков реестра.
 *
 * Файл чистый (относительные импорты с `.ts`): используется маршрутом, страницей и scripts/verify-registry-query.mjs.
 */
import type { RegistrySpec } from '../registry/query.ts';
import type { SortRule } from '../utils/sort-rules.ts';
import { LEAD_STATUSES } from '../leads/status-rules.ts';

export const SELLERS_REGISTRY_VIEW = 'crm_sellers_registry';

export const SELLER_SUBSCRIPTION_STATES = ['active', 'inactive', 'unknown'] as const;
export type SellerSubscriptionState = (typeof SELLER_SUBSCRIPTION_STATES)[number];
export const SELLER_MODERATION_STATES = ['approved', 'pending', 'rejected', 'blocked'] as const;
export const CONNECTION_CONFIRMATION_STATES = ['pending', 'confirmed', 'rejected'] as const;

/** Колонки таблицы «Продавцы»: что сервер фильтрует и сортирует (ключ — колонка DataJournal) */
export const SELLERS_REGISTRY_SPEC: RegistrySpec = {
  tiebreaker: 'seller_phone',
  columns: {
    seller_name: { column: 'seller_name', kind: 'text' },
    subscription_state: { column: 'subscription_state', kind: 'enum', values: SELLER_SUBSCRIPTION_STATES },
    hq_tariff: { column: 'hq_tariff', kind: 'text' },
    store: { column: 'store', kind: 'text' },
    seller_phone: { column: 'seller_phone', kind: 'text', phone: true },
    balance: { column: 'balance', kind: 'number' },
    hq_topups_total: { column: 'hq_topups_total', kind: 'number' },
    hq_charges_total: { column: 'hq_charges_total', kind: 'number' },
    plan_name: { column: 'plan_name', kind: 'text' },
    moderation: { column: 'moderation', kind: 'enum', values: SELLER_MODERATION_STATES },
    is_active: { column: 'is_active', kind: 'boolean' },
    outlets_count: { column: 'outlets_count', kind: 'number' },
    employees_count: { column: 'employees_count', kind: 'number' },
    registered_at: { column: 'registered_at', kind: 'date' },
    // Номер организации Sotka растет с регистрацией: второй ключ порядка по умолчанию, если даты нет
    organization_seq: { column: 'organization_seq', kind: 'number' },
    // Консультант: фильтр по идентификатору, сортировка и поиск — по имени
    manager_id: { column: 'manager_id', kind: 'uuid', sortColumn: 'manager_name', searchColumn: 'manager_name' },
    connection_confirmation: { column: 'connection_confirmation', kind: 'enum', values: CONNECTION_CONFIRMATION_STATES },
    // Статус лида — enum lead_status: сортировка в порядке воронки
    linked_lead_status: { column: 'linked_lead_status', kind: 'enum', values: LEAD_STATUSES },
  },
};

/** Общий поиск: имя, магазин, номер (и цифрами в любой записи), тарифы, консультант, имя привязанного лида */
export const SELLERS_SEARCH_COLUMNS = [
  'seller_name',
  'store',
  'seller_phone',
  'plan_name',
  'hq_tariff',
  'manager_name',
  'linked_lead_client_name',
] as const;

/** Порядок по умолчанию — новые регистрации сверху (без даты — по номеру организации Sotka) */
export const DEFAULT_SELLERS_SORT: readonly SortRule[] = [
  { field: 'registered_at', order: 'desc' },
  { field: 'organization_seq', order: 'desc' },
];

/** Вкладка реестра: все, мои (консультант — я), без консультанта */
export const SELLER_TABS = ['all', 'my', 'unassigned'] as const;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Ответ crm_seller_registry_facets → счетчики страницы; не объект — null (на странице «—») */
export function sellerRegistryFacetsFromAggregate(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    approved: num(r.approved),
    others: num(r.others),
    tab_all: num(r.tab_all),
    tab_my: num(r.tab_my),
    tab_unassigned: num(r.tab_unassigned),
    subscription_active: num(r.subscription_active),
    subscription_inactive: num(r.subscription_inactive),
    subscription_unknown: num(r.subscription_unknown),
    hq_tariffs: strings(r.hq_tariffs),
    plan_names: strings(r.plan_names),
    hq_stale: r.hq_stale === true,
  };
}
