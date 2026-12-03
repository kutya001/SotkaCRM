import { createAdminClient } from '@/lib/supabase/admin';
import type { AuthContext } from './check-role';

/**
 * Защита от повышения прав для сотрудников без полного доступа (is_admin).
 * Права employees.edit / employees.create / employees.reset_password не должны давать путь к роли
 * администратора: ни выдать ее (себе или другому), ни сменить свою роль, ни сменить пароль администратору.
 */

interface TargetRow {
  user_id: string;
  role: string | null;
  role_id: string | null;
  roles: { is_admin: boolean } | null;
}

async function loadTargets(userIds: string[]): Promise<TargetRow[]> {
  if (userIds.length === 0) return [];
  const { data, error } = await createAdminClient()
    .from('users')
    .select('user_id, role, role_id, roles:role_id(is_admin)')
    .in('user_id', userIds);
  if (error) throw error;
  return (data || []) as unknown as TargetRow[];
}

/** Роль с полным доступом или устаревший профиль admin */
function isAdminRow(row: TargetRow): boolean {
  return row.role === 'admin' || Boolean(row.roles?.is_admin);
}

/**
 * Можно ли назначить роль. Возвращает текст отказа или null.
 * roleId — назначенная роль (roles.role_id), legacyRole — устаревший enum профиля (если roleId не передан),
 * targetUserIds — кому меняется роль (пусто при создании сотрудника).
 * Сотрудники, у которых роль не меняется (форма прислала ту же), не проверяются.
 */
export async function roleAssignmentError(
  ctx: AuthContext,
  input: { roleId?: string | null; legacyRole?: string | null; targetUserIds: string[] }
): Promise<string | null> {
  if (ctx.isAdmin) return null;

  const targets = await loadTargets(input.targetUserIds);
  const changed = targets.filter((row) =>
    input.roleId ? row.role_id !== input.roleId : input.legacyRole ? row.role !== input.legacyRole : false
  );
  if (input.targetUserIds.length > 0 && changed.length === 0) return null;

  if (changed.some((row) => row.user_id === ctx.profile.user_id)) {
    return 'Свою роль может изменить только администратор';
  }
  if (changed.some(isAdminRow)) return 'Роль администратора меняет только администратор';
  if (input.legacyRole === 'admin') return 'Роль администратора назначает только администратор';
  if (input.roleId) {
    const { data, error } = await createAdminClient().from('roles').select('is_admin').eq('role_id', input.roleId).maybeSingle();
    if (error) throw error;
    if (data?.is_admin) return 'Роль администратора назначает только администратор';
  }
  return null;
}

/**
 * Можно ли заблокировать или разблокировать сотрудников: свою учетную запись не блокирует никто,
 * администратора блокирует и разблокирует только администратор. Возвращает текст отказа или null.
 */
export async function activeToggleTargetError(
  ctx: AuthContext,
  userIds: string[],
  isActive: boolean
): Promise<string | null> {
  if (!isActive && userIds.includes(ctx.profile.user_id)) return 'Нельзя заблокировать свою учетную запись';
  if (ctx.isAdmin) return null;
  if ((await loadTargets(userIds)).some(isAdminRow)) {
    return 'Блокировать и разблокировать администратора может только администратор';
  }
  return null;
}

/** Можно ли сбросить пароль сотруднику: администратору — только администратор */
export async function passwordResetTargetError(ctx: AuthContext, userId: string): Promise<string | null> {
  if (ctx.isAdmin || userId === ctx.profile.user_id) return null;
  if ((await loadTargets([userId])).some(isAdminRow)) {
    return 'Пароль администратора может сменить только администратор';
  }
  return null;
}
