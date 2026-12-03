import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { findSellerByKey } from '@/lib/services/sellers';
import { unlinkLeadFromSeller } from '@/lib/services/lead-linking';
import { isLeadInScope, leadActorFrom } from '@/lib/leads/status-rules';

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleUnlinkFromSeller(params);
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleUnlinkFromSeller(params);
}

/**
 * Отвязка лида со стороны продавца (046): лид — «Назначен»; ожидающее подключение снимается,
 * подтвержденное остается (консультант продавца не трогается — им управляет подключение).
 */
async function handleUnlinkFromSeller(paramsPromise: Promise<{ id: string }>) {
  try {
    const { id } = await paramsPromise;
    const ctx = await requirePermission('sellers.unlink_lead');
    const supabase = createAdminClient();

    const seller = await findSellerByKey(supabase, id, ['seller_phone', 'seller_name', 'manager_id'] as const);
    if (!seller) return apiError('Продавец не найден', 'NOT_FOUND', 404);

    const { data: lead } = await supabase
      .from('leads')
      .select('lead_id, client_name, seller_phone, status, created_by, assigned_to')
      .eq('seller_phone', seller.seller_phone)
      .maybeSingle();
    if (!lead) return apiError('У продавца нет привязанного лида', 'NOT_LINKED', 400);

    // Область видимости — до любой записи: все продавцы, свой продавец (консультант) или свой лид
    const inScope =
      ctx.canViewAll('sellers') ||
      seller.manager_id === ctx.profile.user_id ||
      isLeadInScope(leadActorFrom(ctx), lead);
    if (!inScope) return apiError('Продавец вне вашей области видимости', 'FORBIDDEN', 403);

    const res = await unlinkLeadFromSeller(lead.lead_id, { allowConfirmed: ctx.isAdmin });
    if (!res.success) {
      if (res.code === 'CONFIRMED_ADMIN_ONLY') return apiError(res.error!, res.code, 403);
      return apiError(res.error || 'Ошибка отвязки лида', 'UNLINK_FAILED', 400);
    }

    return apiSuccess({
      success: true,
      lead_id: lead.lead_id,
      seller_phone: seller.seller_phone,
      new_status: 'Назначен',
      connection_deleted: res.connectionDeleted,
      message: res.connectionDeleted
        ? 'Лид отвязан, ожидавшее подтверждения подключение снято'
        : 'Лид отвязан от продавца и возвращен в статус «Назначен»',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
