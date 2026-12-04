import { request, buildQuery, invalidateNamespaces } from '../http';

/** Сотрудники */
export const employeesApi = {
  getAll: (params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    role?: string;
    isActive?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    bypassCache?: boolean;
  }) =>
    request<any>(`/api/v1/employees${buildQuery(params)}`, {
      method: 'GET',
      bypassCache: params?.bypassCache,
    }),
  create: async (data: any) => {
    const res = await request<any>('/api/v1/employees', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('employees', 'profile', 'analytics');
    return res;
  },
  update: async (id: string, data: any) => {
    const res = await request<any>(`/api/v1/employees/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('employees', 'profile', 'analytics');
    return res;
  },
  /** Массовые действия: set_active (is_active), set_role (role_id) */
  batch: async (data: { action: 'set_active' | 'set_role'; ids: string[]; is_active?: boolean; role_id?: string }) => {
    const res = await request<{ success: boolean; updated: number; skipped?: string[] }>('/api/v1/employees/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('employees', 'profile', 'analytics');
    return res;
  },
};
