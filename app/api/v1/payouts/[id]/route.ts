import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { updatePayout } from '@/lib/services/payouts';
import { PayoutUpdateSchema, PG_UUID_REGEX } from '@/lib/validations';

/**
 * Правка операции: сумма, расчетный месяц, дата, примечание — payouts.edit; статус — дополнительно payouts.status.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('payouts.edit');
    if (!PG_UUID_REGEX.test(id)) return apiError('Операция не найдена', 'NOT_FOUND', 404);

    const changes = PayoutUpdateSchema.parse(await req.json().catch(() => null));
    if (changes.status !== undefined && !ctx.can('payouts.status')) {
      return apiError('Недостаточно прав: менять статус операции', 'FORBIDDEN', 403);
    }

    const updated = await updatePayout(id, changes);
    if (!updated) return apiError('Операция не найдена', 'NOT_FOUND', 404);
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

/** Удаление операции: payouts.delete */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    await requirePermission('payouts.delete');
    const supabase = createAdminClient();

    // 1. Снятие признака выплаты со всех связанных начислений
    const { error: unfreezeErr } = await supabase
      .from('connection_accruals')
      .update({
        is_paid: false,
        payout_id: null,
        paid_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('payout_id', id);

    // Без снятия отметки начисления остались бы «выплаченными» по удаленной выплате
    if (unfreezeErr) {
      return apiError(`Не удалось разблокировать начисления: ${unfreezeErr.message}`, 'DB_ERROR', 500);
    }

    // 2. Удаление самой выплаты
    const { error: delErr } = await supabase
      .from('employee_payouts')
      .delete()
      .eq('payout_id', id);

    if (delErr) throw delErr;

    return apiSuccess({ success: true, deleted_id: id });
  } catch (err) {
    return handleApiError(err);
  }
}
