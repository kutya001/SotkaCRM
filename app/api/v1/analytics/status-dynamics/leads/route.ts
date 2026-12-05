import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess, handleApiError } from '@/lib/api/handler';
import { fetchLeadStatusLeads } from '@/lib/services/counters';
import { parsePeriodParams, periodTimestampBounds } from '@/lib/analytics/period';
import { PG_UUID_REGEX } from '@/lib/validations';
import { LEAD_STATUSES } from '@/lib/leads/status-rules';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * GET /api/v1/analytics/status-dynamics/leads?employee=…&startDate&endDate&status&page&limit — лиды, статусы которых
 * сотрудник менял за период, с его переходами (071); status — только переведенные им в этот статус.
 * Нужны analytics.menu и leads.menu; чужой сотрудник — только с analytics.view_all.
 * Без leads.view_all в списке только лиды, где смотрящий ответственный или автор (restricted).
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('analytics.menu');
    if (!ctx.can('leads.menu')) {
      return apiError('Список лидов доступен при доступе к разделу «Лиды»', 'FORBIDDEN', 403);
    }
    const params = new URL(req.url).searchParams;
    const employee = params.get('employee') || '';
    if (!PG_UUID_REGEX.test(employee)) return apiError('Неверный идентификатор сотрудника', 'VALIDATION_ERROR', 400);
    const me = ctx.profile.user_id;
    if (employee !== me && !ctx.canViewAll('analytics')) {
      return apiError('Показатели других сотрудников доступны при праве видеть всех', 'FORBIDDEN', 403);
    }
    const status = params.get('status') || null;
    if (status !== null && !(LEAD_STATUSES as readonly string[]).includes(status)) {
      return apiError('Неизвестный статус лида', 'VALIDATION_ERROR', 400);
    }
    const period = parsePeriodParams(params);
    if (period.error) return apiError(period.error, 'VALIDATION_ERROR', 400);
    const bounds = periodTimestampBounds(period);

    const page = Math.max(1, Math.trunc(Number(params.get('page')) || 1));
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(params.get('limit')) || DEFAULT_LIMIT)));
    const restricted = !ctx.canViewAll('leads');

    const result = await fetchLeadStatusLeads({
      actorId: employee,
      from: bounds.from,
      to: bounds.to,
      status,
      leadScope: restricted ? me : null,
      limit,
      offset: (page - 1) * limit,
    });
    return apiSuccess({ items: result.items, total: result.total, page, limit, restricted });
  } catch (err) {
    return handleApiError(err);
  }
}
