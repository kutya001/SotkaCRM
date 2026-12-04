import { request, buildQuery } from '../http';
import type { PlanEmployee, PlanItem } from '../types';

/** Планы по подключениям */
export const goalsApi = {
  getAll: (params?: { period_kind?: string; user_id?: string }) =>
    request<{ items: PlanItem[]; total: number; employees: PlanEmployee[]; today: string }>(
      `/api/v1/goals${buildQuery(params)}`,
      { method: 'GET', bypassCache: true }
    ),
  create: (data: {
    scope: 'personal' | 'team';
    user_id?: string | null;
    period_kind: string;
    period_date: string;
    target_count: number;
    note?: string | null;
  }) => request<PlanItem & { replaced: boolean }>('/api/v1/goals', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: { target_count?: number; note?: string | null }) =>
    request<PlanItem>(`/api/v1/goals/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => request<{ success: boolean }>(`/api/v1/goals/${id}`, { method: 'DELETE' }),
  /** Массовые действия: delete, set_target (target_count) */
  batch: (data: { action: 'delete' | 'set_target'; ids: string[]; target_count?: number }) =>
    request<{ success: boolean; affected: number }>('/api/v1/goals/batch', { method: 'POST', body: JSON.stringify(data) }),
};
