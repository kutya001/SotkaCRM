/** Типы ответов и тел запросов REST API v1 (общие для модулей клиента и страниц) */
import type { SalesCatalog } from '@/lib/sales/catalog';
import type { LeadEventDto } from '@/lib/leads/history';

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
