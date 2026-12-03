import { NextRequest } from 'next/server';
import { requireAuth, requirePermission } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { LeadUpdateSchema, normalizeNullableUuid } from '@/lib/validations';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import {
  canAssignLead,
  reassignBlockReason,
  canEditLeadComment,
  canEditLeadDetails,
  canEditLeadFields,
  canEditLeadPhone,
  implicitStatusForAssignment,
  isLeadInScope,
  leadActorFrom,
} from '@/lib/leads/status-rules';
import { DEFAULT_COUNTRY_CODE, digitsOnly, normalizeNational } from '@/lib/utils/phone';
import { addLeadComment } from '@/lib/services/lead-comments';
import { LEAD_PROFILE_FIELDS } from '@/lib/leads/profile';

const LEAD_SELECT = `
  *,
  assigned_user:users!leads_assigned_to_fkey(user_id, full_name, role, color),
  created_user:users!leads_created_by_fkey(user_id, full_name, role, color)
`;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('leads.menu');

    const { data: lead, error } = await createAdminClient()
      .from('leads')
      .select(LEAD_SELECT)
      .eq('lead_id', id)
      .single();

    if (error || !lead) {
      return apiError('Лид не найден в системе', 'NOT_FOUND', 404);
    }

    if (!isLeadInScope(leadActorFrom(ctx), lead)) {
      return apiError('Лид вне вашей области видимости', 'FORBIDDEN', 403);
    }

    return apiSuccess(lead);
  } catch (err) {
    return handleApiError(err);
  }
}

/** Пустая строка → null, остальное — обрезанная строка; undefined не трогаем (поле не прислано) */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

/** Данные клиента: полное редактирование («leads.edit») или «leads.edit_details» — имя и анкета (052) */
const DETAIL_FIELDS = ['client_name', ...LEAD_PROFILE_FIELDS] as const;

/** Номер или код страны в запросе отличается от сохраненного (повторная отправка того же номера — не изменение) */
function phoneChanged(
  body: Record<string, unknown>,
  lead: { phone: string; country_code: string | null }
): boolean {
  if (body.phone === undefined && body.country_code === undefined) return false;
  const code = digitsOnly(body.country_code) || lead.country_code || DEFAULT_COUNTRY_CODE;
  const national = normalizeNational(body.phone !== undefined ? body.phone : lead.phone, code);
  return code !== (lead.country_code || DEFAULT_COUNTRY_CODE) || national !== normalizeNational(lead.phone, code);
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const ctx = await requireAuth();
    const actor = leadActorFrom(ctx);
    const body = await req.json();
    const admin = createAdminClient();

    const { data: existingLead } = await admin
      .from('leads')
      .select('lead_id, created_by, assigned_to, status, phone, country_code, seller_phone, comment')
      .eq('lead_id', id)
      .maybeSingle();

    if (!existingLead) {
      return apiError('Лид не найден', 'NOT_FOUND', 404);
    }

    if (!isLeadInScope(actor, existingLead)) {
      return apiError('Лид вне вашей области видимости', 'FORBIDDEN', 403);
    }

    // Instagram — полное редактирование; имя и анкета — «Уточнять данные клиента»; номер — «leads.edit_phone»
    const fullEdit = canEditLeadFields(actor, existingLead);
    const detailsEdit = canEditLeadDetails(actor, existingLead);
    const phoneEdit = canEditLeadPhone(actor, existingLead);
    const commentEdit = canEditLeadComment(actor, existingLead);
    const wantsFieldEdit = body.instagram !== undefined;
    const wantsDetailsEdit = DETAIL_FIELDS.some((f) => body[f] !== undefined);
    const wantsPhoneEdit = phoneChanged(body, existingLead);
    const wantsCommentEdit = body.comment !== undefined;
    const wantsReassign = body.assigned_to !== undefined
      && normalizeNullableUuid(body.assigned_to) !== (existingLead.assigned_to ?? null);

    if (wantsFieldEdit && !fullEdit) {
      return apiError('Недостаточно прав для редактирования карточки лида', 'FORBIDDEN', 403);
    }
    if (wantsDetailsEdit && !detailsEdit) {
      return apiError('Недостаточно прав для изменения данных клиента', 'FORBIDDEN', 403);
    }
    if (wantsPhoneEdit && !phoneEdit) {
      return apiError('Номер телефона лида может изменить только администратор', 'PHONE_EDIT_FORBIDDEN', 403);
    }
    if (wantsCommentEdit && !commentEdit) {
      return apiError('Недостаточно прав для редактирования комментария лида', 'FORBIDDEN', 403);
    }
    if (wantsReassign && !canAssignLead(actor)) {
      return apiError('Недостаточно прав для назначения ответственного', 'FORBIDDEN', 403);
    }
    const reassignBlocked = wantsReassign ? reassignBlockReason(existingLead) : null;
    if (reassignBlocked) {
      return apiError(reassignBlocked, 'LEAD_LINKED', 409);
    }
    if (!fullEdit && !detailsEdit && !phoneEdit && !commentEdit && !canAssignLead(actor)) {
      return apiError('Недостаточно прав для редактирования лида', 'FORBIDDEN', 403);
    }

    // Статус через этот маршрут не меняется (см. /status: причина отмены, матрица переходов)
    const sanitizedInput = {
      client_name: body.client_name,
      phone: body.phone !== undefined ? String(body.phone) : undefined,
      country_code:
        body.country_code !== undefined && body.country_code !== null && String(body.country_code).trim() !== ''
          ? digitsOnly(body.country_code)
          : existingLead.country_code || DEFAULT_COUNTRY_CODE,
      instagram: optionalText(body.instagram),
      comment: optionalText(body.comment),
      assigned_to: body.assigned_to !== undefined ? normalizeNullableUuid(body.assigned_to) : undefined,
      point_name: optionalText(body.point_name),
      owner_name: optionalText(body.owner_name),
      address: optionalText(body.address),
      preferred_plan_id: optionalText(body.preferred_plan_id),
    };

    const parsed = LeadUpdateSchema.safeParse(sanitizedInput);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || 'Ошибка валидации данных',
        'VALIDATION_ERROR',
        422,
        parsed.error.issues
      );
    }

    const valid = parsed.data;
    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    // Комментарий — новая запись в истории (048), а не замена поля: пустой или прежний текст ничего не меняет
    const newComment =
      wantsCommentEdit && valid.comment && valid.comment.trim() !== (existingLead.comment || '').trim()
        ? valid.comment.trim()
        : null;

    if (fullEdit && valid.instagram !== undefined) updatePayload.instagram = valid.instagram;

    if (detailsEdit) {
      if (valid.client_name !== undefined) updatePayload.client_name = valid.client_name.trim();
      for (const field of LEAD_PROFILE_FIELDS) {
        if (valid[field] !== undefined) updatePayload[field] = valid[field] ?? null;
      }
    }

    if (phoneEdit && wantsPhoneEdit) {
      const countryCode = digitsOnly(valid.country_code) || DEFAULT_COUNTRY_CODE;
      updatePayload.country_code = countryCode;
      if (valid.phone !== undefined) {
        updatePayload.phone = normalizeNational(valid.phone, countryCode);
      }
    }

    if (wantsReassign && valid.assigned_to !== undefined) {
      updatePayload.assigned_to = valid.assigned_to;
      const implicit = implicitStatusForAssignment(existingLead.status, valid.assigned_to);
      if (implicit) updatePayload.status = implicit;
    }

    if (newComment) await addLeadComment(id, ctx.profile.user_id, newComment);

    const { data: updated, error } = await admin
      .from('leads')
      .update(updatePayload as any)
      .eq('lead_id', id)
      .select(LEAD_SELECT)
      .single();

    if (error) throw error;

    scheduleTelegramDispatch();
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('leads.delete');
    const admin = createAdminClient();

    const { data: existingLead } = await admin
      .from('leads')
      .select('lead_id, created_by, assigned_to, seller_phone')
      .eq('lead_id', id)
      .single();

    if (!existingLead) {
      return apiError('Лид не найден', 'NOT_FOUND', 404);
    }

    if (!isLeadInScope(leadActorFrom(ctx), existingLead)) {
      return apiError('Лид вне вашей области видимости', 'FORBIDDEN', 403);
    }

    // Привязанный лид сначала отвязывается по общему правилу (046): ожидающее подключение снимается,
    // подтвержденное остается — продавец и подключение не остаются с «висящим» лидом
    if (existingLead.seller_phone) {
      const { unlinkLeadFromSeller } = await import('@/lib/services/lead-linking');
      const unlinked = await unlinkLeadFromSeller(id, { allowConfirmed: ctx.isAdmin });
      if (!unlinked.success) {
        if (unlinked.code === 'CONFIRMED_ADMIN_ONLY') return apiError(unlinked.error!, unlinked.code, 403);
        return apiError(unlinked.error || 'Не удалось отвязать лид от продавца перед удалением', 'UNLINK_FAILED', 400);
      }
    }

    // Физическое удаление (Hard Delete): сервисный клиент проходит триггер prevent_lead_delete (миграция 032).
    // select() возвращает удаленные строки — при 0 строк удаление не состоялось
    const { data: deleted, error } = await admin
      .from('leads')
      .delete()
      .eq('lead_id', id)
      .select('lead_id');

    if (error) throw error;
    if (!deleted || deleted.length === 0) {
      return apiError('Лид не удален: нет прав на удаление в базе данных', 'DELETE_FORBIDDEN', 403);
    }

    return apiSuccess({ success: true, deleted_id: id });
  } catch (err) {
    return handleApiError(err);
  }
}
