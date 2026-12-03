import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { isConnectionInScope } from '@/lib/services/connections';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('connections.menu');
    const supabase = createAdminClient();

    // 1. Проверяем существование подключения
    const { data: conn, error: connErr } = await supabase
      .from('connections')
      .select('connection_id, manager_id, seller_phone, seller_name, store')
      .eq('connection_id', id)
      .maybeSingle();

    if (connErr) throw connErr;
    if (!conn) {
      return apiError('Подключение не найдено', 'NOT_FOUND', 404);
    }

    // Область видимости: без «connections.view_all» — только свои подключения
    if (!isConnectionInScope(ctx, conn)) {
      return apiError('Доступ разрешен только консультанту данного подключения', 'FORBIDDEN', 403);
    }

    // 2. Проводки по подключению — журнал ЗП (реестр подключений синхронизирует БД, 061).
    //    «Выплачено» — начисление отмечено выплаченным или покрыто выплатами сотрудника
    const [{ data: rows, error: pErr }, { data: paidIds, error: paidErr }] = await Promise.all([
      supabase
        .from('employee_payouts')
        .select(`
          payout_id,
          user_id,
          employee_id,
          connection_id,
          seller_phone,
          operation_type,
          operation_sign,
          settlement_month,
          accrual_month,
          actual_date,
          payout_date,
          amount,
          note,
          comment,
          description,
          status,
          payment_method,
          created_at,
          users:users!employee_payouts_user_id_fkey(user_id, full_name, role)
        `)
        .eq('connection_id', id)
        .order('actual_date', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false }),
      supabase.rpc('connection_paid_accrual_ids', { p_connection_id: id }),
    ]);
    if (pErr) throw pErr;
    if (paidErr) throw paidErr;

    const paid = new Set((paidIds || []) as string[]);
    const postings = (rows || []).map((p: any) => ({
      id: p.payout_id,
      connection_id: p.connection_id || id,
      seller_phone: p.seller_phone || conn.seller_phone,
      employee_id: p.employee_id || p.user_id,
      operation_type: p.operation_type || 'accrual_connection',
      operation_sign: p.operation_sign || '+',
      settlement_month: p.settlement_month || p.accrual_month || '',
      actual_date: p.actual_date || p.payout_date || p.created_at?.slice(0, 10),
      amount: Number(p.amount) || 0,
      note: p.note || p.comment || p.description || '',
      status: p.status || 'completed',
      payment_method: p.payment_method,
      created_at: p.created_at,
      users: p.users,
      // Операция «−» (выплата по подключению) сама является выплатой
      is_paid: p.operation_sign === '-' || paid.has(p.payout_id),
    }));

    return apiSuccess({
      connection: conn,
      accruals: postings,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
