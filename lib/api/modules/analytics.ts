import { request, buildQuery } from '../http';
import type { AnalyticsEmployeesDto, StatusDynamicsDto, StatusDynamicsLeadsDto } from '../types';

/** Аналитика за период */
export const analyticsApi = {
  getSummary: (startDate?: string, endDate?: string, options?: { bypassCache?: boolean }) =>
    request<any>(`/api/v1/analytics/summary${buildQuery({ startDate, endDate })}`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** Разрез по сотрудникам за период (даты «ГГГГ-ММ-ДД», включительно) */
  getEmployees: (startDate?: string, endDate?: string, options?: { bypassCache?: boolean }) =>
    request<AnalyticsEmployeesDto>(`/api/v1/analytics/employees${buildQuery({ startDate, endDate })}`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** Динамика смен статуса лидов: день × сотрудник × новый статус (без analytics.view_all — только свои) */
  getStatusDynamics: (startDate?: string, endDate?: string, options?: { bypassCache?: boolean }) =>
    request<StatusDynamicsDto>(`/api/v1/analytics/status-dynamics${buildQuery({ startDate, endDate })}`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** Лиды, статусы которых сотрудник менял за период (status — переведенные в этот статус), страницами */
  getStatusDynamicsLeads: (params: {
    employee: string;
    startDate?: string;
    endDate?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) =>
    request<StatusDynamicsLeadsDto>(`/api/v1/analytics/status-dynamics/leads${buildQuery(params)}`, { method: 'GET' }),
  /** Выгрузка лидов, созданных за период, в CSV */
  exportData: async (startDate?: string, endDate?: string) => {
    const blob = await request<Blob>(`/api/v1/analytics/export${buildQuery({ startDate, endDate })}`, {
      method: 'POST',
    });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = startDate || endDate ? `sotkacrm_leads_${startDate || 'начало'}_${endDate || 'сегодня'}.csv` : 'sotkacrm_leads_все.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  },
};
