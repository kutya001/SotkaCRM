import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { apiSuccess, handleApiError } from '@/lib/api/handler';

/**
 * Тарифы из справочника plans для поля «Желаемый тариф» в карточке лида (052).
 * Доступно всем, кто работает с лидами (leads.menu), — без прав на модуль «Тарифы».
 * Отдаются и неактивные тарифы: их название нужно для лидов, у которых такой тариф уже выбран.
 */
export async function GET(_req: NextRequest) {
  try {
    await requirePermission('leads.menu');
    const { data, error } = await createAdminClient()
      .from('plans')
      .select('plan_id, plan_name, price, billing_period, is_active')
      .order('price', { ascending: true });
    if (error) throw error;
    return apiSuccess({
      items: (data || []).map((p) => ({ ...p, price: Number(p.price) })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
