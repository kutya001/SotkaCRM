import { request } from '../http';
import type { LeadStatusMatrix } from '@/lib/leads/matrix';
import type { TodayCountersDto } from '@/lib/dashboard/today';

/** Главная: показатели, матрица лидов, «Мои дела на сегодня» */
export const dashboardApi = {
  getKpi: (options?: { bypassCache?: boolean }) =>
    request<any>('/api/v1/dashboard/kpi', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** Лиды по сотрудникам и статусам (право leads.view_all) */
  getLeadMatrix: (options?: { bypassCache?: boolean }) =>
    request<LeadStatusMatrix>('/api/v1/dashboard/lead-matrix', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  getActivity: (options?: { bypassCache?: boolean }) =>
    request<any>('/api/v1/dashboard/activity', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** «Мои дела на сегодня» и счетчики меню (пункты — по правам роли) */
  getToday: (options?: { bypassCache?: boolean }) =>
    request<TodayCountersDto>('/api/v1/dashboard/today', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
};
