import { NextRequest } from 'next/server';
import { requireAuth } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { apiSuccess, handleApiError } from '@/lib/api/handler';

/**
 * GET /api/v1/employees/names — справочник имен сотрудников для интерфейса (057):
 * короткое имя (если задано) и полное ФИО. Доступен любому вошедшему сотруднику —
 * имена коллег и так видны в лидах, подключениях и задачах.
 */
export async function GET(_req: NextRequest) {
  try {
    await requireAuth();
    const admin = createAdminClient();
    let { data, error } = await admin.from('users').select('user_id, full_name, short_name, color');
    // До миграции 057 колонки short_name нет
    if (error) ({ data, error } = (await admin.from('users').select('user_id, full_name, color')) as any);
    if (error) throw error;
    return apiSuccess({
      items: (data || []).map((u: any) => ({
        user_id: u.user_id,
        full_name: u.full_name,
        short_name: u.short_name ?? null,
        color: u.color ?? null,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
