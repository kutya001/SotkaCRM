import { NextRequest } from 'next/server';
import { requireAuth, requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess, handleApiError } from '@/lib/api/handler';
import { OperatorPrefixesStorageError, loadOperatorPrefixes, saveOperatorPrefixes } from '@/lib/services/operator-prefixes';
import { validateOperatorPrefixes } from '@/lib/utils/phone';

/**
 * GET — действующие коды мобильных операторов Кыргызстана (любой вошедший сотрудник: метка оператора
 * и фильтр «Оператор»). can_manage — есть ли право leads.operators.
 */
export async function GET() {
  try {
    const ctx = await requireAuth();
    const data = await loadOperatorPrefixes();
    return apiSuccess({ ...data, can_manage: ctx.can('leads.operators') });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PUT — новые коды всех операторов: { operators: { beeline: ['770', …], o: […], mega: […] } } (право leads.operators) */
export async function PUT(req: NextRequest) {
  try {
    const ctx = await requirePermission('leads.operators');
    const body = await req.json().catch(() => null);
    const checked = validateOperatorPrefixes(body?.operators || {});
    if (!checked.ok) return apiError(checked.message, 'VALIDATION_ERROR', 422);
    const data = await saveOperatorPrefixes(checked.lists, ctx.profile.user_id);
    return apiSuccess({ ...data, can_manage: true });
  } catch (err) {
    if (err instanceof OperatorPrefixesStorageError) return apiError(err.message, err.code, 503);
    return handleApiError(err);
  }
}
