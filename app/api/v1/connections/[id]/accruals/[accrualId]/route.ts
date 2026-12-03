import { NextRequest } from 'next/server';
import { requirePermission, type AuthContext } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { isConnectionInScope } from '@/lib/services/connections';
import { revalidatePath } from 'next/cache';
import type { Database } from '@/types/database.types';

/**
 * Проверка области видимости подключения, к которому относится проводка:
 * без «connections.view_all» — только свои подключения.
 */
async function checkConnectionScope(
  ctx: AuthContext,
  supabase: ReturnType<typeof createAdminClient>,
  connectionId: string
): Promise<'ok' | 'not_found' | 'forbidden'> {
  const { data: conn, error } = await supabase
    .from('connections')
    .select('connection_id, manager_id')
    .eq('connection_id', connectionId)
    .maybeSingle();
  if (error) throw error;
  if (!conn) return 'not_found';
  return isConnectionInScope(ctx, conn) ? 'ok' : 'forbidden';
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; accrualId: string }> }
) {
  try {
    const { id, accrualId } = await params;
    const ctx = await requirePermission('connections.accruals_edit');
    const supabase = createAdminClient();
    const body = await req.json();

    const scope = await checkConnectionScope(ctx, supabase, id);
    if (scope === 'not_found') {
      return apiError('Начисление не найдено или не удалось обновить', 'NOT_FOUND', 404);
    }
    if (scope === 'forbidden') {
      return apiError('Подключение вне вашей области видимости', 'FORBIDDEN', 403);
    }

    const updates: Database['public']['Tables']['connection_accruals']['Update'] = {};

    if (body.amount !== undefined) updates.amount = body.amount;
    if (body.settlement_month !== undefined) updates.settlement_month = body.settlement_month;
    if (body.is_paid !== undefined) updates.is_paid = body.is_paid;
    if (body.notes !== undefined) updates.notes = body.notes;

    if (body.is_paid !== undefined) {
      if (body.is_paid === true) {
        updates.paid_at = new Date().toISOString();
      } else {
        updates.paid_at = null;
        updates.payout_id = null;
      }
    }

    updates.updated_at = new Date().toISOString();

    const { data: updated, error } = await supabase
      .from('connection_accruals')
      .update(updates)
      .eq('id', accrualId)
      .eq('connection_id', id)
      .select('*')
      .maybeSingle();

    // Отказ защиты выплаченных начислений (061) показывается как есть, а не как «не найдено»
    if (error) return handleApiError(error);
    if (!updated) {
      return apiError('Начисление не найдено или не удалось обновить', 'NOT_FOUND', 404);
    }

    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/profile');

    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; accrualId: string }> }
) {
  try {
    const { id, accrualId } = await params;
    const ctx = await requirePermission('connections.accruals_edit');
    const supabase = createAdminClient();

    const scope = await checkConnectionScope(ctx, supabase, id);
    if (scope === 'not_found') {
      return apiError('Подключение не найдено', 'NOT_FOUND', 404);
    }
    if (scope === 'forbidden') {
      return apiError('Подключение вне вашей области видимости', 'FORBIDDEN', 403);
    }

    // Отмеченное выплаченным не удаляется; покрытое выплатами по журналу ЗП отклонит триггер БД (061)
    const { data: existing } = await supabase
      .from('connection_accruals')
      .select('is_paid, payout_id')
      .eq('id', accrualId)
      .eq('connection_id', id)
      .maybeSingle();

    if (existing?.is_paid || existing?.payout_id) {
      return apiError(
        'Начисление уже выплачено сотруднику — удалить его нельзя. Сначала отмените выплату в «Операциях по ЗП».',
        'PAID_ACCRUAL_LOCKED',
        409
      );
    }

    const { error } = await supabase
      .from('connection_accruals')
      .delete()
      .eq('id', accrualId)
      .eq('connection_id', id);

    if (error) throw error;

    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/profile');

    return apiSuccess({ success: true, deleted_id: accrualId });
  } catch (err) {
    return handleApiError(err);
  }
}
