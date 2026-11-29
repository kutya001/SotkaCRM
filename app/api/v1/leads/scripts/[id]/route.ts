import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess } from '@/lib/api/handler';
import { SalesScriptSaveSchema } from '@/lib/validations';
import { resetSalesScript, saveSalesScript } from '@/lib/services/sales-scripts';
import { scriptsErrorResponse } from '@/lib/api/scripts-errors';

const ID_REGEX = /^[a-z0-9-]{2,80}$/;

/** PATCH — сохранить шаблон: стандартный — правкой, свой — по id (право leads.scripts_manage) */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('leads.scripts_manage');
    if (!ID_REGEX.test(id)) return apiError('Некорректный идентификатор шаблона', 'VALIDATION_ERROR', 422);
    const parsed = SalesScriptSaveSchema.safeParse(await req.json());
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || 'Ошибка в шаблоне', 'VALIDATION_ERROR', 422, parsed.error.issues);
    }
    await saveSalesScript(id, parsed.data, ctx.profile.user_id);
    return apiSuccess({ id });
  } catch (err) {
    return scriptsErrorResponse(err);
  }
}

/** DELETE — вернуть стандартный шаблон к исходному тексту или удалить свой (право leads.scripts_manage) */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await requirePermission('leads.scripts_manage');
    if (!ID_REGEX.test(id)) return apiError('Некорректный идентификатор шаблона', 'VALIDATION_ERROR', 422);
    await resetSalesScript(id);
    return apiSuccess({ id });
  } catch (err) {
    return scriptsErrorResponse(err);
  }
}
