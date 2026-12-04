import { request, buildQuery } from '../http';
import type { AnalyticsEmployeesDto } from '../types';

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
