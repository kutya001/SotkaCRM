import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { assignConnectionStaff, connectionOwnScopeFilter, deleteConnection, setConnectionConfirmation } from '@/lib/services/connections';
import { notifyMaintenanceAccruals } from '@/lib/services/connection-notifications';
import { currentMonthISO } from '@/lib/utils/format';
import { accrualSkipNotes, parseAccrualSkips } from '@/lib/payroll/accrual-skips';

/** Право на конкретное массовое действие (в дополнение к «connections.bulk») */
const BATCH_ACTION_PERMISSION: Record<string, string> = {
  confirm_selected: 'connections.confirm',
  assign_staff: 'connections.edit',
  delete_selected: 'connections.delete',
  update_maintenance_months: 'connections.edit',
  accrue_selected: 'connections.accrue',
};

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('connections.bulk');
    const { profile } = ctx;
    const body = await req.json();

    const { action, payload } = body;
    let connection_ids = body.connection_ids;

    if (!action) {
      return apiError('Укажите действие (action)', 'MISSING_ACTION', 400);
    }

    if (!Array.isArray(connection_ids) || connection_ids.length === 0) {
      return apiError('Список connection_ids не может быть пустым', 'EMPTY_CONNECTION_IDS', 400);
    }

    const actionPermission = BATCH_ACTION_PERMISSION[action];
    if (!actionPermission) {
      return apiError(`Неизвестное действие: ${action}`, 'INVALID_ACTION', 400);
    }
    await requirePermission(actionPermission);

    // Таблицы начислений пишутся сервисным клиентом после проверки прав (RLS разрешает запись только администратору)
    const supabase = createAdminClient();

    // Область видимости: без «connections.view_all» массовое действие затрагивает только свои подключения
    if (!ctx.canViewAll('connections')) {
      const { data: ownRows, error: ownErr } = await supabase
        .from('connections')
        .select('connection_id')
        .in('connection_id', connection_ids)
        .or(await connectionOwnScopeFilter(profile.user_id));
      if (ownErr) throw ownErr;
      connection_ids = (ownRows || []).map((r) => r.connection_id);
      if (connection_ids.length === 0) {
        return apiError('Выбранные подключения вне вашей области видимости', 'FORBIDDEN', 403);
      }
    }

    // 0. Действие: Массовое подтверждение подключений (только pending; остальные пропускаются)
    if (action === 'confirm_selected') {
      let confirmed = 0;
      const skipped: string[] = [];
      for (const connectionId of connection_ids as string[]) {
        const res = await setConnectionConfirmation({ connectionId, action: 'confirm', actor: profile });
        if (res.success) confirmed++;
        else skipped.push(`${connectionId}: ${res.error}`);
      }
      return apiSuccess({
        success: true,
        action,
        confirmed_count: confirmed,
        skipped_count: skipped.length,
        skipped: skipped.length > 0 ? skipped : undefined,
        message: `Подтверждено подключений: ${confirmed}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
      });
    }

    // 0.1. Действие: сотрудники подключения (042/043) — участники (с подтверждением) и сопровождение по месяцам
    if (action === 'assign_staff') {
      const participants = Array.isArray(payload?.participants)
        ? (payload.participants as unknown[]).filter((v): v is string => typeof v === 'string' && v.length > 0)
        : typeof payload?.manager_id === 'string' && payload.manager_id
        ? [payload.manager_id as string]
        : undefined;
      const maintenance = Array.isArray(payload?.maintenance)
        ? (payload.maintenance as { month_index: number; user_ids?: string[]; user_id?: string | null }[])
            .filter((m) => m && Number.isInteger(Number(m.month_index)))
            .map((m) => ({
              month_index: Number(m.month_index),
              user_ids: Array.isArray(m.user_ids) ? m.user_ids.filter((v) => typeof v === 'string') : m.user_id ? [m.user_id] : [],
            }))
        : [];
      if (!participants && maintenance.length === 0) {
        return apiError('Укажите участников подключения или сопровождение по месяцам', 'MISSING_PARAM', 400);
      }
      if (participants && !ctx.can('connections.confirm')) {
        return apiError('Назначение участников подтверждает подключение: требуется право подтверждать подключения', 'FORBIDDEN', 403);
      }
      let updated = 0;
      let confirmed = 0;
      const skipped: string[] = [];
      for (const connectionId of connection_ids as string[]) {
        const res = await assignConnectionStaff({ connectionId, participants, maintenance, actor: profile, mode: 'admin' });
        if (!res.success) {
          skipped.push(`${connectionId}: ${res.error}`);
          continue;
        }
        updated++;
        if (res.confirmed) confirmed++;
        skipped.push(...res.skipped.map((r) => `${connectionId}: ${r}`));
      }
      return apiSuccess({
        success: true,
        action,
        updated_count: updated,
        confirmed_count: confirmed,
        skipped_count: skipped.length,
        skipped: skipped.length > 0 ? skipped : undefined,
        message: `Сотрудники назначены: ${updated}${confirmed > 0 ? `, подтверждено подключений: ${confirmed}` : ''}${
          skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''
        }`,
      });
    }

    // 0.2. Действие: массовое удаление подключений (консультант у продавца снимается, начисления удаляются)
    if (action === 'delete_selected') {
      let deleted = 0;
      const skipped: string[] = [];
      for (const connectionId of connection_ids as string[]) {
        const res = await deleteConnection(connectionId);
        if (res.success) deleted++;
        else skipped.push(`${connectionId}: ${res.error}`);
      }
      return apiSuccess({
        success: true,
        action,
        deleted_count: deleted,
        skipped_count: skipped.length,
        skipped: skipped.length > 0 ? skipped : undefined,
        message: `Удалено подключений: ${deleted}${skipped.length > 0 ? `, пропущено: ${skipped.length}` : ''}`,
      });
    }

    // 1. Действие: Массовое изменение срока сопровождения
    if (action === 'update_maintenance_months') {
      const rawMonths = payload?.months_total ?? payload?.maintenance_months_total ?? payload?.monthsTotal ?? 2;
      const monthsTotal = Math.max(1, Math.min(24, parseInt(String(rawMonths), 10) || 2));

      const { data: updatedConns, error: updateErr } = await supabase
        .from('connections')
        .update({
          maintenance_months_total: monthsTotal,
          maintenance_months_limit: monthsTotal,
        })
        .in('connection_id', connection_ids)
        .select('connection_id');

      if (updateErr) {
        throw updateErr;
      }

      return apiSuccess({
        success: true,
        action: 'update_maintenance_months',
        updated_count: updatedConns?.length || connection_ids.length,
        months_total: monthsTotal,
        message: `Срок сопровождения (${monthsTotal} мес.) успешно установлен для ${updatedConns?.length || connection_ids.length} подключений`,
      });
    }

    // 2. Действие: Выборочное начисление бонусов по списку подключений
    if (action === 'accrue_selected') {
      const mode = (payload?.mode || 'maintenance').toLowerCase();
      const settlementMonth = payload?.month || payload?.settlement_month || currentMonthISO();
      const startedAtIso = new Date().toISOString();

      // Начисление ведет только SQL-функция (одна транзакция, доли участников, порядок месяцев, уникальные
      // начисления — 061). RPC доступна только service_role (миграция 029), права проверены выше
      const { data: rpcRes, error: rpcErr } = await (supabase.rpc as any)('accrue_selected_connections', {
        p_connection_ids: connection_ids,
        p_mode: mode,
        p_settlement_month: settlementMonth,
      });
      if (rpcErr) return handleApiError(rpcErr);
      if (!rpcRes || !(rpcRes as any).success) {
        return apiError((rpcRes as any)?.message || 'Начисление не выполнено', 'ACCRUAL_FAILED', 500);
      }

      // Сопровождение: одно сообщение на сотрудника со списком «продавец — сумма» (044)
      await notifyMaintenanceAccruals({ sinceIso: startedAtIso, connectionIds: connection_ids }).catch((err) =>
        console.warn('[batch] Сводка Telegram не отправлена:', err)
      );
      scheduleTelegramDispatch();
      const created = rpcRes as any;
      const notes = accrualSkipNotes(parseAccrualSkips(created));
      return apiSuccess({
        success: true,
        action: 'accrue_selected',
        settlement_month: settlementMonth,
        mode,
        ...created,
        notes,
        message: `Выборочное начисление выполнено: подключений: ${Number(created.connection_bonuses_created || 0)}, сопровождений: ${Number(
          created.maintenance_bonuses_created || 0
        )}`,
      });
    }

    return apiError(`Неизвестное действие: ${action}`, 'INVALID_ACTION', 400);
  } catch (err) {
    return handleApiError(err);
  }
}
