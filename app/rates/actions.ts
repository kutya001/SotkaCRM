'use server';

import { createAdminClient } from '@/lib/supabase/admin';
import { requireAnyPermission } from '@/lib/auth/check-role';
import { RATE_READ_PERMISSIONS } from '@/lib/services/rates';

export interface EmployeeRateHistoryItem {
  rate_id: string;
  user_id: string;
  connection_percent: number;
  maintenance_percent: number;
  effective_from: string;
  created_at: string;
  creator?: {
    full_name: string;
  } | null;
}

/**
 * Получение истории процентных ставок по периодам для конкретного сотрудника (rates.manage или employees.menu)
 */
export async function getEmployeeRatesHistory(
  userId: string
): Promise<EmployeeRateHistoryItem[]> {
  try {
    await requireAnyPermission(RATE_READ_PERMISSIONS);
  } catch {
    return [];
  }

  const { data, error } = await createAdminClient()
    .from('employee_rates')
    .select('*, creator:users!employee_rates_created_by_fkey(full_name)')
    .eq('user_id', userId)
    .order('effective_from', { ascending: false });

  if (error || !data) return [];
  return data.map((d: any) => ({
    rate_id: d.rate_id,
    user_id: d.user_id,
    connection_percent: Number(d.connection_percent),
    maintenance_percent: Number(d.maintenance_percent),
    effective_from: d.effective_from,
    created_at: d.created_at,
    creator: d.creator,
  }));
}
