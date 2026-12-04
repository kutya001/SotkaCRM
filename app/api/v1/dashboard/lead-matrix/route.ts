import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, apiSuccess, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildLeadStatusMatrix } from '@/lib/leads/matrix';
import { fetchLeadMatrixCells } from '@/lib/services/counters';

/**
 * GET /api/v1/dashboard/lead-matrix — лиды по сотрудникам и статусам для главной страницы.
 * Только для тех, кто видит все лиды (leads.view_all; у администратора — всегда).
 */
export async function GET(_req: NextRequest) {
  try {
    const { canViewAll } = await requirePermission('dashboard.menu');
    if (!canViewAll('leads')) {
      return apiError('Сводка по сотрудникам доступна при праве видеть все лиды', 'FORBIDDEN', 403);
    }
    const admin = createAdminClient();

    // Ячейки «сотрудник × статус» считает база (063), без выборки всех лидов
    const cells = await fetchLeadMatrixCells();

    // В строках — короткое имя сотрудника (057), до миграции — полное ФИО
    let { data: users, error: usersError } = await admin
      .from('users')
      .select('user_id, full_name, short_name, color, is_active');
    if (usersError) {
      ({ data: users, error: usersError } = (await admin.from('users').select('user_id, full_name, color, is_active')) as any);
    }
    if (usersError) throw usersError;
    const employees = (users || []).map((u: any) => ({ ...u, full_name: (u.short_name || '').trim() || u.full_name }));

    return apiSuccess(buildLeadStatusMatrix(cells, employees));
  } catch (err) {
    return handleApiError(err);
  }
}
