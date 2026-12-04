import { request, invalidateNamespaces } from '../http';

/** Тарифы продавцов и их цены */
export const plansApi = {
  getAll: (options?: { bypassCache?: boolean }) =>
    request<any>('/api/v1/plans', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  create: async (data: any) => {
    const res = await request<any>('/api/v1/plans', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('plans');
    return res;
  },
  update: async (id: string, data: any) => {
    const res = await request<any>(`/api/v1/plans/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('plans');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean; deleted_id: string }>(
      `/api/v1/plans/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
    invalidateNamespaces('plans');
    return res;
  },
  /** Массовые действия: delete, set_active (is_active) */
  batch: async (data: { action: 'delete' | 'set_active'; ids: string[]; is_active?: boolean }) => {
    const res = await request<{ success: boolean; affected: number }>('/api/v1/plans/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('plans');
    return res;
  },
};
