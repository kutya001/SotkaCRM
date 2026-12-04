import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { AccrualPreviewSchema } from '@/lib/validations';
import { connectionOwnScopeFilter } from '@/lib/services/connections';
import { previewAccruals } from '@/lib/services/payroll-admin';
import { previewTotal } from '@/lib/payroll/accrual-preview';
import { accrualSkipNotes, parseAccrualSkips } from '@/lib/payroll/accrual-skips';

/**
 * Предпросмотр начисления (065): что создаст «Начисления» (без connection_ids) или «Начислить выбранным».
 * База выполняет начисление и откатывает его — суммы и доли совпадают с запуском, в базе ничего не меняется.
 * Права: connections.accrue; для выбранных подключений — еще connections.bulk и область видимости.
 * body: { mode: 'maintenance' | 'connection' | 'all', settlement_month, connection_ids? }
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('connections.accrue');
    const body = await req.json().catch(() => null);
    const parsed = AccrualPreviewSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || 'Некорректные данные', 'VALIDATION_ERROR', 400);
    }
    let connectionIds = parsed.data.connection_ids;

    if (connectionIds) {
      await requirePermission('connections.bulk');
      if (connectionIds.length === 0) {
        return apiError('Выберите подключения', 'EMPTY_CONNECTION_IDS', 400);
      }
      // Как в массовом начислении: без «connections.view_all» — только свои подключения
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
    }

    const preview = await previewAccruals({
      mode: parsed.data.mode,
      month: parsed.data.settlement_month,
      connectionIds: connectionIds ?? null,
    });
    return apiSuccess({
      settlement_month: parsed.data.settlement_month,
      mode: parsed.data.mode,
      rows: preview.rows,
      total: previewTotal(preview.rows),
      skips: preview.skips,
      notes: accrualSkipNotes(preview.skips),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
