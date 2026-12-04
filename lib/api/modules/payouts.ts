import { request, buildQuery, invalidateNamespaces } from '../http';

/** Журнал ЗП, ведомость и расчетный лист */
export const payoutsApi = {
  getAll: (params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    accrualMonth?: string;
    category?: string;
    userId?: string;
    tab?: 'all' | 'accruals' | 'deductions' | 'payouts';
    operationType?: string;
    operationSign?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    bypassCache?: boolean;
  }) =>
    request<any>(`/api/v1/payouts${buildQuery(params)}`, {
      method: 'GET',
      bypassCache: params?.bypassCache,
    }),
  create: async (data: any) => {
    const res = await request<any>('/api/v1/payouts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('payouts', 'connections', 'profile', 'dashboard', 'analytics');
    return res;
  },
  getPayrollSheet: (params: { employeeId?: string; month?: string; bypassCache?: boolean }) =>
    request<any>(`/api/v1/payouts/payroll-sheet${buildQuery(params)}`, {
      method: 'GET',
      bypassCache: params?.bypassCache,
    }),
  /** Ведомость за месяц по всем сотрудникам (065): остатки на начало и конец, начислено, удержано, выплачено */
  getRegister: (month: string) =>
    request<{
      month: string;
      rows: import('@/lib/payroll/register').PayrollRegisterRow[];
      totals: import('@/lib/payroll/register').RegisterTotals;
    }>(`/api/v1/payouts/register${buildQuery({ month })}`, { method: 'GET', bypassCache: true }),
  /** Выплата по ведомости одной транзакцией; остаток изменился — 409 PAYROLL_REGISTER_STALE, ничего не проведено */
  payRegister: async (data: {
    month: string;
    payment_method: string;
    actual_date?: string | null;
    comment?: string | null;
    items: import('@/lib/payroll/register').BulkPayoutItem[];
  }) => {
    const res = await request<{ success: boolean; count: number; total: number; payout_ids: string[] }>(
      '/api/v1/payouts/register',
      { method: 'POST', body: JSON.stringify(data) }
    );
    invalidateNamespaces('payouts', 'connections', 'profile', 'dashboard', 'analytics');
    return res;
  },
  update: async (id: string, data: any) => {
    const res = await request<any>(`/api/v1/payouts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('payouts', 'dashboard', 'analytics');
    return res;
  },
  batch: async (
    data:
      | {
          action: 'update';
          ids: string[];
          changes: {
            settlement_month?: string;
            actual_date?: string;
            payment_method?: string;
            operation_type?: string;
            note?: string | null;
          };
        }
      | { action: 'delete'; ids: string[] }
  ) => {
    const res = await request<{ success: boolean; updated?: number; deleted?: number; skipped?: number }>(
      '/api/v1/payouts/batch',
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    );
    invalidateNamespaces('payouts', 'connections', 'profile', 'dashboard', 'analytics');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean; deleted_id: string }>(
      `/api/v1/payouts/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
    invalidateNamespaces('payouts', 'connections', 'profile', 'dashboard', 'analytics');
    return res;
  },
};
