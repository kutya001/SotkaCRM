import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { LeadCreateSchema, PG_UUID_REGEX, normalizeNullableUuid } from '@/lib/validations';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { DEFAULT_COUNTRY_CODE, digitsOnly, normalizeNational } from '@/lib/utils/phone';
import { LEAD_PROFILE_FIELDS } from '@/lib/leads/profile';
import { listLeadsRegistryPage } from '@/lib/services/leads-registry';

export async function GET(req: NextRequest) {
  try {
    const { profile, canViewAll } = await requirePermission('leads.menu');
    const params = new URL(req.url).searchParams;
    const assignedTo = params.get('assigned_to');
    if (assignedTo && assignedTo !== 'all' && assignedTo !== 'unassigned' && !PG_UUID_REGEX.test(assignedTo)) {
      return apiError('Неверный идентификатор ответственного', 'VALIDATION_ERROR', 400);
    }
    // Страница реестра: поиск, фильтры, сортировку и страницы считает база (lib/services/leads-registry.ts)
    const page = await listLeadsRegistryPage({ scopeUserId: canViewAll('leads') ? null : profile.user_id, params });
    return apiSuccess(page);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { profile, can } = await requirePermission('leads.create');

    const body = await req.json();

    const sanitizedInput = {
      ...body,
      assigned_to: normalizeNullableUuid(body.assigned_to),
      country_code:
        body.country_code && body.country_code.trim() !== ''
          ? body.country_code.trim()
          : '996',
      instagram:
        body.instagram && body.instagram.trim() !== ''
          ? body.instagram.trim()
          : null,
      comment:
        body.comment && body.comment.trim() !== ''
          ? body.comment.trim()
          : null,
    };

    const parsed = LeadCreateSchema.safeParse(sanitizedInput);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || 'Ошибка валидации данных лида',
        'VALIDATION_ERROR',
        422,
        parsed.error.issues
      );
    }

    const valid = parsed.data;
    // Национальный номер без кода страны (длина проверена схемой по коду страны)
    const countryCode = digitsOnly(valid.country_code) || DEFAULT_COUNTRY_CODE;
    const phoneWithoutCode = normalizeNational(valid.phone, countryCode);

    // Без права «leads.assign» ответственного выбрать нельзя: лид остается без консультанта,
    // кроме случая, когда сотрудник назначает лид на самого себя
    let finalAssignedTo = valid.assigned_to || null;
    if (!can('leads.assign') && finalAssignedTo !== profile.user_id) {
      finalAssignedTo = null;
    }

    // Анкета лида (052) пишется, только если поля прислали: до миграции форма их не показывает
    const leadProfile: Record<string, string | null> = {};
    for (const field of LEAD_PROFILE_FIELDS) {
      if (valid[field] !== undefined) leadProfile[field] = valid[field] ?? null;
    }

    const { data: newLead, error } = await createAdminClient()
      .from('leads')
      .insert({
        ...leadProfile,
        client_name: valid.client_name.trim(),
        phone: phoneWithoutCode,
        country_code: countryCode,
        status: 'Открыт',
        instagram: valid.instagram || null,
        comment: valid.comment || null,
        created_by: profile.user_id,
        assigned_to: finalAssignedTo,
      })
      .select(
        `
          *,
          assigned_user:users!leads_assigned_to_fkey(user_id, full_name, role, color),
          created_user:users!leads_created_by_fkey(user_id, full_name, role, color)
        `
      )
      .single();

    if (error) throw error;

    scheduleTelegramDispatch();
    return apiSuccess(newLead, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
