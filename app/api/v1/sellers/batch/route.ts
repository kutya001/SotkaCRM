import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { SellersBatchActionSchema } from '@/lib/validations';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { deleteSellerPermanently } from '@/lib/services/seller-management';
import { assignSellerManager } from '@/lib/services/seller-management';

/** Право на конкретное массовое действие (в дополнение к «sellers.bulk») */
const BATCH_ACTION_PERMISSION: Record<'change_manager' | 'delete', string> = {
  change_manager: 'sellers.assign',
  delete: 'sellers.delete',
};

export async function POST(req: NextRequest) {
  try {
    await requirePermission('sellers.bulk');
    const body = await req.json();

    const parsed = SellersBatchActionSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || 'Ошибка валидации пакетной операции продавцов',
        'VALIDATION_ERROR',
        422,
        parsed.error.issues
      );
    }

    const action = parsed.data.action;
    await requirePermission(BATCH_ACTION_PERMISSION[action]);
    const targetSellerIds = (parsed.data.seller_ids || parsed.data.ids || []) as string[];
    const manager_id = parsed.data.manager_id !== undefined ? parsed.data.manager_id : parsed.data.payload?.manager_id;

    if (action === 'change_manager') {
      const normalizedManagerId = manager_id || null;
      let successCount = 0;
      const errors: string[] = [];

      for (const sellerId of targetSellerIds) {
        const res = await assignSellerManager(sellerId, normalizedManagerId);
        if (res.success) {
          successCount++;
        } else {
          errors.push(`${sellerId}: ${res.error || 'Ошибка назначения'}`);
        }
      }

      return apiSuccess({
        success: true,
        action,
        affected_count: successCount,
        errors: errors.length > 0 ? errors : undefined,
        manager_id: normalizedManagerId,
        ids: targetSellerIds,
      });
    }

    if (action === 'delete') {
      // Каждый продавец — тем же путем, что и одиночное удаление: подключения и начисления в обоих
      // регистрах, привязанные лиды; продавец с выплатами по подключению не удаляется (061)
      let successCount = 0;
      const errors: string[] = [];
      for (const sellerId of targetSellerIds) {
        const res = await deleteSellerPermanently(sellerId);
        if (res.success) successCount++;
        else errors.push(`${sellerId}: ${res.error || 'Ошибка удаления'}`);
      }

      return apiSuccess({
        success: true,
        action,
        affected_count: successCount,
        errors: errors.length > 0 ? errors : undefined,
        ids: targetSellerIds,
      });
    }

    return apiError('Неизвестное действие', 'INVALID_ACTION', 400);
  } catch (err) {
    return handleApiError(err);
  }
}
