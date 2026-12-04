/** Создание учетной записи сотрудника (право employees.create, RPC create_crm_user — только service_role) */
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/auth/check-role';
import { roleAssignmentError } from '@/lib/auth/admin-guard';
import type { UserRole } from '@/types/database.types';

export interface CreateUserInput {
  login: string;
  password: string;
  full_name: string;
  phone?: string;
  /** Базовый профиль (устаревший enum); при наличии role_id enum выводится триггером из роли */
  role: UserRole;
  /** Назначенная роль (roles.role_id) */
  role_id?: string;
}

/**
 * Создание учетной записи нового сотрудника (право employees.create).
 * Выполняется без запроса email у пользователя, связывая логин с auth.users.
 */
export async function createCrmUser(
  input: CreateUserInput
): Promise<{ success: boolean; userId?: string; error?: string }> {
  try {
    const ctx = await requirePermission('employees.create');
    const denied = await roleAssignmentError(ctx, { roleId: input.role_id, legacyRole: input.role, targetUserIds: [] });
    if (denied) return { success: false, error: denied };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Недостаточно прав для создания сотрудников' };
  }

  if (!input.login || input.login.trim().length < 3) {
    return { success: false, error: 'Логин должен содержать не менее 3 символов' };
  }

  if (!input.password || input.password.length < 6) {
    return { success: false, error: 'Пароль должен содержать не менее 6 символов' };
  }

  if (!input.full_name || input.full_name.trim().length < 2) {
    return { success: false, error: 'Укажите полное ФИО сотрудника' };
  }

  // create_crm_user (SECURITY DEFINER) доступна только service_role — право employees.create проверено выше
  const adminClient = createAdminClient();
  const { data: createdUserId, error: rpcError } = await adminClient.rpc('create_crm_user', {
    p_login: input.login.trim(),
    p_password: input.password,
    p_full_name: input.full_name.trim(),
    p_phone: input.phone?.trim() || undefined,
    p_role: input.role,
  });

  if (rpcError) {
    return { success: false, error: rpcError.message };
  }

  // Назначенная роль: RPC знает только устаревший enum, role_id проставляем отдельно
  // (триггер trg_users_sync_role синхронизирует enum с base_role роли)
  if (input.role_id && createdUserId) {
    const { error: roleErr } = await adminClient
      .from('users')
      .update({ role_id: input.role_id })
      .eq('user_id', createdUserId);
    if (roleErr) {
      revalidatePath('/', 'layout');
      return {
        success: false,
        userId: createdUserId,
        error: `Сотрудник создан, но роль не назначена: ${roleErr.message}`,
      };
    }
  }

  revalidatePath('/', 'layout');
  return { success: true, userId: createdUserId };
}
