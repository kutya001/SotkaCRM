import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { revalidatePath } from 'next/cache';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { notifyMaintenanceAccruals } from '@/lib/services/connection-notifications';
import { currentMonthISO } from '@/lib/utils/format';

export async function POST(req: NextRequest) {
  try {
    await requirePermission('connections.accrue');

    let targetMonth = currentMonthISO();
    // Бонус за подключение начисляется автоматически (триггер 035): процедура по умолчанию — сопровождение
    let accrualType: 'all' | 'connection' | 'maintenance' = 'maintenance';

    try {
      const text = await req.text();
      if (text && text.trim().length > 0) {
        const body = JSON.parse(text);
        if (body?.settlement_month && typeof body.settlement_month === 'string') {
          targetMonth = body.settlement_month.trim();
        } else if (body?.month && typeof body.month === 'string') {
          targetMonth = body.month.trim();
        } else if (body?.settlementMonth && typeof body.settlementMonth === 'string') {
          targetMonth = body.settlementMonth.trim();
        }

        if (body?.accrual_type && ['all', 'connection', 'maintenance'].includes(body.accrual_type)) {
          accrualType = body.accrual_type;
        } else if (body?.type && ['all', 'connection', 'maintenance'].includes(body.type)) {
          accrualType = body.type;
        }
      }
    } catch {
      // Игнорируем ошибку JSON-парсинга, используются значения по умолчанию
    }

    if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
      return apiError('Неверный формат месяца. Ожидается YYYY-MM', 'VALIDATION_ERROR', 400);
    }

    const startedAtIso = new Date().toISOString();
    // Начисление ведет только SQL-функция (одна транзакция, уникальные начисления, порядок месяцев, 061):
    // RPC доступна только service_role (миграция 029), право «connections.accrue» проверено выше
    const adminSupabase = createAdminClient();
    const { data: rpcData, error: rpcError } = await (adminSupabase.rpc as any)('accrue_connection_bonuses_v2', {
      p_mode: accrualType,
      p_settlement_month: targetMonth,
    });
    if (rpcError) return handleApiError(rpcError);
    if (!rpcData || !(rpcData as any).success) {
      return apiError((rpcData as any)?.message || 'Начисление не выполнено', 'ACCRUAL_FAILED', 500);
    }

    let resultData: any = { ...(rpcData as any), settlement_month: targetMonth, accrual_type: accrualType };

    const skippedMaintenance = Number(resultData?.maintenance_skipped_same_month || 0);
    if (skippedMaintenance > 0) {
      resultData = {
        ...resultData,
        notice: `Сопровождение не начислено по ${skippedMaintenance} подкл.: в месяце начисления за подключение сопровождение не начисляется, оно начнется со следующего месяца`,
      };
    }

    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/profile');
    // Сопровождение: одно сообщение на сотрудника со списком «продавец — сумма» (044)
    await notifyMaintenanceAccruals({ sinceIso: startedAtIso }).catch((err) => console.warn('[accrue-all] Сводка Telegram не отправлена:', err));
    scheduleTelegramDispatch();

    return apiSuccess(resultData);
  } catch (err) {
    return handleApiError(err);
  }
}
