import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess } from '@/lib/api/handler';
import { scriptsErrorResponse } from '@/lib/api/scripts-errors';
import { SalesScriptSaveSchema } from '@/lib/validations';
import { createSalesScript, loadSalesCatalog } from '@/lib/services/sales-scripts';

/**
 * GET — шаблоны скриптов продаж и тарифы с правками администратора (право leads.scripts).
 * ?include_hidden=1 — со скрытыми шаблонами (только при праве leads.scripts_manage), ?stage=, ?category= — фильтры.
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('leads.scripts');
    const { searchParams } = new URL(req.url);
    const stage = searchParams.get('stage');
    const category = searchParams.get('category');
    const includeHidden = searchParams.get('include_hidden') === '1' && ctx.can('leads.scripts_manage');

    const catalog = await loadSalesCatalog({ includeHidden });
    let scripts = catalog.scripts;
    if (stage && stage !== 'Все') scripts = scripts.filter((s) => s.stage === stage);
    if (category) scripts = scripts.filter((s) => s.category === category);

    return apiSuccess({ ...catalog, scripts, can_manage: ctx.can('leads.scripts_manage') });
  } catch (err) {
    return scriptsErrorResponse(err);
  }
}

/** POST — новый свой шаблон (право leads.scripts_manage) */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('leads.scripts_manage');
    const parsed = SalesScriptSaveSchema.safeParse(await req.json());
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || 'Ошибка в шаблоне', 'VALIDATION_ERROR', 422, parsed.error.issues);
    }
    const id = await createSalesScript(parsed.data, ctx.profile.user_id);
    return apiSuccess({ id }, 201);
  } catch (err) {
    return scriptsErrorResponse(err);
  }
}
