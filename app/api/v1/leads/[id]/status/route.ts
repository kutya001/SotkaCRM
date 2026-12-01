import { NextRequest } from 'next/server';
import { requireAuth } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import {
  buildStatusChange,
  canChangeLeadStatus,
  canRescheduleLead,
  isCancelReasonCodeCheckError,
  isCancelReasonDbError,
  isStatusDateDbError,
  leadActorFrom,
  statusDateField,
} from '@/lib/leads/status-rules';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { missingColumnName } from '@/lib/supabase/missing';
import { STATUS_NOTE_MAX_LENGTH, buildStatusComment } from '@/lib/leads/status-comment';
import { addLeadComment } from '@/lib/services/lead-comments';
import { LeadProfileUpdateSchema } from '@/lib/validations';
import { LEAD_CLARIFY_FIELDS, describeProfileChanges, diffLeadProfile } from '@/lib/leads/profile';
import type { LeadStatus } from '@/types/database.types';

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const ctx = await requireAuth();
    const body = await req.json();
    const admin = createAdminClient();

    const { status, cancel_reason, cancel_reason_code, meeting_at, next_contact_at, postponed_until, trial_until } = body as {
      status: LeadStatus;
      cancel_reason?: string | null;
      cancel_reason_code?: string | null;
      meeting_at?: string | null;
      next_contact_at?: string | null;
      postponed_until?: string | null;
      trial_until?: string | null;
    };
    // Комментарий к смене статуса — запись в историю комментариев лида
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';

    if (!status) {
      return apiError('Статус обязателен для заполнения', 'MISSING_STATUS', 400);
    }
    if (comment.length > STATUS_NOTE_MAX_LENGTH) {
      return apiError(`Комментарий не длиннее ${STATUS_NOTE_MAX_LENGTH} символов`, 'COMMENT_TOO_LONG', 422);
    }

    const { data: targetLead } = await admin
      .from('leads')
      .select('lead_id, created_by, assigned_to, status, seller_phone')
      .eq('lead_id', id)
      .maybeSingle();

    if (!targetLead) {
      return apiError('Лид не найден в системе', 'NOT_FOUND', 404);
    }

    const actor = leadActorFrom(ctx);
    // Тот же статус с датой («Встреча», «Перезвонить», «Отложен», «Пробный период») — перенос даты
    const reschedule = status === targetLead.status && Boolean(statusDateField(status));
    // Единые правила: область видимости, право «leads.status.<целевой>», откат — «leads.rollback»
    const check = reschedule ? canRescheduleLead(actor, targetLead) : canChangeLeadStatus(actor, targetLead, status);
    if (!check.ok) {
      return apiError(check.reason, 'FORBIDDEN', 403);
    }

    // Причина отмены из списка, дата встречи или следующего контакта (051)
    const built = buildStatusChange(status, {
      cancel_reason,
      cancel_reason_code,
      meeting_at,
      next_contact_at,
      postponed_until,
      trial_until,
    });
    if (!built.ok) {
      return apiError(built.message, built.code, 422);
    }
    const updatePayload: Record<string, unknown> = {
      ...built.updates,
      updated_at: new Date().toISOString(),
    };
    const dateField = statusDateField(status);

    // Уточнение данных клиента (имя и анкета 052) — только при назначении или переносе встречи, звонка
    // и пробного периода; право — то же, что на статус (полное редактирование не нужно), телефон не меняется
    const profileInput = Object.fromEntries(
      LEAD_CLARIFY_FIELDS.filter((f) => body?.[f] !== undefined).map((f) => [f, body[f]])
    );
    let profileNote: string | null = null;
    if (Object.keys(profileInput).length > 0) {
      if (!dateField) {
        return apiError(
          'Уточнить данные клиента можно при назначении встречи, звонка, возврата к клиенту или пробного периода',
          'PROFILE_NOT_ALLOWED',
          422
        );
      }
      const parsedProfile = LeadProfileUpdateSchema.safeParse(profileInput);
      if (!parsedProfile.success) {
        return apiError(parsedProfile.error.issues[0]?.message || 'Ошибка в данных клиента', 'VALIDATION_ERROR', 422, parsedProfile.error.issues);
      }
      const { data: currentProfile, error: profileError } = await admin
        .from('leads')
        .select('client_name, point_name, owner_name, address, preferred_plan_id')
        .eq('lead_id', id)
        .single();
      if (profileError) throw profileError;
      const changes = diffLeadProfile(currentProfile, parsedProfile.data);

      let planName: string | null = null;
      if (changes.preferred_plan_id) {
        const { data: plan } = await admin
          .from('plans')
          .select('plan_id, plan_name')
          .eq('plan_id', changes.preferred_plan_id)
          .maybeSingle();
        if (!plan) return apiError('Тариф не найден в справочнике', 'PLAN_NOT_FOUND', 422);
        planName = plan.plan_name;
      }
      Object.assign(updatePayload, changes);
      profileNote = describeProfileChanges(changes, () => planName);
    }

    const historyText = buildStatusComment({
      status,
      comment,
      date: dateField ? (built.updates[dateField] as string) : null,
      cancelReason: (built.updates.cancel_reason as string | undefined) ?? null,
      reschedule,
      profileNote,
    });

    // Запись сервисным клиентом: права уже проверены правилами выше,
    // RLS остается страховкой для прямых запросов к БД
    // Строка целиком («*»): до миграции 051 новых колонок нет, явный список упал бы на любом статусе
    const runUpdate = (payload: Record<string, unknown>) =>
      admin.from('leads').update(payload as any).eq('lead_id', id).select('*').single();
    let { data: updated, error } = await runUpdate(updatePayload);
    // Отмена до миграции 051: причина остается текстом, код из списка не сохраняется
    if (error && missingColumnName(error) === 'cancel_reason_code') {
      const { cancel_reason_code: _code, ...withoutCode } = updatePayload;
      ({ data: updated, error } = await runUpdate(withoutCode));
    }
    // Новый код причины до миграции 056 — сохраняется как «Другое» с тем же текстом причины
    if (error && isCancelReasonCodeCheckError(error)) {
      ({ data: updated, error } = await runUpdate({ ...updatePayload, cancel_reason_code: 'other' }));
    }

    if (error) {
      if (isCancelReasonDbError(error)) {
        return apiError('Для перевода лида в статус «Отмена» укажите причину', 'CANCEL_REASON_REQUIRED', 422);
      }
      if (isStatusDateDbError(error)) {
        return apiError(error.message || 'Укажите дату для этого статуса', 'STATUS_DATE_REQUIRED', 422);
      }
      throw error;
    }

    // Запись в историю после смены статуса: ее ошибка не отменяет уже сохраненный статус
    let commentSaved: boolean | null = null;
    if (historyText) {
      try {
        await addLeadComment(id, ctx.profile.user_id, historyText);
        commentSaved = true;
      } catch (commentError) {
        console.error('Комментарий к смене статуса не сохранен:', commentError);
        commentSaved = false;
      }
    }

    scheduleTelegramDispatch();
    return apiSuccess({
      id,
      ...updated,
      ...(commentSaved ? { comment: historyText } : {}),
      comment_saved: commentSaved,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
