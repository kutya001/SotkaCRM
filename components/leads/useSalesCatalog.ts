'use client';

import * as React from 'react';
import { api, type SalesCatalogDto } from '@/lib/api/client';
import { DEFAULT_SALES_CATALOG } from '@/lib/sales/catalog';

const DEFAULT_DTO: SalesCatalogDto = { ...DEFAULT_SALES_CATALOG, can_manage: false };

/**
 * Шаблоны скриптов и тарифы с правками администратора (GET /api/v1/leads/scripts).
 * Пока идет загрузка или при ошибке — шаблоны по умолчанию, чтобы окно открывалось сразу.
 * includeHidden — со скрытыми шаблонами (сервер отдает их только при праве leads.scripts_manage).
 */
export function useSalesCatalog(enabled: boolean, includeHidden = false) {
  const [catalog, setCatalog] = React.useState<SalesCatalogDto>(DEFAULT_DTO);
  const [loading, setLoading] = React.useState(false);

  const load = React.useCallback(
    async (bypassCache = false) => {
      setLoading(true);
      try {
        setCatalog(await api.leads.getScriptCatalog({ includeHidden, bypassCache }));
      } catch (err) {
        console.error('Шаблоны скриптов не загрузились, показаны стандартные:', err);
      } finally {
        setLoading(false);
      }
    },
    [includeHidden]
  );

  React.useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);

  return { catalog, loading, reload: () => load(true) };
}
