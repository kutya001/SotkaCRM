import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess } from '@/lib/api/handler';
import { SalesTariffSaveSchema } from '@/lib/validations';
import { resetSalesTariff, saveSalesTariff } from '@/lib/services/sales-scripts';
import { scriptsErrorResponse } from '@/lib/api/scripts-errors';

const TARIFF_IDS = ['basic', 'premium', 'business'];

/** PUT — параметры тарифа для скриптов и шпаргалки (право leads.scripts_manage) */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('leads.scripts_manage');
    if (!TARIFF_IDS.includes(id)) return apiError('Неизвестный тариф', 'NOT_FOUND', 404);
    const parsed = SalesTariffSaveSchema.safeParse(await req.json());
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || 'Ошибка в тарифе', 'VALIDATION_ERROR', 422, parsed.error.issues);
    }
    await saveSalesTariff(id, parsed.data, ctx.profile.user_id);
    return apiSuccess({ id });
  } catch (err) {
    return scriptsErrorResponse(err);
  }
}

/** DELETE — вернуть тариф к значениям по умолчанию (право leads.scripts_manage) */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await requirePermission('leads.scripts_manage');
    if (!TARIFF_IDS.includes(id)) return apiError('Неизвестный тариф', 'NOT_FOUND', 404);
    await resetSalesTariff(id);
    return apiSuccess({ id });
  } catch (err) {
    return scriptsErrorResponse(err);
  }
}
