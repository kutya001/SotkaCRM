/**
 * Реестр лидов в серверном режиме таблицы (GET /api/v1/leads): одна страница из представления
 * crm_leads_registry (069) — вкладка, ответственный, поиск, фильтры колонок и уровни сортировки
 * считает база. Права и область данных проверяет маршрут: сюда приходит уже готовая область (scopeUserId).
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { LEAD_PROFILE_FIELDS } from '@/lib/leads/profile';
import { LEAD_STATUSES } from '@/lib/leads/status-rules';
import { bishkekDayBounds } from '@/lib/leads/stats';
import { leadPhoneKey } from '@/lib/leads/duplicates';
import {
  LEADS_OPERATOR_FILTER,
  LEADS_REGISTRY_SPEC,
  LEADS_REGISTRY_VIEW,
  LEADS_SEARCH_COLUMNS,
  defaultLeadsSort,
  operatorFilterCondition,
} from '@/lib/leads/registry';
import { parseFiltersParam, parsePaging, parseSortParam, registryFilterFields, registrySortFields } from '@/lib/registry/query';
import { applyRegistryFilters, applyRegistrySearch, applyRegistrySort } from '@/lib/registry/server';
import { loadOperatorPrefixes } from '@/lib/services/operator-prefixes';
import type { LeadItem, LeadsPageDto } from '@/lib/api/types';
import type { LeadStatus } from '@/types/database.types';

/** Колонки представления crm_leads_registry для строки реестра (без служебных колонок поиска и сортировки) */
const LIST_COLUMNS = [
  'lead_id',
  'client_name',
  'phone',
  'country_code',
  'status',
  'instagram',
  'comment',
  'created_by',
  'assigned_to',
  'seller_phone',
  'linked_at',
  'cancel_reason',
  'cancelled_at',
  'cancel_reason_code',
  'meeting_at',
  'next_contact_at',
  'postponed_until',
  'trial_until',
  ...LEAD_PROFILE_FIELDS,
  'created_at',
  'updated_at',
  'assigned_full_name',
  'assigned_role',
  'assigned_color',
  'created_full_name',
  'created_role',
  'created_color',
].join(', ');

type RegistryRow = Record<string, any> & {
  lead_id: string;
  phone: string | null;
  country_code: string | null;
  assigned_to: string | null;
  created_by: string | null;
};

/** Строка представления → лид реестра: сотрудники — объектами, как у карточки лида */
function toLeadItem(row: RegistryRow) {
  const { assigned_full_name, assigned_role, assigned_color, created_full_name, created_role, created_color, ...lead } = row;
  return {
    ...lead,
    assigned_user:
      lead.assigned_to && assigned_full_name != null
        ? { user_id: lead.assigned_to, full_name: assigned_full_name, role: assigned_role, color: assigned_color }
        : null,
    created_user:
      lead.created_by && created_full_name != null
        ? { user_id: lead.created_by, full_name: created_full_name, role: created_role, color: created_color }
        : null,
  };
}

/** Номеров за один запрос дублей: длина адреса запроса ограничена */
const DUPLICATE_PHONES_CHUNK = 150;
/** Ответ PostgREST на смещение за концом выборки */
const RANGE_NOT_SATISFIABLE = 'PGRST103';

/* Выборка PostgREST: отбор применяется и к странице, и к запросу одного итога — типы выборок разные */
type AnyQuery = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface LeadsRegistryRequest {
  /** null — все лиды (leads.view_all), иначе только назначенные сотруднику или созданные им */
  scopeUserId: string | null;
  /** Параметры запроса: page, limit, search, sort, filters, tab (статус или today), assigned_to (id или unassigned) */
  params: URLSearchParams;
}

/** Страница реестра лидов; assigned_to уже проверен маршрутом (идентификатор или «unassigned») */
export async function listLeadsRegistryPage({ scopeUserId, params }: LeadsRegistryRequest): Promise<LeadsPageDto> {
  const admin = createAdminClient();
  const scopeFilter = scopeUserId ? `assigned_to.eq.${scopeUserId},created_by.eq.${scopeUserId}` : null;

  // Серверный режим таблицы (lib/registry/query.ts): страница, поиск, уровни сортировки, фильтры колонок.
  // Прежние параметры status / sort_by / sort_order тоже принимаются
  const { page, limit } = parsePaging(params, 50);
  const search = (params.get('search') || '').slice(0, 200);
  const tab = params.get('tab') || params.get('status') || 'all';
  const assignedTo = params.get('assigned_to');
  const sortFields = registrySortFields(LEADS_REGISTRY_SPEC);
  let sort = parseSortParam(params.get('sort'), sortFields);
  if (sort.length === 0 && params.get('sort_by')) {
    sort = parseSortParam(`${params.get('sort_by')}:${params.get('sort_order') === 'asc' ? 'asc' : 'desc'}`, sortFields);
  }
  const filters = parseFiltersParam(params.get('filters'), registryFilterFields(LEADS_REGISTRY_SPEC, [LEADS_OPERATOR_FILTER]));

  // «Оператор» — по коду номера с кодами, которые правит администратор (или по умолчанию)
  const operators = filters[LEADS_OPERATOR_FILTER]?.selectedValues;
  let operatorCondition: string | null | undefined;
  if (operators && operators.length > 0) {
    const { operators: lists } = await loadOperatorPrefixes();
    operatorCondition = operatorFilterCondition(operators, Object.fromEntries(lists.map((o) => [o.id, o.prefixes])));
  }

  /** Отбор строк (без сортировки и страницы): один и тот же для страницы и для пересчета итога */
  const narrow = <Q>(input: Q): Q => {
    let query = input as AnyQuery;
    // Область данных: без «leads.view_all» — только свои лиды (назначенные мне или созданные мной)
    if (scopeFilter) query = query.or(scopeFilter);

    // Вкладка: статус воронки или «На сегодня» — срок шага текущего статуса наступил (до конца дня по Бишкеку)
    if (tab === 'today') {
      query = query.lt('next_step_at', new Date(bishkekDayBounds().end).toISOString());
    } else if ((LEAD_STATUSES as readonly string[]).includes(tab)) {
      query = query.eq('status', tab as LeadStatus);
    }

    // Ответственный из ссылки или окна фильтров
    if (assignedTo && assignedTo !== 'all') {
      query = assignedTo === 'unassigned' ? query.is('assigned_to', null) : query.eq('assigned_to', assignedTo);
    }

    query = applyRegistrySearch(query, search, { textColumns: LEADS_SEARCH_COLUMNS, phoneColumn: 'phone' });
    query = applyRegistryFilters(query, filters, LEADS_REGISTRY_SPEC);
    if (operatorCondition !== undefined) {
      query = operatorCondition ? query.or(operatorCondition) : query.is('lead_id', null);
    }
    return query as Q;
  };

  const from = (page - 1) * limit;
  const pageQuery = applyRegistrySort(
    narrow(admin.from(LEADS_REGISTRY_VIEW).select(LIST_COLUMNS, { count: 'exact' })),
    sort,
    LEADS_REGISTRY_SPEC,
    defaultLeadsSort(tab)
  );
  const { data, count, error } = await pageQuery.range(from, from + limit - 1);
  let total = count || 0;
  let rows: RegistryRow[] = [];
  if (error?.code === RANGE_NOT_SATISFIABLE) {
    // Страница за концом списка (записи удалили или фильтр сузил отбор): пустая страница и настоящий итог —
    // таблица сама перейдет на последнюю страницу
    const { count: rest, error: countError } = await narrow(
      admin.from(LEADS_REGISTRY_VIEW).select('lead_id', { count: 'exact', head: true })
    );
    if (countError) throw countError;
    total = rest || 0;
  } else if (error) {
    throw error;
  } else {
    rows = (data || []) as unknown as RegistryRow[];
  }

  // Дубли номера среди лидов, которые видит сотрудник: «Дубль» в строке и подсветка
  const phones = Array.from(new Set(rows.map((r) => r.phone).filter((p): p is string => Boolean(p))));
  const phoneCounts = new Map<string, number>();
  for (let i = 0; i < phones.length; i += DUPLICATE_PHONES_CHUNK) {
    let dupQuery = admin.from('leads').select('phone, country_code').in('phone', phones.slice(i, i + DUPLICATE_PHONES_CHUNK));
    if (scopeFilter) dupQuery = dupQuery.or(scopeFilter);
    const { data: same, error: dupError } = await dupQuery;
    if (dupError) throw dupError;
    for (const lead of same || []) {
      const key = leadPhoneKey(lead.phone, lead.country_code);
      if (key) phoneCounts.set(key, (phoneCounts.get(key) || 0) + 1);
    }
  }

  const items = rows.map((row) => {
    const key = leadPhoneKey(row.phone, row.country_code);
    return { ...toLeadItem(row), duplicate_count: key ? Math.max(0, (phoneCounts.get(key) || 1) - 1) : 0 } as LeadItem;
  });

  return {
    items,
    total,
    page,
    limit,
    // Схема лидов давно включает все статусы и анкету (миграции 050–059): флаги оставлены для совместимости
    status_schema_ready: true,
    profile_schema_ready: true,
    trial_schema_ready: true,
    postponed_schema_ready: true,
  };
}
