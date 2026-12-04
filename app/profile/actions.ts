'use server';

import { revalidatePath } from 'next/cache';
import { ACTIVE_LEAD_STATUSES } from '@/lib/leads/status-rules';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, type AuthContext } from '@/lib/auth/check-role';
import { activeToggleTargetError, passwordResetTargetError, roleAssignmentError } from '@/lib/auth/admin-guard';
import { fullPhoneSchema, employeeProfileFieldsSchema } from '@/lib/validations';
import type { Database, UserRole } from '@/types/database.types';
import { currentMonthISO } from '@/lib/utils/format';
import {
  fetchConnectionCounts,
  fetchLeadCounts,
  fetchSalaryMonthTotals,
  fetchSellerCounts,
} from '@/lib/services/counters';

export interface UserProfileData {
  user_id: string;
  login: string;
  full_name: string;
  /** Короткое имя для интерфейса (057); null — полное ФИО */
  short_name: string | null;
  phone: string | null;
  /** Базовый профиль (устаревший enum), синхронизируется с назначенной ролью */
  role: UserRole;
  /** Назначенная роль (roles.role_id) */
  role_id: string | null;
  role_name: string | null;
  is_active: boolean;
  color: string;
  created_at: string;
  /** Последняя активность в CRM (миграция 041) */
  last_active_at: string | null;
  /** Анкета сотрудника (миграция 030) */
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  inn: string | null;
  birth_date: string | null;
  gender: string | null;
  bio: string | null;
  telegram_username: string | null;
}

export interface SmmKpiStats {
  todayLeads: number;
  weekLeads: number;
  monthLeads: number;
  totalLeads: number;
  cancelledLeads: number;
  signedLeads: number;
  cancellationRate: number;
  signedRate: number;
}

export interface ConsultantKpiStats {
  activeAssignedLeads: number;
  closedDeals: number;
  /**
   * Начисления за текущий расчетный месяц из журнала «Операций по ЗП» (источник правды):
   * за подключение, за сопровождение и все начисления месяца (с окладом и прочими).
   * null — скрыто: чужой профиль без права видеть операции по ЗП всех сотрудников.
   */
  monthConnectionBonus: number | null;
  monthMaintenanceBonus: number | null;
  monthTotalEarnings: number | null;
  /** null — скрыто: чужой профиль без права видеть операции по ЗП всех сотрудников */
  monthTotalPayouts: number | null;
  totalActiveClients: number;
}

export interface AdminKpiStats {
  leadsFunnel: {
    total: number;
    open: number;
    processed: number;
    assigned: number;
    signed: number;
    cancelled: number;
  };
  /** null — скрыто: чужой профиль без права видеть операции по ЗП всех сотрудников */
  totalPayoutFundMonth: number | null;
  totalActiveSellers: number;
  totalSellersBalance: number;
  lastSyncedAt: string | null;
}

export interface UserKpiResponse {
  profile: UserProfileData | null;
  role: UserRole;
  currentUserRole?: UserRole;
  smmStats?: SmmKpiStats;
  consultantStats?: ConsultantKpiStats;
  adminStats?: AdminKpiStats;
  error?: string;
  /** Профиль загружен, а показатели — нет (ошибка базы): показывается сообщение, а не нули */
  kpiError?: string;
}

const PROFILE_COLUMNS =
  'user_id, login, full_name, short_name, phone, role, role_id, roles:role_id(name), is_active, color, created_at, last_active_at, address, latitude, longitude, inn, birth_date, gender, bio, telegram_username';

/** Строка users с присоединенной ролью → UserProfileData (role_name сплющивается из roles) */
function toProfileData(row: any): UserProfileData {
  const { roles, ...rest } = row;
  const roleJoin = Array.isArray(roles) ? roles[0] || null : roles;
  return {
    ...rest,
    role_id: rest.role_id ?? null,
    role_name: roleJoin?.name ?? null,
  };
}

async function loadProfile(userId: string): Promise<UserProfileData | null> {
  const { data, error } = await createAdminClient()
    .from('users')
    .select(PROFILE_COLUMNS)
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return toProfileData(data);
}

/**
 * Получение профиля пользователя и расчет персональных KPI.
 * Свой профиль доступен всегда; чужой — при праве profile.others.
 * Состав KPI выбирается по базовому профилю (enum) целевого сотрудника — это данные, а не решение о доступе.
 */
export async function getUserProfileAndKpi(targetUserId?: string): Promise<UserKpiResponse> {
  let ctx: AuthContext;
  try {
    ctx = await requireAuth();
  } catch (err: any) {
    return { profile: null, role: 'consultant', error: err?.message || 'Пользователь не авторизован' };
  }

  const callerRole = ctx.profile.role;
  const callerId = ctx.profile.user_id;

  // Если запрошен профиль другого пользователя
  const isOther = Boolean(targetUserId && targetUserId !== callerId);
  if (isOther && !ctx.can('profile.others')) {
    return {
      profile: null,
      role: callerRole,
      currentUserRole: callerRole,
      error: 'Недостаточно прав: открывать профили других сотрудников',
    };
  }

  const targetProfile = await loadProfile(isOther ? (targetUserId as string) : callerId);
  if (!targetProfile) {
    return {
      profile: null,
      role: callerRole,
      currentUserRole: callerRole,
      error: isOther ? 'Запрошенный сотрудник не найден' : 'Профиль не найден',
    };
  }

  const role = targetProfile.role as UserRole;
  const userId = targetProfile.user_id;
  const currentMonth = currentMonthISO();
  // Права проверены выше; выборки по целевому сотруднику — сервисным клиентом с явным фильтром по userId
  const admin = createAdminClient();
  // Денежные показатели чужого профиля — только при праве видеть операции всех сотрудников
  const canSeePayouts = !isOther || ctx.canViewAll('payouts');
  // Ошибка любой выборки — сообщение вместо показателей: нули выглядели бы как настоящие данные
  const kpiFailed = (where: string, error: { message?: string } | null): UserKpiResponse => {
    console.error(`[profile] показатели (${where}):`, error?.message || error);
    return {
      profile: targetProfile,
      role,
      currentUserRole: callerRole,
      kpiError: 'Не удалось загрузить показатели. Попробуйте еще раз.',
    };
  };

  // Показатели считает база (SQL-функции миграции 063) — те же правила, что у реестров и «Операций по ЗП»
  // 1. KPI для SMM-специалиста: созданные им лиды; сегодня, неделя (с понедельника) и месяц — по Бишкеку
  if (role === 'smm') {
    let leads;
    try {
      leads = await fetchLeadCounts({ userId, scope: 'created' });
    } catch (err: any) {
      return kpiFailed('лиды SMM', err);
    }

    const totalLeads = leads.counts.total;
    const cancelledLeads = leads.counts.cancelled;
    const signedLeads = leads.counts.signed;
    const cancellationRate = totalLeads > 0 ? Math.round((cancelledLeads / totalLeads) * 100) : 0;
    const signedRate = totalLeads > 0 ? Math.round((signedLeads / totalLeads) * 100) : 0;

    return {
      profile: targetProfile,
      role,
      currentUserRole: callerRole,
      smmStats: {
        todayLeads: leads.created.today,
        weekLeads: leads.created.week,
        monthLeads: leads.created.month,
        totalLeads,
        cancelledLeads,
        signedLeads,
        cancellationRate,
        signedRate,
      },
    };
  }

  // 2. KPI для Продавца-консультанта
  if (role === 'consultant') {
    let leads;
    let connections;
    let salary;
    try {
      [leads, connections, salary] = await Promise.all([
        // Лиды, назначенные консультанту
        fetchLeadCounts({ userId, scope: 'assigned' }),
        // Подключения, где он основной участник или участник
        fetchConnectionCounts(userId),
        // Начисления и выплаты месяца — из журнала ЗП (без права на чужие операции — скрыто, а не 0)
        canSeePayouts ? fetchSalaryMonthTotals(currentMonth, userId) : Promise.resolve(null),
      ]);
    } catch (err: any) {
      return kpiFailed('показатели консультанта', err);
    }

    return {
      profile: targetProfile,
      role,
      currentUserRole: callerRole,
      consultantStats: {
        activeAssignedLeads: leads.inStatuses(ACTIVE_LEAD_STATUSES),
        closedDeals: leads.counts.signed,
        monthConnectionBonus: salary ? salary.accruedConnection : null,
        monthMaintenanceBonus: salary ? salary.accruedMaintenance : null,
        monthTotalEarnings: salary ? salary.accrued : null,
        monthTotalPayouts: salary ? salary.paid : null,
        totalActiveClients: connections.activeClients,
      },
    };
  }

  // 3. KPI для Администратора / руководителя: показатели компании в пределах прав того, кто смотрит
  let funnelCounts;
  let sellers;
  let salaryAll;
  let lastSyncRes;
  try {
    [funnelCounts, sellers, salaryAll, lastSyncRes] = await Promise.all([
      fetchLeadCounts({ userId: ctx.canViewAll('leads') ? null : callerId }),
      fetchSellerCounts(ctx.canViewAll('sellers') ? null : callerId, 'own'),
      // Фонд месяца — начисления всем сотрудникам; без права видеть операции всех — скрыто
      ctx.canViewAll('payouts') ? fetchSalaryMonthTotals(currentMonth, null) : Promise.resolve(null),
      admin
        .from('sellers')
        .select('synced_at')
        .order('synced_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle(),
    ]);
  } catch (err: any) {
    return kpiFailed('показатели компании', err);
  }
  if (lastSyncRes.error) return kpiFailed('синхронизация', lastSyncRes.error);

  const c = funnelCounts.counts;
  return {
    profile: targetProfile,
    role,
    currentUserRole: callerRole,
    adminStats: {
      leadsFunnel: {
        total: c.total,
        open: c.open,
        processed: c.processed,
        assigned: c.assigned,
        signed: c.signed,
        cancelled: c.cancelled,
      },
      totalPayoutFundMonth: salaryAll ? salaryAll.accrued : null,
      totalActiveSellers: sellers.active,
      totalSellersBalance: sellers.totalBalance,
      lastSyncedAt: lastSyncRes.data?.synced_at || null,
    },
  };
}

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

/**
 * Смена пароля (для себя всегда; чужой пароль — employees.reset_password)
 */
export async function changeUserPassword(input: {
  newPassword: string;
  targetUserId?: string;
}): Promise<{ success: boolean; error?: string }> {
  if (!input.newPassword || input.newPassword.length < 6) {
    return { success: false, error: 'Пароль должен содержать не менее 6 символов' };
  }

  let ctx: AuthContext;
  try {
    ctx = await requireAuth();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Пользователь не авторизован' };
  }

  const isResettingOther = Boolean(input.targetUserId && input.targetUserId !== ctx.profile.user_id);

  if (isResettingOther && !ctx.can('employees.reset_password')) {
    return { success: false, error: 'Недостаточно прав: сбрасывать пароли других сотрудников' };
  }

  try {
    const adminClient = createAdminClient();

    let targetAuthId = ctx.user.id;

    if (isResettingOther) {
      const denied = await passwordResetTargetError(ctx, input.targetUserId!);
      if (denied) return { success: false, error: denied };

      const { data: targetUser, error: findError } = await adminClient
        .from('users')
        .select('auth_id')
        .eq('user_id', input.targetUserId!)
        .single();

      if (findError || !targetUser?.auth_id) {
        return { success: false, error: 'Сотрудник для смены пароля не найден' };
      }
      targetAuthId = targetUser.auth_id;
    }

    const { error: authError } = await adminClient.auth.admin.updateUserById(targetAuthId, {
      password: input.newPassword,
    });

    if (authError) {
      return { success: false, error: authError.message };
    }

    return { success: true };
  } catch (err: any) {
    console.error('Ошибка при смене пароля:', err);
    return { success: false, error: err?.message || 'Не удалось обновить пароль' };
  }
}
