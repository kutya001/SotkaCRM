/**
 * Инструменты администратора по ЗП (миграция 065): ведомость за месяц, массовая выплата по ней,
 * предпросмотр начислений и долей при подтверждении подключений.
 * Вызывать только после проверки прав в маршруте: функции базы доступны лишь сервисному ключу.
 */

import { createAdminClient } from '@/lib/supabase/admin';
import { parsePayrollRegister, type BulkPayoutItem, type PayrollRegisterRow } from '@/lib/payroll/register';
import {
  parseAccrualPreviewRows,
  parseConfirmationPreview,
  type ConnectionConfirmationPreview,
  type PreviewAccrualRow,
} from '@/lib/payroll/accrual-preview';
import { parseAccrualSkips, type AccrualSkips } from '@/lib/payroll/accrual-skips';

/** Ведомость за расчетный месяц: все активные сотрудники и заблокированные с операциями */
export async function fetchPayrollRegister(month: string): Promise<PayrollRegisterRow[]> {
  const { data, error } = await createAdminClient().rpc('crm_payroll_register', { p_month: month });
  if (error) throw error;
  return parsePayrollRegister(data);
}

export interface BulkPayoutInput {
  month: string;
  items: BulkPayoutItem[];
  payment_method: string;
  actual_date?: string | null;
  comment?: string | null;
}

export interface BulkPayoutResult {
  count: number;
  total: number;
  payout_ids: string[];
}

/**
 * Выплата по ведомости одной транзакцией. Остаток каждого сотрудника база сверяет с expected_balance:
 * изменился — отказ целиком (HINT PAYROLL_REGISTER_STALE → 409 в handleApiError).
 */
export async function runBulkPayout(input: BulkPayoutInput, createdBy: string): Promise<BulkPayoutResult> {
  const { data, error } = await createAdminClient().rpc('crm_bulk_payout', {
    p_items: input.items as unknown as never,
    p_month: input.month,
    p_date: input.actual_date || null,
    p_payment_method: input.payment_method,
    p_comment: input.comment?.trim() || null,
    p_created_by: createdBy,
  });
  if (error) throw error;
  const res = (data || {}) as { count?: number; total?: number | string; payout_ids?: string[] };
  return {
    count: Number(res.count) || 0,
    total: Number(res.total) || 0,
    payout_ids: Array.isArray(res.payout_ids) ? res.payout_ids : [],
  };
}

export interface AccrualPreviewResult {
  rows: PreviewAccrualRow[];
  skips: AccrualSkips;
}

/**
 * Что начислит кнопка «Начисления» (без connectionIds) или «Начислить выбранным»: база выполняет
 * начисление и откатывает его. Ошибка начисления — исключение с текстом базы.
 */
export async function previewAccruals(params: {
  mode: string;
  month: string;
  connectionIds?: string[] | null;
}): Promise<AccrualPreviewResult> {
  const { data, error } = await createAdminClient().rpc('crm_preview_accruals', {
    p_mode: params.mode,
    p_month: params.month,
    p_connection_ids: params.connectionIds && params.connectionIds.length > 0 ? params.connectionIds : null,
  });
  if (error) throw error;
  const res = (data || {}) as { success?: boolean; error?: string | null; rows?: unknown; engine?: Record<string, unknown> | null };
  if (res.success === false) {
    throw new Error(res.error || 'Не удалось рассчитать начисление');
  }
  return {
    rows: parseAccrualPreviewRows(res.rows),
    skips: parseAccrualSkips(res.engine),
  };
}

/** Доли участников, месяц бонуса и начало сопровождения, если подтвердить эти подключения сейчас */
export async function previewConfirmation(
  connectionIds: string[],
  actorId: string
): Promise<ConnectionConfirmationPreview[]> {
  const { data, error } = await createAdminClient().rpc('crm_preview_confirmation', {
    p_connection_ids: connectionIds,
    p_actor: actorId,
  });
  if (error) throw error;
  const res = (data || {}) as { success?: boolean; error?: string | null };
  if (res.success === false) {
    throw new Error(res.error || 'Не удалось рассчитать доли');
  }
  return parseConfirmationPreview(data);
}
