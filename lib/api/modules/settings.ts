import { request, invalidateNamespaces } from '../http';
import type { OperatorPrefixLists } from '@/lib/utils/phone';
import type { OperatorPrefixesDto } from '@/lib/services/operator-prefixes';

/** Настройки: коды мобильных операторов (060) */
export const settingsApi = {
  operators: (options?: { bypassCache?: boolean }) =>
    request<OperatorPrefixesDto & { can_manage: boolean }>('/api/v1/settings/operators', {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  saveOperators: async (operators: OperatorPrefixLists) => {
    const res = await request<OperatorPrefixesDto & { can_manage: boolean }>('/api/v1/settings/operators', {
      method: 'PUT',
      body: JSON.stringify({ operators }),
    });
    invalidateNamespaces('settings');
    return res;
  },
};
