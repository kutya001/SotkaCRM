import { request, buildQuery, invalidateNamespaces } from '../http';

/** Подключения и начисления по ним */
export const connectionsApi = {
  getAll: (params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    accrualMonth?: string;
    clientStatus?: string;
    /** pending | confirmed | rejected | all */
    confirmation?: string;
    managerId?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    bypassCache?: boolean;
  }) =>
    request<any>(`/api/v1/connections${buildQuery(params)}`, {
      method: 'GET',
      bypassCache: params?.bypassCache,
    }),
  /** Подтверждение / отклонение подключения администратором (причина обязательна при reject) */
  setConfirmation: async (id: string, action: 'confirm' | 'reject', reason?: string) => {
    const res = await request<{
      success: boolean;
      connection_id: string;
      confirmation_status: 'confirmed' | 'rejected';
      seller_phone: string;
      message?: string;
    }>(`/api/v1/connections/${encodeURIComponent(id)}/confirmation`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reason }),
    });
    invalidateNamespaces('connections', 'sellers', 'leads', 'payouts', 'profile', 'dashboard', 'analytics');
    return res;
  },
  update: async (id: string, data: any) => {
    const res = await request<any>(`/api/v1/connections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('connections', 'sellers', 'leads', 'payouts', 'dashboard', 'analytics');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean; deleted_id: string }>(
      `/api/v1/connections/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
    invalidateNamespaces('connections', 'sellers', 'leads', 'payouts', 'dashboard', 'analytics');
    return res;
  },
  getById: (id: string, options?: { bypassCache?: boolean }) =>
    request<any>(`/api/v1/connections/${encodeURIComponent(id)}`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  getAccruals: (id: string, options?: { bypassCache?: boolean }) =>
    request<{ connection: any; accruals: any[] }>(`/api/v1/connections/${encodeURIComponent(id)}/accruals`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  accrueAll: async (month?: string, accrualType: 'all' | 'connection' | 'maintenance' = 'all') => {
    const res = await request<{
      success: boolean;
      settlement_month: string;
      accrual_type: string;
      connection_bonuses_created: number;
      maintenance_bonuses_created: number;
      maintenance_skipped_same_month?: number;
      total_created: number;
      message: string;
      notice?: string;
      /** Что не начислено и почему (066) */
      notes?: string[];
    }>('/api/v1/connections/accrue-all', {
      method: 'POST',
      body: JSON.stringify({ month, settlement_month: month, accrual_type: accrualType }),
    });
    invalidateNamespaces('connections', 'payouts', 'profile', 'dashboard', 'analytics');
    return res;
  },
  /** Предпросмотр начисления (065): база считает и откатывает — суммы как при запуске, ничего не меняется */
  previewAccrual: (data: {
    mode: 'all' | 'connection' | 'maintenance' | 'connection_only' | 'maintenance_only';
    settlement_month: string;
    connection_ids?: string[];
  }) =>
    request<{
      settlement_month: string;
      mode: string;
      rows: import('@/lib/payroll/accrual-preview').PreviewAccrualRow[];
      total: number;
      skips: import('@/lib/payroll/accrual-skips').AccrualSkips;
      notes: string[];
    }>('/api/v1/connections/accrual-preview', { method: 'POST', body: JSON.stringify(data) }),
  /** Предпросмотр подтверждения (065): доли участников, месяц бонуса и начало сопровождения */
  previewConfirmation: (connectionIds: string[]) =>
    request<{ connections: import('@/lib/payroll/accrual-preview').ConnectionConfirmationPreview[] }>(
      '/api/v1/connections/confirmation-preview',
      { method: 'POST', body: JSON.stringify({ connection_ids: connectionIds }) }
    ),
  /** Сотрудники подключения (042/043): участники (первый — основной) и сопровождающие по месяцам */
  assignStaff: async (
    id: string,
    data: { participants?: string[]; maintenance?: { month_index: number; user_ids: string[] }[] }
  ) => {
    const res = await request<{
      success: boolean;
      connectionId: string;
      participantsChanged: boolean;
      managerChanged: boolean;
      confirmed: boolean;
      maintenanceUpdated: number;
      skipped: string[];
    }>(`/api/v1/connections/${encodeURIComponent(id)}/staff`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('connections', 'sellers', 'leads', 'payouts', 'profile', 'dashboard', 'analytics');
    return res;
  },
  batch: async (data: {
    action: 'update_maintenance_months' | 'accrue_selected' | 'confirm_selected' | 'assign_staff' | 'delete_selected';
    connection_ids: string[];
    payload?: {
      months_total?: number;
      maintenance_months_total?: number;
      mode?: string;
      month?: string;
      settlement_month?: string;
      participants?: string[];
      maintenance?: { month_index: number; user_ids: string[] }[];
    };
  }) => {
    const res = await request<any>('/api/v1/connections/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('connections', 'payouts', 'profile', 'dashboard', 'analytics');
    return res;
  },
};
