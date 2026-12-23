/** Типы ответов и тел запросов REST API v1 (общие для модулей клиента и страниц) */
import type { SalesCatalog } from '@/lib/sales/catalog';
import type { LeadEventDto } from '@/lib/leads/history';
import type { StatusDynamicsActor, StatusDynamicsCell, StatusLeadItem } from '@/lib/analytics/status-dynamics';
import type { ConnectionConfirmationStatus, LeadStatus, SellerModerationStatus } from '@/types/database.types';

/** Разрез аналитики по сотрудникам за период */
export interface AnalyticsEmployeeRow {
  employee_id: string;
  name: string;
  role: string;
  color: string | null;
  total_leads: number;
  signed_leads: number;
  conversion_rate: number;
  /** Подтвержденные подключения за период (участник — целиком) */
  connections: number;
}

export interface AnalyticsEmployeesDto {
  leaderboard: AnalyticsEmployeeRow[];
  period: { start_date: string | null; end_date: string | null };
}

/** Динамика смен статуса лидов за период (071) */
export interface StatusDynamicsDto {
  cells: StatusDynamicsCell[];
  actors: StatusDynamicsActor[];
  /** Сотрудники для подписей: короткое имя, цвет, действует ли */
  employees: { user_id: string; name: string; color: string | null; is_active: boolean }[];
  /** Лидов затронуто за период */
  leads_total: number;
  /** С какого момента ведется журнал изменений (ISO) */
  journal_start: string | null;
  /** all — все сотрудники (analytics.view_all), own — только свои смены */
  scope: 'all' | 'own';
  me: string;
  period: { start_date: string | null; end_date: string | null };
}

/** Лиды, статусы которых сотрудник менял за период */
export interface StatusDynamicsLeadsDto {
  items: StatusLeadItem[];
  total: number;
  page: number;
  limit: number;
  /** Показаны только лиды, доступные смотрящему (нет права видеть все лиды) */
  restricted: boolean;
}

/** Журнал изменений лида */
export interface LeadHistoryDto {
  events: LeadEventDto[];
  users: Record<string, string>;
  plans: Record<string, string>;
  history_available: boolean;
}

/** Каталог скриптов продаж с флагом права на редактирование */
export type SalesCatalogDto = SalesCatalog & { can_manage: boolean };

export interface SalesScriptPayload {
  category: string;
  stage: string;
  title: string;
  body: string;
  tags: string[] | string;
  is_active: boolean;
}

export interface SalesTariffPayload {
  name: string;
  price: number;
  period_days: number;
  points: number;
  employees: number;
  messages_per_month: number | null;
  modules: string[];
  features: string[];
}


/** Результат проверки дубликата номера (lib/services/lead-duplicates.ts) */
export interface PhoneDuplicatesDto {
  phone_key: string;
  leads: {
    lead_id: string;
    visible: boolean;
    client_name: string | null;
    status: string;
    assigned_name: string | null;
    created_at: string;
  }[];
  seller: { seller_phone: string; seller_name: string; manager_name: string | null; moderation: string } | null;
}

/** Поля смены статуса лида (051) */
export interface LeadStatusExtra {
  cancel_reason?: string;
  cancel_reason_code?: string;
  meeting_at?: string;
  next_contact_at?: string;
  /** Комментарий к смене статуса — запись в истории комментариев лида */
  comment?: string;
  /** Окончание пробного периода — статус «Пробный период» */
  trial_until?: string;
  /** Когда вернуться к клиенту — статус «Отложен» */
  postponed_until?: string;
  /** Уточнение данных клиента — только для статусов с датой: встреча, звонок, отложен, пробный период (null — очистить поле) */
  client_name?: string | null;
  point_name?: string | null;
  owner_name?: string | null;
  address?: string | null;
  preferred_plan_id?: string | null;
}

/** Комментарий лида (lib/services/lead-comments.ts) */
export interface LeadCommentDto {
  comment_id: string;
  lead_id: string;
  body: string;
  created_at: string;
  is_legacy: boolean;
  author: { user_id: string; full_name: string; short_name?: string | null; color: string | null } | null;
}

export interface LeadCommentsResponse {
  comments: LeadCommentDto[];
  /** false — миграция 048 не применена: истории нет, только текущий комментарий */
  history_available: boolean;
  can_comment: boolean;
}

export interface OnboardingProgressDto {
  tour_id: string;
  status: 'in_progress' | 'completed' | 'skipped';
  steps_seen: number;
  total_steps: number;
  tour_version: number;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
}

export interface TrainingReportDto {
  /** false — миграция 049 не применена */
  available: boolean;
  tours: { id: string; title: string; version: number }[];
  rows: {
    user_id: string;
    full_name: string;
    login: string;
    color: string | null;
    role_name: string;
    disabled_all: boolean;
    completed: number;
    applicable: number;
    tours: Record<
      string,
      {
        applicable: boolean;
        status: OnboardingProgressDto['status'] | null;
        steps_seen: number;
        total_steps: number;
        finished_at: string | null;
        updated_at: string | null;
        tour_version: number | null;
      }
    >;
  }[];
}


export interface TaskUserRef {
  user_id: string;
  full_name: string;
  login: string;
  role: string;
  color: string | null;
}

export interface TaskItem {
  task_id: string;
  title: string;
  description: string | null;
  status: 'Открыт' | 'Назначен' | 'Выполнен' | 'Отложен' | 'Отмена';
  priority: 'low' | 'normal' | 'high';
  assigned_to: string | null;
  created_by: string;
  due_date: string | null;
  completed_at: string | null;
  result_note: string | null;
  created_at: string;
  updated_at: string;
  assigned_user: TaskUserRef | null;
  creator: TaskUserRef | null;
  is_overdue: boolean;
}

export interface TaskInput {
  title: string;
  description?: string | null;
  assigned_to?: string | null;
  due_date?: string | null;
  priority?: 'low' | 'normal' | 'high';
}

export interface PlanEmployee {
  user_id: string;
  full_name: string;
  login: string;
  role: string;
  color: string | null;
  is_active: boolean;
}

export interface PlanItem {
  plan_id: string;
  scope: 'personal' | 'team';
  user_id: string | null;
  period_kind: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'half_year' | 'yearly';
  period_start: string;
  period_end: string;
  target_count: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  user: PlanEmployee | null;
  actual_count: number;
  percent: number;
  remaining: number;
  progress_status: 'done' | 'active' | 'overdue' | 'upcoming';
  elapsed_share: number;
}

export interface RoleItem {
  role_id: string;
  code: string;
  name: string;
  description: string | null;
  base_role: 'admin' | 'supervisor' | 'consultant' | 'smm';
  is_system: boolean;
  is_admin: boolean;
  sort_order: number;
  permissions: string[];
  users_count: number;
}

export interface RoleInput {
  name: string;
  description?: string | null;
  base_role?: 'admin' | 'supervisor' | 'consultant' | 'smm';
  permissions?: string[];
}

/** Лид реестра и карточки: строка GET /api/v1/leads и ответ GET /api/v1/leads/[id] */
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
  /** Оператор по номеру (beeline | o | mega, '' — не определен): вычисляется в браузере для метки; фильтр — на сервере */
  operator?: string;
  /** Сколько еще лидов с тем же номером видит сотрудник (считает GET /api/v1/leads) */
  duplicate_count?: number;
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

/** Страница реестра лидов (серверный режим таблицы) */
export interface LeadsPageDto {
  items: LeadItem[];
  /** Всего лидов по запросу: вкладка, ответственный, поиск и фильтры колонок */
  total: number;
  page: number;
  limit: number;
  status_schema_ready: boolean;
  profile_schema_ready: boolean;
  trial_schema_ready: boolean;
  postponed_schema_ready: boolean;
}

/** Лид, привязанный к продавцу (реестр продавцов) */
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

/**
 * Счетчики реестра продавцов в области сотрудника (crm_seller_registry_facets, 070):
 * вкладки и подписка — в выбранной группе организаций, «Организации» и признак итогов — по всей области
 */
export interface SellerRegistryFacets {
  /** Прошли модерацию */
  approved: number;
  /** На модерации, отклонены, заблокированы */
  others: number;
  tab_all: number;
  tab_my: number;
  tab_unassigned: number;
  subscription_active: number;
  subscription_inactive: number;
  subscription_unknown: number;
  /** Варианты фильтра «Тариф подписки» и «Тариф» */
  hq_tariffs: string[];
  plan_names: string[];
  /** Есть организации с устаревшими итогами транзакций или непроверенной подпиской Sotka */
  hq_stale: boolean;
}

/** Страница реестра продавцов (GET /api/v1/sellers) */
export interface SellersPageDto {
  items: SellerItem[];
  total: number;
  page: number;
  limit: number;
  /** null — счетчики не посчитались (на странице «—») или запрошен один продавец (phone) */
  facets: SellerRegistryFacets | null;
  /** Когда данные обновлены из Sotka; null — не удалось узнать или запрошен один продавец (phone) */
  sync: import('@/lib/sellers/sync-status').SellersSyncInfo | null;
}
