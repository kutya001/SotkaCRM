import { request, invalidateNamespaces } from '../http';
import type { RoleItem, RoleInput } from '../types';

/** Роли и права доступа */
export const rolesApi = {
  getAll: (options?: { bypassCache?: boolean }) =>
    request<{ items: RoleItem[]; catalog: unknown }>('/api/v1/roles', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  create: async (data: RoleInput) => {
    const res = await request<RoleItem>('/api/v1/roles', { method: 'POST', body: JSON.stringify(data) });
    invalidateNamespaces('roles', 'employees', 'auth');
    return res;
  },
  update: async (id: string, data: Partial<RoleInput>) => {
    const res = await request<RoleItem>(`/api/v1/roles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('roles', 'employees', 'auth');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean; deleted_id: string }>(`/api/v1/roles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    invalidateNamespaces('roles', 'employees', 'auth');
    return res;
  },
};
