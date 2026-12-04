import { request, invalidateNamespaces } from '../http';

/** Персональные ставки сотрудников */
export const ratesApi = {
  create: async (data: any) => {
    const res = await request<any>('/api/v1/rates', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('rates');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean; deleted_id: string }>(
      `/api/v1/rates/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
    invalidateNamespaces('rates');
    return res;
  },
};
