'use server';

import { revalidateTag } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/auth/check-role';
import { passwordResetTargetError } from '@/lib/auth/admin-guard';
import type { UserRole } from '@/types/database.types';

export interface EmployeeMapPointData {
  user_id: string;
  full_name: string;
  login: string;
  role: UserRole;
  color: string | null;
  phone: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
}

/**
 * Сотрудники для общей карты (employees.menu): активные с заданными координатами
 * и список имен тех, у кого место проживания не указано
 */
export async function getEmployeesForMap(): Promise<{
  points: EmployeeMapPointData[];
  withoutCoordinates: string[];
  error?: string;
}> {
  try {
    await requirePermission('employees.menu');
    const { data, error } = await createAdminClient()
      .from('users')
      .select('user_id, full_name, login, role, color, phone, address, latitude, longitude')
      .eq('is_active', true)
      .order('full_name');

    if (error) throw error;

    const points: EmployeeMapPointData[] = [];
    const withoutCoordinates: string[] = [];
    for (const u of data || []) {
      if (u.latitude !== null && u.longitude !== null) {
        points.push({
          user_id: u.user_id,
          full_name: u.full_name,
          login: u.login,
          role: u.role,
          color: u.color,
          phone: u.phone,
          address: u.address,
          latitude: Number(u.latitude),
          longitude: Number(u.longitude),
        });
      } else {
        withoutCoordinates.push(u.full_name);
      }
    }

    return { points, withoutCoordinates };
  } catch (err: any) {
    return { points: [], withoutCoordinates: [], error: err.message || 'Не удалось загрузить карту сотрудников' };
  }
}

/**
 * Сброс пароля сотрудника — employees.reset_password
 */
export async function resetEmployeePassword(
  userId: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const ctx = await requirePermission('employees.reset_password');

    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: 'Пароль должен содержать минимум 6 символов' };
    }

    const denied = await passwordResetTargetError(ctx, userId);
    if (denied) return { success: false, error: denied };

    const adminClient = createAdminClient();
    const { data: targetUser, error: findError } = await adminClient
      .from('users')
      .select('auth_id')
      .eq('user_id', userId)
      .single();

    if (findError || !targetUser?.auth_id) {
      return { success: false, error: 'Сотрудник не найден в системе' };
    }

    const { error: authError } = await adminClient.auth.admin.updateUserById(
      targetUser.auth_id,
      { password: newPassword }
    );

    if (authError) {
      return { success: false, error: authError.message };
    }

    revalidateTag('employees');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
