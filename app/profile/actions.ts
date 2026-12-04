'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, type AuthContext } from '@/lib/auth/check-role';
import { activeToggleTargetError, roleAssignmentError } from '@/lib/auth/admin-guard';
import { fullPhoneSchema, employeeProfileFieldsSchema } from '@/lib/validations';
import type { Database, UserRole } from '@/types/database.types';
import {
  PROFILE_COLUMNS,
  toProfileData,
  getUserProfileAndKpi as getUserProfileAndKpiService,
  changeUserPassword as changeUserPasswordService,
  type UserProfileData,
} from '@/lib/services/profile';

/**
 * Получение всех сотрудников для селектора профилей (profile.others)
 */
export async function getAllUsersForAdmin(): Promise<{
  users: UserProfileData[];
  error?: string;
}> {
  try {
    const ctx = await requireAuth();
    if (!ctx.can('profile.others')) {
      return { users: [], error: 'Недостаточно прав: открывать профили других сотрудников' };
    }
  } catch (err: any) {
    return { users: [], error: err?.message || 'Не авторизован' };
  }

  const { data: allUsers, error } = await createAdminClient()
    .from('users')
    .select(PROFILE_COLUMNS)
    .order('full_name', { ascending: true });

  if (error) {
    return { users: [], error: error.message };
  }

  return { users: ((allUsers || []) as any[]).map(toProfileData) };
}

/**
 * Редактирование профиля: свой — ФИО, телефон, цвет; чужой — employees.edit;
 * роль (role / role_id) — employees.edit; активность — employees.edit + employees.deactivate
 */
export async function updateProfileData(input: {
  full_name?: string;
  /** Короткое имя: свое — всегда, чужое — employees.edit; пустое — сбросить (показывается ФИО) */
  short_name?: string | null;
  phone?: string | null;
  role?: UserRole;
  role_id?: string;
  is_active?: boolean;
  color?: string;
  targetUserId?: string;
  /** Анкета: адрес, координаты, ИНН, дата рождения, пол, биография (свой профиль — всегда) */
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  inn?: string | null;
  birth_date?: string | null;
  gender?: 'male' | 'female' | null;
  bio?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  let ctx: AuthContext;
  try {
    ctx = await requireAuth();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Пользователь не авторизован' };
  }

  const callerId = ctx.profile.user_id;
  const isEditingOther = Boolean(input.targetUserId && input.targetUserId !== callerId);

  if (isEditingOther && !ctx.can('employees.edit')) {
    return { success: false, error: 'Недостаточно прав: редактировать других сотрудников' };
  }

  const changesRole = input.role !== undefined || input.role_id !== undefined;
  if (changesRole && !ctx.can('employees.edit')) {
    return { success: false, error: 'Недостаточно прав: менять роль сотрудника' };
  }
  if (input.is_active !== undefined && !(ctx.can('employees.edit') && ctx.can('employees.deactivate'))) {
    return { success: false, error: 'Недостаточно прав: блокировать и разблокировать сотрудников' };
  }

  const targetId = input.targetUserId || callerId;

  if (changesRole) {
    const denied = await roleAssignmentError(ctx, {
      roleId: input.role_id,
      legacyRole: input.role_id === undefined ? input.role : undefined,
      targetUserIds: [targetId],
    });
    if (denied) return { success: false, error: denied };
  }
  if (input.is_active !== undefined) {
    const denied = await activeToggleTargetError(ctx, [targetId], input.is_active);
    if (denied) return { success: false, error: denied };
  }

  const updates: Database['public']['Tables']['users']['Update'] = {};
  if (input.full_name !== undefined) {
    if (input.full_name.trim().length < 2) {
      return { success: false, error: 'ФИО должно содержать минимум 2 символа' };
    }
    updates.full_name = input.full_name.trim();
  }

  if (input.short_name !== undefined) {
    const shortName = (input.short_name || '').trim();
    if (shortName.length > 40) {
      return { success: false, error: 'Короткое имя — не длиннее 40 символов' };
    }
    updates.short_name = shortName || null;
  }

  if (input.phone !== undefined) {
    // Полный номер с кодом страны СНГ, хранится цифрами («996555123456»)
    const parsedPhone = fullPhoneSchema.safeParse(input.phone);
    if (!parsedPhone.success) {
      return { success: false, error: parsedPhone.error.issues[0]?.message || 'Некорректный номер телефона' };
    }
    updates.phone = parsedPhone.data ?? null;
  }

  if (input.color !== undefined) {
    updates.color = input.color;
  }

  // Анкета сотрудника: валидация теми же правилами, что и в модуле «Сотрудники»
  const PROFILE_FIELD_KEYS = ['address', 'latitude', 'longitude', 'inn', 'birth_date', 'gender', 'bio'] as const;
  const profileInput: Record<string, unknown> = {};
  for (const key of PROFILE_FIELD_KEYS) {
    if (input[key] !== undefined) profileInput[key] = input[key];
  }
  if (Object.keys(profileInput).length > 0) {
    const parsedProfile = employeeProfileFieldsSchema.safeParse(profileInput);
    if (!parsedProfile.success) {
      return { success: false, error: parsedProfile.error.issues[0]?.message || 'Ошибка в анкете сотрудника' };
    }
    const lat = parsedProfile.data.latitude ?? null;
    const lon = parsedProfile.data.longitude ?? null;
    if ((lat === null) !== (lon === null) && (parsedProfile.data.latitude !== undefined || parsedProfile.data.longitude !== undefined)) {
      return { success: false, error: 'Укажите и широту, и долготу (или очистите оба поля)' };
    }
    for (const key of PROFILE_FIELD_KEYS) {
      if (parsedProfile.data[key] !== undefined) (updates as Record<string, unknown>)[key] = parsedProfile.data[key];
    }
  }

  if (input.role_id !== undefined) {
    // Назначенная роль; триггер БД синхронизирует устаревший enum
    updates.role_id = input.role_id;
  } else if (input.role !== undefined) {
    updates.role = input.role;
  }
  if (input.is_active !== undefined) {
    updates.is_active = input.is_active;
  }

  const adminClient = createAdminClient();
  const { data: updatedUser, error: updateError } = await adminClient
    .from('users')
    .update(updates)
    .eq('user_id', targetId)
    .select('auth_id, full_name, role')
    .single();

  if (updateError) {
    const msg = updateError.message;
    const friendly = msg.includes('users_inn_unique')
      ? 'Сотрудник с таким ИНН уже есть в системе'
      : msg.includes('users_inn_format')
      ? 'ИНН должен состоять из 14 цифр'
      : msg.includes('users_coordinates_pair')
      ? 'Укажите и широту, и долготу'
      : msg;
    return { success: false, error: friendly };
  }

  // Синхронизируем метаданные в auth.users через сервисный клиент
  if (updatedUser?.auth_id) {
    try {
      await adminClient.auth.admin.updateUserById(updatedUser.auth_id, {
        user_metadata: {
          full_name: updatedUser.full_name,
          role: updatedUser.role,
        },
      });
    } catch (metaErr) {
      console.warn('Предупреждение при обновлении auth_metadata:', metaErr);
    }
  }

  revalidatePath('/profile');
  revalidatePath('/employees');
  revalidatePath('/leads');
  revalidatePath('/sellers');
  return { success: true };
}

/** Обертка для страницы: логика — `getUserProfileAndKpi` в `@/lib/services/profile` */
export async function getUserProfileAndKpi(...args: Parameters<typeof getUserProfileAndKpiService>) {
  return getUserProfileAndKpiService(...args);
}

/** Обертка для страницы: логика — `changeUserPassword` в `@/lib/services/profile` */
export async function changeUserPassword(...args: Parameters<typeof changeUserPasswordService>) {
  return changeUserPasswordService(...args);
}
