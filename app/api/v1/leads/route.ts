import { NextRequest } from 'next/server';
import { missingColumnName } from '@/lib/supabase/missing';
import { requirePermission } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { LeadCreateSchema, normalizeNullableUuid } from '@/lib/validations';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { ilikeAnyFilter } from '@/lib/api/search';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { DEFAULT_COUNTRY_CODE, digitsOnly, normalizeNational } from '@/lib/utils/phone';
import { LEAD_PROFILE_FIELDS, isLeadProfileColumn } from '@/lib/leads/profile';

export async function GET(req: NextRequest) {
  try {
    const { profile, canViewAll } = await requirePermission('leads.menu');
    const { searchParams } = new URL(req.url);

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    // До 500 строк: реестр грузится крупными страницами параллельно (lib/api/load-pages.ts)
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '50', 10)));
    const search = searchParams.get('search') || '';
    const status = searchParams.get('status');
    const assignedTo = searchParams.get('assigned_to');
    const sortBy = searchParams.get('sort_by') || 'created_at';
    const sortOrder = searchParams.get('sort_order') === 'asc' ? 'asc' : 'desc';

    // Даты встречи / звонка и код причины отмены — миграция 051, анкета лида — 052;
    // до миграций запрос повторяется без недостающих колонок
    const STATUS_V2_COLUMNS = 'meeting_at, next_contact_at, cancel_reason_code,';
    const PROFILE_COLUMNS = `${LEAD_PROFILE_FIELDS.join(', ')},`;
    const buildQuery = (extraColumns: string, withProfile: boolean) => {
      let query = createAdminClient()
        .from('leads')
        .select(
          `
            lead_id,
            client_name,
            phone,
            country_code,
            status,
            instagram,
            comment,
            created_by,
            assigned_to,
            seller_phone,
            linked_at,
            cancel_reason,
            cancelled_at,
            ${extraColumns}
            created_at,
            updated_at,
            assigned_user:users!leads_assigned_to_fkey(user_id, full_name, role, color),
            created_user:users!leads_created_by_fkey(user_id, full_name, role, color)
          `,
          { count: 'exact' }
        );

      // Область данных: без «leads.view_all» — только свои лиды (назначенные мне или созданные мной)
      if (!canViewAll('leads')) {
        query = query.or(`assigned_to.eq.${profile.user_id},created_by.eq.${profile.user_id}`);
      }

      // Фильтр по статусу воронки
      if (status && status !== 'all' && status !== 'Все') {
        query = query.eq('status', status as any);
      }

      // Фильтр по консультанту
      if (assignedTo && assignedTo !== 'all') {
        if (assignedTo === 'unassigned') {
          query = query.is('assigned_to', null);
        } else {
          query = query.eq('assigned_to', assignedTo);
        }
      }

      // Поиск
      if (search.trim()) {
        const columns = ['client_name', 'phone', 'comment', 'instagram'];
        if (withProfile) columns.push('point_name', 'owner_name', 'address');
        query = query.or(ilikeAnyFilter(columns, search));
      }

      const from = (page - 1) * limit;
      const to = from + limit - 1;
      // Второй ключ — lead_id: при равных датах страницы, загружаемые параллельно, не пересекаются
      return query
        .order(sortBy, { ascending: sortOrder === 'asc' })
        .order('lead_id', { ascending: true })
        .range(from, to);
    };

    // Группы колонок по миграциям: недостающая колонка выключает свою группу, запрос повторяется
    const TRIAL_COLUMNS = 'trial_until,';
    const POSTPONED_COLUMNS = 'postponed_until,';
    const ready = { status: true, profile: true, trial: true, postponed: true };
    const columnsFor = () =>
      `${ready.status ? STATUS_V2_COLUMNS : ''}${ready.trial ? TRIAL_COLUMNS : ''}${ready.postponed ? POSTPONED_COLUMNS : ''}${
        ready.profile ? PROFILE_COLUMNS : ''
      }`;
    let { data: leads, count, error } = await buildQuery(columnsFor(), ready.profile);
    for (let attempt = 0; error && attempt < 4; attempt++) {
      const column = missingColumnName(error);
      if (!column) break;
      if (column === 'postponed_until' && ready.postponed) ready.postponed = false; // до миграции 059
      else if (column === 'trial_until' && ready.trial) ready.trial = false; // до миграции 055
      else if (isLeadProfileColumn(column) && ready.profile) ready.profile = false; // до миграции 052
      else if (ready.status) Object.assign(ready, { status: false, trial: false, postponed: false, profile: false }); // до миграции 051
      else break;
      ({ data: leads, count, error } = await buildQuery(columnsFor(), ready.profile));
    }
    const statusSchemaReady = ready.status;
    const profileSchemaReady = ready.profile;
    if (error) throw error;

    return apiSuccess({
      items: leads || [],
      total: count || 0,
      page,
      limit,
      /** false — миграции 050/051 не применены: новые статусы и даты недоступны */
      status_schema_ready: statusSchemaReady,
      /** false — миграция 052 не применена: точки, владельца, адреса и тарифа у лида нет */
      profile_schema_ready: profileSchemaReady,
      /** false — миграции 054/055 не применены: статуса «Пробный период» нет */
      trial_schema_ready: ready.trial,
      /** false — миграции 058/059 не применены: статуса «Отложен» нет */
      postponed_schema_ready: ready.postponed,
    });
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
