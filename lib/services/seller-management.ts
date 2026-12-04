/** Продавцы: назначение консультанта, синхронизация с Sotka и окончательное удаление (маршруты /api/v1/sellers) */
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/auth/check-role';
import { authenticateSotkaAdmin, logoutSotkaSession } from '@/lib/services/sotka-api';
import { syncSotkaSellers } from '@/lib/services/sotka-sync';
import { assignSellerToManager, deleteSellerConnections } from '@/lib/services/connections';
import { findSellerByKey } from '@/lib/services/sellers';
import { SotkaAuthError } from '@/lib/sotka';

/** Бюджет времени синхронизации продавцов (serverless-функция Vercel, maxDuration маршрута — 60 с) */
const SYNC_TIME_BUDGET_MS = 20_000;

/**
 * Назначение/изменение консультанта продавца с автоматической фиксацией связи в connections
 * и расчетом вознаграждения для зарплат и выплат (право «sellers.assign»)
 * Поддерживает сброс обратно на null («Без консультанта»)
 */
export async function assignSellerManager(
  sellerPhone: string,
  managerId: string | null
): Promise<{ success: boolean; error?: string }> {
  try {
    const ctx = await requirePermission('sellers.assign');
    const { profile } = ctx;

    if (!sellerPhone) {
      return { success: false, error: 'Не указан номер телефона продавца' };
    }

    // Подключение сразу подтверждено, если у назначающего есть право подтверждать (миграция 037);
    // иначе ожидает подтверждения
    const confirmation = ctx.can('connections.confirm') ? 'confirmed' : 'pending';
    const res = await assignSellerToManager({
      sellerPhone,
      managerId,
      actor: profile,
      confirmation,
    });
    if (!res.success) {
      return { success: false, error: res.error };
    }

    // Без права подтверждать: запрос администраторам с составом и одноразовой ссылкой (044)
    if (confirmation === 'pending' && res.connectionId) {
      const h = await headers();
      const host = h.get('x-forwarded-host') || h.get('host');
      const proto = h.get('x-forwarded-proto') || 'https';
      const { notifyConnectionPendingToAdmins } = await import('@/lib/services/connection-notifications');
      await notifyConnectionPendingToAdmins({ connectionId: res.connectionId, appOrigin: host ? `${proto}://${host}` : null }).catch(
        (err) => console.warn('[assignSellerManager] Уведомление администраторам не отправлено:', err)
      );
    }

    revalidatePath('/sellers');
    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/analytics');
    revalidatePath('/');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка назначения консультанта' };
  }
}

/**
 * Синхронизация реестра продавцов из Sotka HQ (кнопка «Синхронизировать»): общий сервис syncSotkaSellers
 * (lib/services/sotka-sync.ts) — тот же путь, что и ночной Vercel Cron. Без limit — с позиции курсора до конца
 * реестра или до бюджета времени (следующий запуск продолжит с того же места); с limit — одна порция с offset.
 */
export async function syncSellersFromSotka(
  offset = 0,
  limit?: number
): Promise<{
  success: boolean;
  syncedCount: number;
  total: number;
  /** Реестр пройден до конца */
  done: boolean;
  /** С какой позиции продолжит следующий запуск */
  nextOffset: number;
  error?: string;
  errorCode?: string;
}> {
  let token = '';
  try {
    await requirePermission('sellers.sync');
    token = await authenticateSotkaAdmin();
    const res = await syncSotkaSellers({
      token,
      offset: limit !== undefined ? offset : undefined,
      limit,
      startedAt: Date.now(),
      timeBudgetMs: SYNC_TIME_BUDGET_MS,
    });

    revalidatePath('/sellers');
    revalidatePath('/leads');
    revalidatePath('/analytics');
    revalidatePath('/');

    return { success: true, syncedCount: res.syncedCount, total: res.total, done: res.done, nextOffset: res.nextOffset };
  } catch (err: any) {
    console.error('[syncSellersFromSotka] Сбой синхронизации продавцов:', err);
    return {
      success: false,
      syncedCount: 0,
      total: 0,
      done: false,
      nextOffset: 0,
      error: err.message || 'Ошибка синхронизации продавцов с Sotka API',
      errorCode: err instanceof SotkaAuthError ? err.code : undefined,
    };
  } finally {
    if (token) await logoutSotkaSession(token);
  }
}

/**
 * Безвозвратное удаление продавца (право «sellers.delete») с каскадной очисткой связок
 */
export async function deleteSellerPermanently(
  sellerPhoneOrId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePermission('sellers.delete');
    const supabase = createAdminClient();

    // 1. Находим продавца (в sellers нет колонки seller_id: ищем по organization_id или телефону)
    const seller = await findSellerByKey(supabase, sellerPhoneOrId, ['seller_phone'] as const);
    if (!seller) {
      return { success: false, error: 'Продавец не найден' };
    }
    const targetPhone = seller.seller_phone;

    // 2. Подключения удаляются вместе с начислениями в обоих регистрах; при выплатах — отказ без изменений
    const connRes = await deleteSellerConnections(targetPhone);
    if (!connRes.success) return { success: false, error: connRes.error };

    // 3. Отвязываем лиды
    await supabase
      .from('leads')
      .update({ seller_phone: null, linked_at: null, status: 'Назначен' } as any)
      .eq('seller_phone', targetPhone);

    // 4. Удаляем самого продавца
    const { error: delErr } = await supabase
      .from('sellers')
      .delete()
      .eq('seller_phone', targetPhone);

    if (delErr) throw delErr;

    revalidatePath('/sellers');
    revalidatePath('/leads');
    revalidatePath('/connections');
    revalidatePath('/analytics');
    revalidatePath('/');

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка полного удаления продавца' };
  }
}
