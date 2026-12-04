import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireAuth } from '@/lib/auth/check-role';
import { apiSuccess, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { currentMonthISO, todayISODate } from '@/lib/utils/format';
import { dueTodayCount } from '@/lib/leads/stats';
import { OPEN_TASK_STATUSES } from '@/lib/tasks/rules';
import { fetchConnectionCounts, fetchLeadCounts } from '@/lib/services/counters';
import { fetchPayrollRegister } from '@/lib/services/payroll-admin';
import type { TodayCountersDto } from '@/lib/dashboard/today';

/** Значение пункта: число или null, если посчитать не удалось (на странице — «—», а не 0) */
async function settle<T>(label: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (err) {
    console.error(`[dashboard/today] ${label}:`, err);
    return null;
  }
}

/**
 * GET /api/v1/dashboard/today — «Мои дела на сегодня» и счетчики меню.
 * Любой вошедший сотрудник; каждый пункт — только при праве на его модуль (иначе ключа нет в ответе):
 *  - leads_due (leads.menu) — вкладка «На сегодня» в области лидов сотрудника (как в модуле «Лиды»);
 *  - leads_new (leads.menu + leads.assign) — лиды «Открыт» в той же области;
 *  - connections_pending (connections.menu + connections.confirm) — ожидают подтверждения;
 *  - tasks_due (tasks.menu) — мои открытые задачи со сроком сегодня (Бишкек) или раньше;
 *  - payroll_to_pay (payouts.menu + payouts.view_all + payouts.create) — остатки к выплате по ведомости месяца.
 * Счетчики лидов и подключений считает база (063), ведомость — crm_payroll_register (065).
 */
export async function GET(_req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const me = ctx.profile.user_id;
    const admin = createAdminClient();
    const dto: TodayCountersDto = {};
    const jobs: Promise<void>[] = [];

    if (ctx.can('leads.menu')) {
      const canAssign = ctx.can('leads.assign');
      jobs.push(
        settle('лиды', () => fetchLeadCounts({ userId: ctx.canViewAll('leads') ? null : me })).then((res) => {
          dto.leads_due = res ? dueTodayCount(res.counts) : null;
          if (canAssign) dto.leads_new = res ? res.counts.open : null;
        })
      );
    }

    if (ctx.can('connections.menu') && ctx.can('connections.confirm')) {
      jobs.push(
        settle('подключения', () => fetchConnectionCounts(ctx.canViewAll('connections') ? null : me)).then((res) => {
          dto.connections_pending = res ? res.pending : null;
        })
      );
    }

    if (ctx.can('tasks.menu')) {
      jobs.push(
        settle('задачи', async () => {
          // Таблицы tasks нет в types/database.types.ts — как в маршрутах задач
          const { count, error } = await (admin as unknown as SupabaseClient<any>)
            .from('tasks')
            .select('task_id', { count: 'exact', head: true })
            .eq('assigned_to', me)
            .in('status', [...OPEN_TASK_STATUSES])
            .lte('due_date', todayISODate());
          if (error) throw error;
          return count ?? 0;
        }).then((n) => {
          dto.tasks_due = n;
        })
      );
    }

    if (ctx.can('payouts.menu') && ctx.canViewAll('payouts') && ctx.can('payouts.create')) {
      const month = currentMonthISO();
      jobs.push(
        settle('ведомость', () => fetchPayrollRegister(month)).then((rows) => {
          if (!rows) {
            dto.payroll_to_pay = null;
            return;
          }
          let employees = 0;
          let tiyin = 0;
          for (const row of rows) {
            if (row.closing_balance > 0) {
              employees += 1;
              tiyin += Math.round(row.closing_balance * 100);
            }
          }
          dto.payroll_to_pay = { employees, amount: tiyin / 100, month };
        })
      );
    }

    await Promise.all(jobs);
    return apiSuccess(dto);
  } catch (err) {
    return handleApiError(err);
  }
}
