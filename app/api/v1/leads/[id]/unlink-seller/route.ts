import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLeadInScope, leadActorFrom } from '@/lib/leads/status-rules';
import { unlinkLeadFromSeller } from '@/lib/services/lead-linking';
import { STATUS_NOTE_MAX_LENGTH, buildStatusComment } from '@/lib/leads/status-comment';
import { addLeadComment } from '@/lib/services/lead-comments';
import { formatPhoneDisplay } from '@/lib/utils/phone';

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleUnlink(req, params);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleUnlink(req, params);
}

/**
 * Отвязка лида от продавца (046): лид — «Назначен», ответственный сохраняется;
 * ожидающее подключение снимается, подтвержденное остается (unlinkLeadFromSeller).
 */
async function handleUnlink(req: NextRequest, paramsPromise: Promise<{ id: string }>) {
  try {
    const { id } = await paramsPromise;
    const ctx = await requirePermission('leads.unlink_seller');
    // Комментарий к отвязке (необязательно) — запись в истории лида
    const body = (await req.json().catch(() => ({}))) as { comment?: unknown };
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
    if (comment.length > STATUS_NOTE_MAX_LENGTH) {
      return apiError(`Комментарий не длиннее ${STATUS_NOTE_MAX_LENGTH} символов`, 'COMMENT_TOO_LONG', 422);
    }

    // Область видимости проверяется до любой записи (RPC доступна только service_role)
    const { data: lead, error: leadErr } = await createAdminClient()
      .from('leads')
      .select('lead_id, seller_phone, status, created_by, assigned_to')
      .eq('lead_id', id)
      .maybeSingle();
    if (leadErr || !lead) return apiError('Лид не найден', 'NOT_FOUND', 404);
    if (!isLeadInScope(leadActorFrom(ctx), lead)) return apiError('Лид вне вашей области видимости', 'FORBIDDEN', 403);
    if (!lead.seller_phone) return apiError('Лид не привязан к продавцу', 'NOT_LINKED', 400);

    const res = await unlinkLeadFromSeller(id, { allowConfirmed: ctx.isAdmin });
    if (!res.success) {
      if (res.code === 'CONFIRMED_ADMIN_ONLY') return apiError(res.error!, res.code, 403);
      return apiError(res.error || 'Ошибка отвязки лида', 'UNLINK_FAILED', 400);
    }

    const historyText = buildStatusComment({
      status: 'Назначен',
      comment,
      detail: `отвязан от продавца ${formatPhoneDisplay(res.sellerPhone || lead.seller_phone)}`,
    });
    let commentSaved: boolean | null = null;
    if (historyText) {
      try {
        await addLeadComment(id, ctx.profile.user_id, historyText);
        commentSaved = true;
      } catch (commentError) {
        console.error('Комментарий к отвязке не сохранен:', commentError);
        commentSaved = false;
      }
    }

    return apiSuccess({
      success: true,
      lead_id: id,
      seller_phone: res.sellerPhone,
      new_status: 'Назначен',
      connection_deleted: res.connectionDeleted,
      comment_saved: commentSaved,
      message: res.connectionDeleted
        ? 'Лид отвязан, ожидавшее подтверждения подключение снято'
        : 'Лид отвязан от продавца и возвращен в статус «Назначен»',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
