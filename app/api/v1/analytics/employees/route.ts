import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchLeadMatrixCells } from '@/lib/services/counters';

/** KPI сотрудников (analytics.employees): результативность консультантов по лидам */
export async function GET(_req: NextRequest) {
  try {
    await requirePermission('analytics.employees');
    const supabase = createAdminClient();

    const [{ data: consultants, error: userErr }, cells] = await Promise.all([
      supabase
        .from('users')
        .select('user_id, full_name, role, login, color')
        .eq('is_active', true)
        .eq('role', 'consultant'),
      // Лиды по ответственным и статусам считает база (063), без потолка 1000 строк
      fetchLeadMatrixCells(),
    ]);
    if (userErr) throw userErr;

    const byUser = new Map<string, { total: number; signed: number }>();
    for (const cell of cells) {
      if (!cell.assigned_to) continue;
      const entry = byUser.get(cell.assigned_to) || { total: 0, signed: 0 };
      entry.total += cell.count;
      if (cell.status === 'Подписан') entry.signed += cell.count;
      byUser.set(cell.assigned_to, entry);
    }

    const leaderboard = (consultants || [])
      .map((c) => {
        const { total: totalAssigned, signed: signedCount } = byUser.get(c.user_id) || { total: 0, signed: 0 };
        const conversionRate = totalAssigned > 0 ? Math.round((signedCount / totalAssigned) * 1000) / 10 : 0;
        return {
          employee_id: c.user_id,
          name: c.full_name,
          role: c.role,
          color: c.color,
          total_leads: totalAssigned,
          signed_leads: signedCount,
          conversion_rate: conversionRate,
        };
      })
      .sort((a, b) => b.signed_leads - a.signed_leads);

    return apiSuccess({ leaderboard });
  } catch (err) {
    return handleApiError(err);
  }
}
