import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { ConfirmationPreviewSchema } from '@/lib/validations';
import { connectionOwnScopeFilter } from '@/lib/services/connections';
import { previewConfirmation } from '@/lib/services/payroll-admin';

/**
 * Предпросмотр подтверждения (065): участники и их доли бонуса за подключение, месяц бонуса и первый месяц
 * сопровождения — как получится при подтверждении сейчас. В базе ничего не меняется.
 * Права: connections.confirm (без connections.view_all — только свои подключения).
 * body: { connection_ids: string[] }
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('connections.confirm');
    const body = await req.json().catch(() => null);
    const parsed = ConfirmationPreviewSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || 'Некорректные данные', 'VALIDATION_ERROR', 400);
    }
    let connectionIds = Array.from(new Set(parsed.data.connection_ids));

    if (!ctx.canViewAll('connections')) {
      const { data: ownRows, error: ownErr } = await createAdminClient()
        .from('connections')
        .select('connection_id')
        .in('connection_id', connectionIds)
        .or(await connectionOwnScopeFilter(ctx.profile.user_id));
      if (ownErr) throw ownErr;
      connectionIds = (ownRows || []).map((r) => r.connection_id);
      if (connectionIds.length === 0) {
        return apiError('Выбранные подключения вне вашей области видимости', 'FORBIDDEN', 403);
      }
    }

    const connections = await previewConfirmation(connectionIds, ctx.profile.user_id);
    return apiSuccess({ connections });
  } catch (err) {
    return handleApiError(err);
  }
}
