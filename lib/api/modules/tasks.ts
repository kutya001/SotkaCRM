import { request, buildQuery, invalidateNamespaces } from '../http';
import type { TaskItem, TaskInput } from '../types';

/** Задачи сотрудников */
export const tasksApi = {
  getAll: (params?: { status?: string; assigned_to?: string }) =>
    request<{ items: TaskItem[]; total: number }>(`/api/v1/tasks${buildQuery(params)}`, { method: 'GET', bypassCache: true }),
  create: (data: TaskInput) => {
    invalidateNamespaces('/api/v1/tasks');
    return request<TaskItem>('/api/v1/tasks', { method: 'POST', body: JSON.stringify(data) });
  },
  update: (id: string, data: Partial<TaskInput> & { status?: string; result_note?: string | null }) => {
    invalidateNamespaces('/api/v1/tasks');
    return request<TaskItem>(`/api/v1/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
  },
  delete: (id: string) => {
    invalidateNamespaces('/api/v1/tasks');
    return request<{ success: boolean }>(`/api/v1/tasks/${id}`, { method: 'DELETE' });
  },
  /** Массовые действия: change_status, change_assigned, delete (права проверяются по каждой задаче) */
  batch: (data: { action: 'change_status' | 'change_assigned' | 'delete'; ids: string[]; status?: string; assigned_to?: string | null }) => {
    invalidateNamespaces('/api/v1/tasks');
    return request<{ success: boolean; affected: number; skipped: { task_id: string; reason: string }[] }>('/api/v1/tasks/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
};
