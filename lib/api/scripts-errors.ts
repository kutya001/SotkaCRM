import { apiError, handleApiError } from '@/lib/api/handler';
import { SalesScriptsStorageError } from '@/lib/services/sales-scripts';

/** Ошибки шаблонов скриптов: до миграции 053 — 503, неизвестный шаблон — 404, остальное — как обычно */
export function scriptsErrorResponse(err: unknown) {
  if (err instanceof SalesScriptsStorageError) return apiError(err.message, err.code, 503);
  if ((err as { code?: string })?.code === 'NOT_FOUND') return apiError((err as Error).message, 'NOT_FOUND', 404);
  return handleApiError(err);
}
