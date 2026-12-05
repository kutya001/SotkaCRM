/**
 * Счетчики из SQL-функций миграции 063: база считает одним запросом, без потолка 1000 строк PostgREST.
 *
 * Вызывать только после проверки прав в коде (requireAuth / requirePermission): область видимости
 * передается параметром, функции выполняются сервисным ключом (EXECUTE только у service_role).
 * Ошибка базы пробрасывается — вызывающий показывает «не удалось загрузить», а не нули.
 */
import { createAdminClient } from '@/lib/supabase/admin';
import {
  cancelReasonsFromAggregate,
  createdPeriodsFromAggregate,
  leadCountsFromAggregate,
  leadsInStatuses,
  type CancelReasonCount,
  type LeadStatusCounts,
} from '@/lib/leads/stats';
import {
  connectionCountsFromAggregate,
  matrixCellsFromAggregate,
  monthsFromAggregate,
  planFactsFromAggregate,
  salaryTotalsFromAggregate,
  sellerCountsFromAggregate,
  type ConnectionCounts,
  type LeadMatrixCell,
  type SalaryMonthTotals,
  type SellerCounts,
} from '@/lib/stats/aggregates';
import { sellerRegistryFacetsFromAggregate } from '@/lib/sellers/registry';
import {
  parseStatusDynamics,
  parseStatusLeads,
  type StatusDynamics,
  type StatusLeadItem,
} from '@/lib/analytics/status-dynamics';
import type { SellerRegistryFacets } from '@/lib/api/types';

export type LeadCountScope = 'any' | 'assigned' | 'created';

export interface LeadCountsResult {
  counts: LeadStatusCounts;
  cancelReasons: CancelReasonCount[];
  created: { today: number; week: number; month: number };
  /** Лидов в перечисленных статусах */
  inStatuses: (statuses: readonly string[]) => number;
}

/**
 * Лиды по статусам. userId = null — все лиды (право view_all проверено вызывающим).
 * scope: 'any' — назначенные или созданные (как реестр), 'assigned', 'created'.
 * from / to — период по дате создания (ISO).
 */
export async function fetchLeadCounts(options: {
  userId: string | null;
  scope?: LeadCountScope;
  from?: string | null;
  to?: string | null;
}): Promise<LeadCountsResult> {
  const { data, error } = await createAdminClient().rpc('crm_lead_counts', {
    p_user_id: options.userId,
    p_scope: options.scope || 'any',
    p_from: options.from || null,
    p_to: options.to || null,
  });
  if (error) throw error;
  return {
    counts: leadCountsFromAggregate(data),
    cancelReasons: cancelReasonsFromAggregate(data),
    created: createdPeriodsFromAggregate(data),
    inStatuses: (statuses) => leadsInStatuses(data, statuses),
  };
}

/** Ячейки «сотрудник × статус» по всем лидам (только при leads.view_all) */
export async function fetchLeadMatrixCells(): Promise<LeadMatrixCell[]> {
  const { data, error } = await createAdminClient().rpc('crm_lead_matrix');
  if (error) throw error;
  return matrixCellsFromAggregate(data);
}

/**
 * Продавцы. userId = null — все. scope: 'registry' — как реестр без sellers.view_all
 * (свои и свободные одобренные), 'own' — только свои.
 */
export async function fetchSellerCounts(userId: string | null, scope: 'registry' | 'own' = 'registry'): Promise<SellerCounts> {
  const { data, error } = await createAdminClient().rpc('crm_seller_counts', { p_user_id: userId, p_scope: scope });
  if (error) throw error;
  return sellerCountsFromAggregate(data);
}

/** Подключения сотрудника: основной участник или участник; userId = null — все */
export async function fetchConnectionCounts(userId: string | null): Promise<ConnectionCounts> {
  const { data, error } = await createAdminClient().rpc('crm_connection_counts', { p_user_id: userId });
  if (error) throw error;
  return connectionCountsFromAggregate(data);
}

/** Итоги операций по ЗП за расчетный месяц «ГГГГ-ММ»; userId = null — все сотрудники */
export async function fetchSalaryMonthTotals(month: string, userId: string | null): Promise<SalaryMonthTotals> {
  const { data, error } = await createAdminClient().rpc('crm_salary_month_totals', { p_month: month, p_user_id: userId });
  if (error) throw error;
  return salaryTotalsFromAggregate(data);
}

/** Расчетные месяцы операций по ЗП (с текущим), от новых к старым */
export async function fetchSalaryMonths(userId: string | null, currentMonth: string): Promise<string[]> {
  const { data, error } = await createAdminClient().rpc('crm_salary_months', { p_user_id: userId });
  if (error) throw error;
  return monthsFromAggregate(data, currentMonth);
}

export interface PlanFactInput {
  plan_id: string;
  /** null — общий план компании */
  user_id: string | null;
  period_start: string;
  period_end: string;
}

/**
 * Факт по планам (решение 6.2-а): подтвержденные подключения по дате подтверждения (Бишкек);
 * персональный план — подключение целиком каждому участнику, общий — без повторов.
 */
export async function fetchPlanFacts(plans: readonly PlanFactInput[]): Promise<Map<string, number>> {
  if (plans.length === 0) return new Map();
  const payload = plans.map((p) => ({
    plan_id: p.plan_id,
    user_id: p.user_id,
    period_start: p.period_start,
    period_end: p.period_end,
  }));
  const { data, error } = await createAdminClient().rpc('crm_plan_facts', { p_plans: payload });
  if (error) throw error;
  return planFactsFromAggregate(data);
}

/**
 * Счетчики реестра продавцов (070): вкладки и подписка в группе организаций (others — не прошедшие модерацию),
 * «Организации», варианты фильтров тарифов, признак устаревших итогов Sotka.
 * scopeUserId = null — все продавцы (sellers.view_all), иначе свои и свободные одобренные; meId — для вкладки «Мои»
 */
export async function fetchSellerRegistryFacets(scopeUserId: string | null, meId: string, others: boolean): Promise<SellerRegistryFacets> {
  const { data, error } = await createAdminClient().rpc('crm_seller_registry_facets', {
    p_scope_user: scopeUserId,
    p_me: meId,
    p_others: others,
  });
  if (error) throw error;
  const facets = sellerRegistryFacetsFromAggregate(data);
  if (!facets) throw new Error('Счетчики реестра продавцов: неожиданный ответ базы');
  return facets;
}

/**
 * Динамика смен статуса лидов (071): ячейки «день × сотрудник × новый статус» за период.
 * from / to — отметки времени (periodTimestampBounds); actorId = null — все сотрудники (analytics.view_all проверено вызывающим).
 */
export async function fetchLeadStatusDynamics(options: {
  from: string | null;
  to: string | null;
  actorId: string | null;
}): Promise<StatusDynamics> {
  const { data, error } = await createAdminClient().rpc('crm_lead_status_dynamics', {
    p_from: options.from,
    p_to: options.to,
    p_actor: options.actorId,
  });
  if (error) throw error;
  const parsed = parseStatusDynamics(data);
  if (!parsed) throw new Error('Динамика статусов: неожиданный ответ базы');
  return parsed;
}

/**
 * Лиды, статусы которых сотрудник менял за период, с его переходами (071), страницами.
 * status — только переведенные им в этот статус; leadScope — только лиды, где этот сотрудник
 * ответственный или автор (без leads.view_all), null — все лиды.
 */
export async function fetchLeadStatusLeads(options: {
  actorId: string;
  from: string | null;
  to: string | null;
  status: string | null;
  leadScope: string | null;
  limit: number;
  offset: number;
}): Promise<{ total: number; items: StatusLeadItem[] }> {
  const { data, error } = await createAdminClient().rpc('crm_lead_status_leads', {
    p_actor: options.actorId,
    p_from: options.from,
    p_to: options.to,
    p_status: options.status,
    p_lead_scope: options.leadScope,
    p_limit: options.limit,
    p_offset: options.offset,
  });
  if (error) throw error;
  const parsed = parseStatusLeads(data);
  if (!parsed) throw new Error('Лиды сотрудника: неожиданный ответ базы');
  return parsed;
}
