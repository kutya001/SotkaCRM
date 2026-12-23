import { request, buildQuery, invalidateNamespaces } from '../http';
import type { TaskItem, TaskInput } from '../types';

/** Задачи сотрудников */
export const tasksApi = {
  getAll: (params?: { status?: string; assigned_to?: string }) =>
    request<{ items: TaskItem[]; total: number }>(`/api/v1/tasks${buildQuery(params)}`, { method: 'GET', bypassCache: true }),
  create: async (data: TaskInput) => {
    const res = await request<TaskItem>('/api/v1/tasks', { method: 'POST', body: JSON.stringify(data) });
    invalidateNamespaces('tasks');
    return res;
  },
  update: async (id: string, data: Partial<TaskInput> & { status?: string; result_note?: string | null }) => {
    const res = await request<TaskItem>(`/api/v1/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
    invalidateNamespaces('tasks');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean }>(`/api/v1/tasks/${id}`, { method: 'DELETE' });
    invalidateNamespaces('tasks');
    return res;
  },
  /** Массовые действия: change_status, change_assigned, delete (права проверяются по каждой задаче) */
  batch: async (data: { action: 'change_status' | 'change_assigned' | 'delete'; ids: string[]; status?: string; assigned_to?: string | null }) => {
    const res = await request<{ success: boolean; affected: number; skipped: { task_id: string; reason: string }[] }>('/api/v1/tasks/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('tasks');
    return res;
  },
};
