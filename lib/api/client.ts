/**
 * SotkaCRM API SDK Client
 * Единый типизированный клиент для обращения к REST API v1 с поддержкой
 * In-Memory SWR-кэширования (0ms latency на cache hit) и автоматической инвалидации.
 *
 * Точка входа: `api.<раздел>.<метод>`. Ядро запросов и кэш — `lib/api/http.ts`, типы — `lib/api/types.ts`,
 * методы разделов — `lib/api/modules/<раздел>.ts`. Добавляя мутацию, сбрасывайте все затронутые
 * пространства через `invalidateNamespaces(...)`.
 */
import { cacheApi } from './modules/cache';
import { settingsApi } from './modules/settings';
import { rolesApi } from './modules/roles';
import { dashboardApi } from './modules/dashboard';
import { leadsApi } from './modules/leads';
import { sellersApi } from './modules/sellers';
import { connectionsApi } from './modules/connections';
import { payoutsApi } from './modules/payouts';
import { employeesApi } from './modules/employees';
import { ratesApi } from './modules/rates';
import { plansApi } from './modules/plans';
import { analyticsApi } from './modules/analytics';
import { onboardingApi } from './modules/onboarding';
import { telegramApi } from './modules/telegram';
import { tasksApi } from './modules/tasks';
import { goalsApi } from './modules/goals';

export { DATA_CHANGED_EVENT, invalidateCache } from './http';
export type { ApiResponse, RequestOptions } from './http';
export type * from './types';

export const api = {
  cache: cacheApi,
  settings: settingsApi,
  roles: rolesApi,
  dashboard: dashboardApi,
  leads: leadsApi,
  sellers: sellersApi,
  connections: connectionsApi,
  payouts: payoutsApi,
  employees: employeesApi,
  rates: ratesApi,
  plans: plansApi,
  analytics: analyticsApi,
  onboarding: onboardingApi,
  telegram: telegramApi,
  tasks: tasksApi,
  goals: goalsApi,
};
