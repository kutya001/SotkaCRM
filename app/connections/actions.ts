'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, requirePermission } from '@/lib/auth/check-role';
import { connectionsWithPayouts, isConnectionInScope } from '@/lib/services/connections';
import type { UserRole, ClientLifecycleStatus, ConnectionConfirmationStatus } from '@/types/database.types';
import { currentMonthISO } from '@/lib/utils/format';
import { ilikeAnyFilter } from '@/lib/api/search';

export interface ConnectionItem {
  connection_id: string;
  seller_phone: string;
  seller_name: string;
  store: string;
  manager_id: string;
  assigned_by: string;
  assigned_at: string;
  status: string;
  plan_id: string | null;
  plan_price: number;
  connection_fee_percent: number;
  connection_fee_amount: number;
  connection_fee?: number;
  maintenance_fee_monthly?: number;
  maintenance_months_total?: number;
  maintenance_month_start?: string | null;
  accrual_month: string;
  maintenance_months_limit: number;
  maintenance_months_accrued: number;
  client_status: ClientLifecycleStatus;
  total_bonus?: number;
  total_bonuses?: number;
  bonus_connection?: number;
  bonus_maintenance?: number;
  tariff_connection_fee?: number;
  tariff_maintenance_fee_monthly?: number;
  total_paid?: number;
  balance_remaining?: number;
  connection_bonus_accrued?: number;
  maintenance_bonus_accrued?: number;
  has_connection_accrual?: boolean;
  has_maintenance_accrual?: boolean;
  manager_user?: {
    user_id: string;
    full_name: string;
    role: string;
    login: string;
    color?: string;
  } | null;
  assigned_user?: {
    user_id: string;
    full_name: string;
    role: string;
    login: string;
    color?: string;
  } | null;
  /** Подтверждение администратором (миграция 037) */
  confirmation_status?: ConnectionConfirmationStatus;
  confirmed_by?: string | null;
  confirmed_at?: string | null;
  rejection_reason?: string | null;
  confirmed_user?: {
    user_id: string;
    full_name: string;
    role: string;
    color?: string;
  } | null;
  /** Сопровождение по месяцам (042/043): несколько сотрудников на месяц; без записей — все участники */
  maintenance_assignments?: MaintenanceAssignmentItem[];
  /** Участники подключения (043): основной (manager_id) первым; бонус делится поровну */
  participants?: ConnectionEmployeeOption[];
}

export interface ConnectionEmployeeOption {
  user_id: string;
  full_name: string;
  login: string;
  role: string;
  color: string | null;
}

export interface MaintenanceAssignmentItem {
  month_index: number;
  user_id: string;
  /** planned — назначено, ждет начисления; accrued — начислено (подтверждено начислением) */
  status: 'planned' | 'accrued';
  accrued_month: string | null;
  assigned_at: string;
  user: ConnectionEmployeeOption | null;
}

export interface GetConnectionsParams {
  page?: number;
  pageSize?: number;
  search?: string;
  accrualMonth?: string;
  clientStatus?: string;
  managerId?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface ConnectionsResponse {
  connections: ConnectionItem[];
  totalCount: number;
  currentUserRole?: UserRole;
  currentUserId?: string;
  error?: string;
}

export interface ConnectionsStats {
  total: number;
  newThisMonth: number;
  inMaintenance: number;
  totalBonusAmount: number;
}

/**
 * Получение списка закреплений клиентов с учетом прав (RBAC)
 * «connections.menu» — доступ к модулю; «connections.view_all» — все подключения,
 * без него — только свои (manager_id = current_user_id)
 */
export async function getConnections(
  params: GetConnectionsParams = {}
): Promise<ConnectionsResponse> {
  let authCtx;
  try {
    authCtx = await requireAuth();
  } catch (err: any) {
    return { connections: [], totalCount: 0, error: err?.message || 'Пользователь не аутентифицирован' };
  }
  const { profile } = authCtx;

  if (!authCtx.can('connections.menu')) {
    return {
      connections: [],
      totalCount: 0,
      currentUserRole: profile.role as UserRole,
      currentUserId: profile.user_id,
      error: 'Недостаточно прав: доступ к реестру подключений закрыт',
    };
  }

  // Права роли могут превышать базовую RLS-роль: сервисный клиент + явный фильтр области видимости
  const supabase = createAdminClient();
  const viewAll = authCtx.canViewAll('connections');

  const {
    page = 1,
    pageSize = 50,
    search,
    accrualMonth,
    clientStatus,
    managerId,
    sortBy = 'assigned_at',
    sortOrder = 'desc',
  } = params;

  let query = supabase.from('connections').select(
    `
      connection_id,
      seller_phone,
      seller_name,
      store,
      manager_id,
      assigned_by,
      assigned_at,
      status,
      plan_id,
      plan_price,
      connection_fee_percent,
      connection_fee_amount,
      connection_fee,
      maintenance_fee_monthly,
      maintenance_months_total,
      maintenance_month_start,
      accrual_month,
      maintenance_months_limit,
      maintenance_months_accrued,
      client_status
    `,
    { count: 'exact' }
  );

  // Ограничение видимости без «connections.view_all» (строго свои)
  if (!viewAll) {
    query = query.eq('manager_id', profile.user_id);
  } else if (managerId && managerId !== 'all') {
    query = query.eq('manager_id', managerId);
  }

  // Фильтр по расчетному месяцу
  if (accrualMonth && accrualMonth !== 'all') {
    query = query.eq('accrual_month', accrualMonth);
  }

  // Фильтр по статусу жизненного цикла
  if (clientStatus && clientStatus !== 'all') {
    query = query.eq('client_status', clientStatus as ClientLifecycleStatus);
  }

  // Текстовый поиск
  if (search && search.trim()) {
    query = query.or(ilikeAnyFilter(['seller_phone', 'seller_name', 'store'], search));
  }

  // Сортировка
  const ascending = sortOrder === 'asc';
  const validSortColumns = [
    'assigned_at',
    'connection_fee_amount',
    'plan_price',
    'seller_name',
    'store',
    'accrual_month',
  ];
  const orderColumn = validSortColumns.includes(sortBy) ? sortBy : 'assigned_at';
  query = query.order(orderColumn, { ascending, nullsFirst: false });

  // Пагинация
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  const { data: rawConnections, count, error } = await query;

  if (error) {
    console.error('Ошибка при запросе подключений:', error);
    return {
      connections: [],
      totalCount: 0,
      currentUserRole: profile.role as UserRole,
      currentUserId: profile.user_id,
      error: error.message,
    };
  }

  // Обогащение именами сотрудников
  const userIds = Array.from(
    new Set(
      (rawConnections || [])
        .flatMap((c) => [c.manager_id, c.assigned_by])
        .filter((id): id is string => Boolean(id))
    )
  );

  const usersMap = new Map<string, { user_id: string; full_name: string; role: string; login: string; color?: string }>();

  if (userIds.length > 0) {
    const { data: usersData } = await supabase
      .from('users')
      .select('user_id, full_name, role, login, color')
      .in('user_id', userIds);

    if (usersData) {
      usersData.forEach((u) => usersMap.set(u.user_id, u));
    }
  }

  // Обогащение данными реальных проводок из employee_payouts
  const connectionIds = (rawConnections || []).map((c) => c.connection_id);
  const accrualsMap = new Map<
    string,
    {
      totalBonus: number;
      totalPaid: number;
      connectionAccrued: number;
      maintenanceAccrued: number;
      hasConnectionAccrual: boolean;
      hasMaintenanceAccrual: boolean;
    }
  >();

  if (connectionIds.length > 0) {
    const { data: payoutsData } = await supabase
      .from('employee_payouts')
      .select('connection_id, operation_type, operation_sign, amount, status')
      .in('connection_id', connectionIds);

    if (payoutsData) {
      payoutsData.forEach((p) => {
        if (!p.connection_id) return;
        const cur = accrualsMap.get(p.connection_id) || {
          totalBonus: 0,
          totalPaid: 0,
          connectionAccrued: 0,
          maintenanceAccrued: 0,
          hasConnectionAccrual: false,
          hasMaintenanceAccrual: false,
        };
        const amt = Number(p.amount) || 0;
        if (p.operation_type === 'accrual_connection') {
          cur.connectionAccrued += amt;
          cur.hasConnectionAccrual = true;
          cur.totalBonus += amt;
        } else if (p.operation_type === 'accrual_maintenance') {
          cur.maintenanceAccrued += amt;
          cur.hasMaintenanceAccrual = true;
          cur.totalBonus += amt;
        } else if (
          p.operation_type === 'payout' ||
          p.operation_type === 'advance' ||
          p.operation_sign === '-'
        ) {
          cur.totalPaid += amt;
        }
        if (p.status === 'paid' && p.operation_sign === '+') {
          cur.totalPaid += amt;
        }
        accrualsMap.set(p.connection_id, cur);
      });
    }
  }

  const enriched: ConnectionItem[] = (rawConnections || []).map((conn) => {
    const acc = accrualsMap.get(conn.connection_id) || {
      totalBonus: 0,
      totalPaid: 0,
      connectionAccrued: 0,
      maintenanceAccrued: 0,
      hasConnectionAccrual: false,
      hasMaintenanceAccrual: false,
    };
    const totalBonus = acc.totalBonus;
    const totalPaid = acc.totalPaid;
    const balanceRemaining = Math.max(0, totalBonus - totalPaid);

    return {
      ...conn,
      plan_price: Number(conn.plan_price) || 0,
      connection_fee_percent: Number(conn.connection_fee_percent) || 0,
      connection_fee_amount: Number(conn.connection_fee_amount) || 0,
      total_bonus: totalBonus,
      total_paid: totalPaid,
      balance_remaining: balanceRemaining,
      connection_bonus_accrued: acc.connectionAccrued,
      maintenance_bonus_accrued: acc.maintenanceAccrued,
      has_connection_accrual: acc.hasConnectionAccrual,
      has_maintenance_accrual: acc.hasMaintenanceAccrual,
      manager_user: usersMap.get(conn.manager_id) || null,
      assigned_user: usersMap.get(conn.assigned_by) || null,
    };
  });

  return {
    connections: enriched,
    totalCount: count || 0,
    currentUserRole: profile.role as UserRole,
    currentUserId: profile.user_id,
  };
}

/**
 * Получение KPI-метрик по закреплениям
 */
export async function getConnectionsStats(accrualMonth?: string): Promise<ConnectionsStats> {
  const authCtx = await requireAuth().catch(() => null);
  if (!authCtx || !authCtx.can('connections.menu')) {
    return { total: 0, newThisMonth: 0, inMaintenance: 0, totalBonusAmount: 0 };
  }
  const { profile } = authCtx;

  let query = (createAdminClient() as any)
    .from('connections_with_accruals')
    .select('client_status, total_bonuses_accrued, accrual_month, manager_id');

  if (!authCtx.canViewAll('connections')) {
    query = query.eq('manager_id', profile.user_id);
  }

  if (accrualMonth && accrualMonth !== 'all') {
    query = query.eq('accrual_month', accrualMonth);
  }

  const { data, error } = await query;

  if (error || !data) {
    return { total: 0, newThisMonth: 0, inMaintenance: 0, totalBonusAmount: 0 };
  }

  let newThisMonth = 0;
  let inMaintenance = 0;
  let totalBonusAmount = 0;

  const currentMonth = currentMonthISO();

  for (const c of data) {
    if (c.client_status === 'новый' || c.accrual_month === currentMonth) {
      newThisMonth++;
    }
    if (c.client_status === 'сопровождение' || c.client_status === 'подключен') {
      inMaintenance++;
    }
    totalBonusAmount += Number((c as any).total_bonuses_accrued || 0);
  }

  return {
    total: data.length,
    newThisMonth,
    inMaintenance,
    totalBonusAmount: Math.round(totalBonusAmount * 100) / 100,
  };
}

/**
 * Изменение статуса сопровождения клиента (право «connections.edit»)
 */
export async function updateConnectionClientStatus(
  connectionId: string,
  newStatus: ClientLifecycleStatus
): Promise<{ success: boolean; error?: string }> {
  let ctx;
  try {
    ctx = await requirePermission('connections.edit');
  } catch (err: any) {
    return { success: false, error: err?.message || 'Пользователь не аутентифицирован' };
  }

  const supabase = createAdminClient();

  const { data: conn, error: connErr } = await supabase
    .from('connections')
    .select('connection_id, manager_id')
    .eq('connection_id', connectionId)
    .maybeSingle();

  if (connErr || !conn) {
    return { success: false, error: 'Подключение не найдено' };
  }
  if (!isConnectionInScope(ctx, conn)) {
    return { success: false, error: 'Подключение вне вашей области видимости' };
  }

  const { error } = await supabase
    .from('connections')
    .update({ client_status: newStatus })
    .eq('connection_id', connectionId);

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath('/connections');
  return { success: true };
}

/**
 * Получение списка расчетных месяцев (в области видимости подключений)
 */
export async function getAccrualMonthsList(): Promise<string[]> {
  const currentMonth = currentMonthISO();
  const months = new Set<string>([currentMonth]);

  const ctx = await requirePermission('connections.menu').catch(() => null);
  if (!ctx) return Array.from(months);

  let query = createAdminClient()
    .from('connections')
    .select('accrual_month')
    .order('accrual_month', { ascending: false });

  if (!ctx.canViewAll('connections')) {
    query = query.eq('manager_id', ctx.profile.user_id);
  }

  const { data } = await query;

  if (data) {
    data.forEach((row) => {
      if (row.accrual_month) months.add(row.accrual_month);
    });
  }

  return Array.from(months).sort().reverse();
}

/**
 * Получение активных тарифов для выбора в подключении
 */
export async function getActivePlansList(): Promise<
  { plan_id: string; plan_name: string; price: number }[]
> {
  const ctx = await requirePermission('connections.menu').catch(() => null);
  if (!ctx) return [];

  const { data } = await createAdminClient()
    .from('plans')
    .select('plan_id, plan_name, price')
    .eq('is_active', true)
    .order('price', { ascending: true });

  return (data || []).map((d) => ({
    plan_id: d.plan_id,
    plan_name: d.plan_name,
    price: Number(d.price),
  }));
}

/**
 * Изменение тарифа и стоимости на подключении (право «connections.edit»)
 * Не изменяет самого продавца в sellers, пересчитывает connection_fee_amount
 */
export async function updateConnectionTariffAndPrice(
  connectionId: string,
  params: {
    plan_id: string | null;
    plan_price: number;
  }
): Promise<{ success: boolean; error?: string; recalculatedBonus?: number }> {
  try {
    const ctx = await requirePermission('connections.edit');
    const supabase = createAdminClient();

    const { data: conn, error: connErr } = await supabase
      .from('connections')
      .select('*')
      .eq('connection_id', connectionId)
      .maybeSingle();

    if (connErr) return { success: false, error: connErr.message };
    if (!conn) return { success: false, error: 'Подключение не найдено' };
    if (!isConnectionInScope(ctx, conn)) {
      return { success: false, error: 'Подключение вне вашей области видимости' };
    }

    // Выплаченный бонус не пересчитывается (061)
    const paid = await connectionsWithPayouts([connectionId]);
    if (!paid.success) return { success: false, error: paid.error };
    if (paid.ids.size > 0) {
      return {
        success: false,
        error: 'По подключению уже есть выплаты сотрудникам — сменить тариф и сумму бонуса нельзя. Сначала отмените выплату в «Операциях по ЗП».',
      };
    }

    const roundedPrice = Math.round(Number(params.plan_price) * 100) / 100;
    const feePercent = Number(conn.connection_fee_percent) || DEFAULT_CONNECTION_PERCENT;
    const recalculatedBonus = Math.round(((roundedPrice * feePercent) / 100) * 100) / 100;

    const { error: updateError } = await supabase
      .from('connections')
      .update({
        plan_id: params.plan_id || null,
        plan_price: roundedPrice,
        connection_fee_percent: feePercent,
        connection_fee_amount: recalculatedBonus,
        connection_fee: recalculatedBonus,
      })
      .eq('connection_id', connectionId);

    if (updateError) {
      return { success: false, error: updateError.message };
    }

    // Доли участников по новой сумме бонуса (обе таблицы начислений)
    const { error: resyncErr } = await (supabase.rpc as any)('connection_resync_connection_accruals', {
      p_connection_id: connectionId,
    });
    if (resyncErr) return { success: false, error: `Тариф сохранен, но доли бонуса не пересчитаны: ${resyncErr.message}` };

    revalidatePath('/connections');
    revalidatePath('/payouts');
    return { success: true, recalculatedBonus };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка обновления тарифа' };
  }
}

/**
 * Получение истории действия цен тарифа по датам (plan_prices)
 */
export async function getPlanPriceHistory(planId: string): Promise<
  { price_id: string; plan_id: string; price: number; effective_from: string; created_at: string }[]
> {
  const ctx = await requirePermission('connections.menu').catch(() => null);
  if (!ctx) return [];

  const { data, error } = await createAdminClient()
    .from('plan_prices')
    .select('*')
    .eq('plan_id', planId)
    .order('effective_from', { ascending: false });

  if (error || !data) return [];
  return data.map((d) => ({
    price_id: d.price_id,
    plan_id: d.plan_id,
    price: Number(d.price),
    effective_from: d.effective_from,
    created_at: d.created_at,
  }));
}

/**
 * Получение цены тарифа и ставки сотрудника на определенную дату подключения
 * Используется для динамического предпросмотра при смене даты задним числом
 */
export async function getPlanPriceAndRateOnDate(params: {
  plan_id: string;
  manager_id: string;
  date: string; // YYYY-MM-DD
}): Promise<{
  price: number;
  connection_fee_percent: number;
  connection_fee_amount: number;
  maintenance_percent: number;
  maintenance_amount: number;
}> {
  const ctx = await requirePermission('connections.menu');
  // Ставка чужого сотрудника — только тому, кто правит подключения или ставки
  if (
    params.manager_id &&
    params.manager_id !== ctx.profile.user_id &&
    !ctx.can('connections.edit') &&
    !ctx.can('rates.manage')
  ) {
    throw new Error('Недостаточно прав: ставки других сотрудников видит только тот, кто правит подключения или ставки');
  }
  // RPC get_plan_price_on_date / get_employee_rate_on_month не зависят от auth.uid() — сервисный клиент
  const supabase = createAdminClient();
  const pDate = params.date.substring(0, 10);
  const pMonth = params.date.substring(0, 7);

  let price = 0;
  if (params.plan_id) {
    const { data: rpcPrice } = await supabase.rpc('get_plan_price_on_date', {
      p_plan_id: params.plan_id,
      p_date: pDate,
    });
    if (rpcPrice !== null && rpcPrice !== undefined && Number(rpcPrice) > 0) {
      price = Number(rpcPrice);
    } else {
      const { data: planData } = await supabase
        .from('plans')
        .select('price')
        .eq('plan_id', params.plan_id)
        .maybeSingle();
      if (planData) price = Number(planData.price);
    }
  }

  let connectionFeePercent = DEFAULT_CONNECTION_PERCENT;
  let maintenancePercent = DEFAULT_MAINTENANCE_PERCENT;
  if (params.manager_id) {
    const { data: rpcRate } = await supabase.rpc('get_employee_rate_on_month', {
      p_user_id: params.manager_id,
      p_month: pMonth,
    });
    ({ connectionPercent: connectionFeePercent, maintenancePercent } = rateFromRpc(rpcRate));
  }

  const connectionFeeAmount = Math.round(((price * connectionFeePercent) / 100) * 100) / 100;
  const maintenanceAmount = Math.round(((price * maintenancePercent) / 100) * 100) / 100;

  return {
    price,
    connection_fee_percent: connectionFeePercent,
    connection_fee_amount: connectionFeeAmount,
    maintenance_percent: maintenancePercent,
    maintenance_amount: maintenanceAmount,
  };
}

/** Ставка сотрудника по умолчанию, если в «Ставках» нет записи на месяц */
const DEFAULT_CONNECTION_PERCENT = 30;
const DEFAULT_MAINTENANCE_PERCENT = 10;

/** Ставка из get_employee_rate_on_month: функция возвращает набор строк (массив), берется первая */
function rateFromRpc(rpcRate: unknown): { connectionPercent: number; maintenancePercent: number } {
  const row = (Array.isArray(rpcRate) ? rpcRate[0] : rpcRate) as
    | { connection_percent?: number | null; maintenance_percent?: number | null }
    | null
    | undefined;
  return {
    connectionPercent: Number(row?.connection_percent) || DEFAULT_CONNECTION_PERCENT,
    maintenancePercent: Number(row?.maintenance_percent) || DEFAULT_MAINTENANCE_PERCENT,
  };
}

/** Следующий месяц после «ГГГГ-ММ» */
function monthAfter(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * Обновление подключения задним числом с пересчетом (право «connections.edit»): цена тарифа на дату
 * подключения, ставка консультанта на месяц подключения, сумма бонуса и сопровождения в подключении.
 * Начисление за подключение переносится в новый месяц, доли участников пересчитывает БД
 * (connection_resync_connection_accruals). С выплатами по подключению — отказ (061).
 */
export async function updateConnectionRetroactive(params: {
  connection_id: string;
  assigned_at: string; // YYYY-MM-DD
  plan_id: string | null;
  plan_price?: number;
}): Promise<{
  success: boolean;
  error?: string;
  recalculatedBonus?: number;
  accrual_month?: string;
  plan_price?: number;
  connection_fee_percent?: number;
}> {
  try {
    const ctx = await requirePermission('connections.edit');
    const supabase = createAdminClient();

    const { data: conn, error: connErr } = await supabase
      .from('connections')
      .select('*')
      .eq('connection_id', params.connection_id)
      .maybeSingle();

    if (connErr) return { success: false, error: connErr.message };
    if (!conn) return { success: false, error: 'Подключение не найдено' };
    if (!isConnectionInScope(ctx, conn)) {
      return { success: false, error: 'Подключение вне вашей области видимости' };
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(params.assigned_at.substring(0, 10))) {
      return { success: false, error: 'Укажите дату подключения в формате ГГГГ-ММ-ДД' };
    }

    // Выплаченный бонус не пересчитывается: сумма и месяц уже ушли в выплату
    const paid = await connectionsWithPayouts([params.connection_id]);
    if (!paid.success) return { success: false, error: paid.error };
    if (paid.ids.size > 0) {
      return {
        success: false,
        error: 'По подключению уже есть выплаты сотрудникам — пересчитать его задним числом нельзя. Сначала отмените выплату в «Операциях по ЗП».',
      };
    }

    const pDate = params.assigned_at.substring(0, 10);
    const newAccrualMonth = pDate.substring(0, 7);
    const newAssignedAt = `${pDate}T12:00:00.000Z`;
    const targetPlanId = params.plan_id !== undefined ? params.plan_id : conn.plan_id;

    // Стоимость тарифа на дату подключения
    let targetPrice = Number(params.plan_price) || 0;
    if (!targetPrice && targetPlanId) {
      const { data: rpcPrice } = await supabase.rpc('get_plan_price_on_date', {
        p_plan_id: targetPlanId,
        p_date: pDate,
      });
      if (rpcPrice && Number(rpcPrice) > 0) {
        targetPrice = Number(rpcPrice);
      } else {
        const { data: planData } = await supabase
          .from('plans')
          .select('price')
          .eq('plan_id', targetPlanId)
          .maybeSingle();
        if (planData) targetPrice = Number(planData.price);
      }
    }

    // Ставка консультанта на месяц подключения
    let feePercent = DEFAULT_CONNECTION_PERCENT;
    let maintPercent = DEFAULT_MAINTENANCE_PERCENT;
    if (conn.manager_id) {
      const { data: rpcRate, error: rateErr } = await supabase.rpc('get_employee_rate_on_month', {
        p_user_id: conn.manager_id,
        p_month: newAccrualMonth,
      });
      if (rateErr) return { success: false, error: `Не удалось получить ставку сотрудника: ${rateErr.message}` };
      ({ connectionPercent: feePercent, maintenancePercent: maintPercent } = rateFromRpc(rpcRate));
    }

    const recalculatedBonus = Math.round(((targetPrice * feePercent) / 100) * 100) / 100;
    const recalculatedMaint = Math.round(((targetPrice * maintPercent) / 100) * 100) / 100;

    // 1. Начисление за подключение — в новый месяц. Порядок «подключение раньше сопровождения» проверяет
    //    триггер БД: при нарушении ничего не меняется. Реестр подключений обновит синхронизация (061).
    const { error: moveErr } = await supabase
      .from('employee_payouts')
      .update({ settlement_month: newAccrualMonth, accrual_month: newAccrualMonth } as any)
      .eq('connection_id', params.connection_id)
      .eq('operation_type', 'accrual_connection')
      .eq('operation_sign', '+');
    if (moveErr) return { success: false, error: moveErr.message };

    // 2. Подключение: дата, тариф, ставка и суммы (бонус — connection_fee, по нему считаются доли)
    const { error: updateError } = await supabase
      .from('connections')
      .update({
        assigned_at: newAssignedAt,
        accrual_month: newAccrualMonth,
        maintenance_month_start: monthAfter(newAccrualMonth),
        plan_id: targetPlanId,
        plan_price: targetPrice,
        connection_fee_percent: feePercent,
        connection_fee_amount: recalculatedBonus,
        connection_fee: recalculatedBonus,
        maintenance_fee_monthly: recalculatedMaint,
      })
      .eq('connection_id', params.connection_id);
    if (updateError) return { success: false, error: updateError.message };

    // 3. Доли участников по новой сумме (обе таблицы начислений)
    const { error: resyncErr } = await (supabase.rpc as any)('connection_resync_connection_accruals', {
      p_connection_id: params.connection_id,
    });
    if (resyncErr) return { success: false, error: `Подключение обновлено, но доли бонуса не пересчитаны: ${resyncErr.message}` };

    revalidatePath('/connections');
    revalidatePath('/payouts');
    revalidatePath('/analytics');
    revalidatePath('/');

    return {
      success: true,
      recalculatedBonus,
      accrual_month: newAccrualMonth,
      plan_price: targetPrice,
      connection_fee_percent: feePercent,
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка обновления подключения' };
  }
}
