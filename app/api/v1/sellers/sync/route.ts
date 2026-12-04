import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { syncSellersFromSotka } from '@/lib/services/seller-management';

// Полная синхронизация реестра может занять больше стандартного лимита функции
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    await requirePermission('sellers.sync');

    // Без limit — с позиции курсора до конца реестра или бюджета времени (lib/services/sotka-sync.ts)
    let offset = 0;
    let limit: number | undefined;

    try {
      const body = await req.json();
      if (Number.isFinite(Number(body.offset))) offset = Math.max(0, Number(body.offset));
      if (body.limit !== undefined && Number.isFinite(Number(body.limit))) limit = Number(body.limit);
    } catch {
      // Body may be empty in case of simple POST button click
    }

    const startTime = Date.now();
    const result = await syncSellersFromSotka(offset, limit);
    const durationMs = Date.now() - startTime;

    if (!result.success) {
      // Отказ Sotka HQ в авторизации — ошибка внешнего сервиса (502), а не сбой CRM
      if (result.errorCode === 'SOTKA_AUTH_FAILED') {
        return apiError(result.error || 'Sotka отклонила учетные данные CRM', result.errorCode, 502);
      }
      return apiError(result.error || 'Ошибка синхронизации с Sotka API', 'SYNC_ERROR', 500);
    }

    return apiSuccess({
      synced_count: result.syncedCount,
      total_available: result.total,
      duration_ms: durationMs,
      // Реестр не уложился в бюджет времени: следующий запуск продолжит с next_offset (курсор, 067)
      done: result.done,
      next_offset: result.nextOffset,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
