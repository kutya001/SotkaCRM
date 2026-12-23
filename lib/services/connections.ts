import { createAdminClient } from '@/lib/supabase/admin';
import { schemaMismatchMessage } from '@/lib/supabase/missing';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import type { AuthContext } from '@/lib/auth/check-role';
import type { ConnectionConfirmationStatus, Json } from '@/types/database.types';
import { addMonthsISO, currentMonthISO, todayISODate } from '@/lib/utils/format';
import { isPaidPlan } from '@/lib/payroll/paid-plan';
import { rateFromRpc } from '@/lib/payroll/rates';
import { planMaintenance, uniqueIds as uniq, type MaintenanceAssignmentInput, type MaintenanceRow } from '@/lib/connections/maintenance-plan';

export type { MaintenanceAssignmentInput };

/**
 * Подключения продавцов к консультантам: назначение консультанта и подтверждение администратором.
 *
 * Записи в sellers/connections разрешены RLS только администратору, поэтому сервис пишет
 * сервисным клиентом после проверки прав вызывающим маршрутом.
 *
 * Правило 037: подключение консультанта («Взять себе», привязка лида) создается со статусом
 * pending; начисление за подключение (триггер 035) и уведомления (036) срабатывают при
 * подтверждении администратором.
 *
 * Запись (074): сервис проверяет права и считает план, а пишет одна SQL-функция crm_* на операцию —
 * сбой на любом шаге отменяет ее целиком. Не добавляйте вторую запись рядом с вызовом: расширяйте функцию.
 */

export type ServiceError = { success: false; error: string; code: string; status: number };
export type ServiceResult<T> = ({ success: true } & T) | ServiceError;

const fail = (error: string, code: string, status = 400): ServiceError => ({ success: false, error, code, status });

const RPC_ERROR_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_LINKED: 400,
  VALIDATION_ERROR: 422,
  CONFIRMED_ADMIN_ONLY: 403,
  NOT_PENDING: 409,
  HAS_PAYOUTS: 409,
  SELLER_ALREADY_TAKEN: 409,
  CONNECTION_CHANGED: 409,
  LEAD_LINK_FAILED: 409,
  PAID_ACCRUAL_LOCKED: 409,
};

/** Отказ SQL-функции подключений (074): текст — из исключения, код — из HINT; остальное — сбой базы */
export function connectionRpcError(error: { message: string; code?: string; hint?: string | null }): ServiceError {
  const status = error.hint ? RPC_ERROR_STATUS[error.hint] : undefined;
  if (error.hint && status) return fail(error.message, error.hint, status);
  console.error('[connections] Ошибка базы:', error);
  // Второе подключение продавца (uq_connections_seller_phone): его одновременно создал другой сотрудник
  if (error.code === '23505') return fail('У продавца уже есть подключение. Обновите страницу.', 'CONNECTION_CHANGED', 409);
  return fail(schemaMismatchMessage(error) || error.message, 'DB_ERROR', 500);
}

/** Инициатор операции: достаточно user_id (права проверяет вызывающий маршрут через requirePermission) */
type Actor = Pick<AuthContext['profile'], 'user_id'> & Partial<Pick<AuthContext['profile'], 'role'>>;

/**
 * Подключения, где сотрудник участвует помимо основного (connection_participants, 043)
 * или назначен на сопровождение хотя бы одного месяца (042).
 */
export async function maintenanceConnectionIdsFor(userId: string): Promise<string[]> {
  const admin = createAdminClient();
  const [{ data: maint }, { data: parts }] = await Promise.all([
    admin.from('connection_maintenance_assignments').select('connection_id').eq('user_id', userId),
    admin.from('connection_participants').select('connection_id').eq('user_id', userId),
  ]);
  return Array.from(new Set([...(maint || []), ...(parts || [])].map((r) => r.connection_id)));
}

/** Все участники подключения: основной (manager_id) первым, далее по порядку добавления (043) */
export async function loadParticipants(
  connectionIds: string[]
): Promise<Map<string, MaintenanceAssignmentView['user'][]>> {
  const result = new Map<string, MaintenanceAssignmentView['user'][]>();
  if (connectionIds.length === 0) return result;
  const admin = createAdminClient();
  const [{ data: conns }, { data: rows }] = await Promise.all([
    admin.from('connections').select('connection_id, manager_id').in('connection_id', connectionIds),
    admin
      .from('connection_participants')
      .select('connection_id, user_id, added_at')
      .in('connection_id', connectionIds)
      .order('added_at', { ascending: true }),
  ]);
  const idsByConn = new Map<string, string[]>();
  for (const c of conns || []) idsByConn.set(c.connection_id, c.manager_id ? [c.manager_id] : []);
  for (const r of rows || []) {
    const arr = idsByConn.get(r.connection_id) || [];
    if (!arr.includes(r.user_id)) arr.push(r.user_id);
    idsByConn.set(r.connection_id, arr);
  }
  const userIds = Array.from(new Set(Array.from(idsByConn.values()).flat()));
  const users = new Map<string, MaintenanceAssignmentView['user']>();
  if (userIds.length > 0) {
    const { data: us } = await admin.from('users').select('user_id, full_name, role, login, color').in('user_id', userIds);
    (us || []).forEach((u) => users.set(u.user_id, { ...u, color: u.color ?? null }));
  }
  for (const [cid, ids] of idsByConn) {
    result.set(
      cid,
      ids.map((id) => users.get(id) || { user_id: id, full_name: 'Сотрудник', role: '', login: '', color: null })
    );
  }
  return result;
}

/** Идентификаторы участников подключения (основной первым) */
export async function participantIdsOf(connectionId: string): Promise<string[]> {
  const map = await loadParticipants([connectionId]);
  return (map.get(connectionId) || []).map((u) => u!.user_id);
}

/**
 * Область видимости подключения: без «connections.view_all» — свои (подключил, manager_id = я)
 * и те, где я назначен на сопровождение (список передается вызывающим кодом).
 */
export function isConnectionInScope(
  ctx: { canViewAll: (module: string) => boolean; profile: { user_id: string } },
  conn: { connection_id?: string; manager_id: string | null },
  maintenanceConnectionIds?: Iterable<string>
): boolean {
  if (ctx.canViewAll('connections') || conn.manager_id === ctx.profile.user_id) return true;
  if (!conn.connection_id || !maintenanceConnectionIds) return false;
  for (const id of maintenanceConnectionIds) if (id === conn.connection_id) return true;
  return false;
}

/** PostgREST-фильтр .or() области видимости сотрудника без «connections.view_all» */
export async function connectionOwnScopeFilter(userId: string): Promise<string> {
  const ids = await maintenanceConnectionIdsFor(userId);
  return ids.length > 0 ? `manager_id.eq.${userId},connection_id.in.(${ids.join(',')})` : `manager_id.eq.${userId}`;
}

export interface MaintenanceAssignmentView {
  month_index: number;
  user_id: string;
  status: 'planned' | 'accrued';
  accrued_month: string | null;
  assigned_at: string;
  user: { user_id: string; full_name: string; role: string; login: string; color: string | null } | null;
}

/** Назначения сопровождения по месяцам для набора подключений (с данными сотрудников) */
export async function loadMaintenanceAssignments(
  connectionIds: string[]
): Promise<Map<string, MaintenanceAssignmentView[]>> {
  const result = new Map<string, MaintenanceAssignmentView[]>();
  if (connectionIds.length === 0) return result;
  const admin = createAdminClient();
  const { data: rows } = await admin
    .from('connection_maintenance_assignments')
    .select('connection_id, month_index, user_id, status, accrued_month, assigned_at')
    .in('connection_id', connectionIds)
    .order('month_index', { ascending: true });
  const list = rows || [];
  const userIds = Array.from(new Set(list.map((r) => r.user_id)));
  const users = new Map<string, MaintenanceAssignmentView['user']>();
  if (userIds.length > 0) {
    const { data: us } = await admin.from('users').select('user_id, full_name, role, login, color').in('user_id', userIds);
    (us || []).forEach((u) => users.set(u.user_id, { ...u, color: u.color ?? null }));
  }
  for (const r of list) {
    const arr = result.get(r.connection_id) || [];
    arr.push({
      month_index: r.month_index,
      user_id: r.user_id,
      status: r.status,
      accrued_month: r.accrued_month,
      assigned_at: r.assigned_at,
      user: users.get(r.user_id) || null,
    });
    result.set(r.connection_id, arr);
  }
  return result;
}

interface StaffParams {
  connectionId: string;
  /** Полный состав участников: первый — основной (подключивший, manager_id). Назначение подтверждает подключение */
  participants?: string[];
  /** Сопровождающие по месяцам */
  maintenance?: MaintenanceAssignmentInput[];
  actor: Actor;
  /**
   * admin — право connections.edit (любые изменения);
   * participant — участник подключения: может только исключать (себя или коллег) из участников и из месяцев сопровождения
   */
  mode: 'admin' | 'participant';
  /** В режиме admin назначение участников подтверждает подключение (по умолчанию); false — не трогать статус */
  allowConfirm?: boolean;
}

export interface StaffResult {
  connectionId: string;
  participantsChanged: boolean;
  managerChanged: boolean;
  confirmed: boolean;
  maintenanceUpdated: number;
  skipped: string[];
}

/**
 * Сотрудники подключения (042/043): участники (бонус за подключение делится поровну; смена состава
 * пересчитывает неоплаченные доли триггером БД) и сопровождающие по месяцам (доли при начислении).
 * Назначение участников администратором подтверждает подключение. Сопровождение подтверждается
 * только при начислении за месяц; уже начисленные месяцы не меняются.
 */
/** 3.1Б: участник исключает коллег только до подтверждения */
export const PARTICIPANT_CONFIRMED_LOCK =
  'Подключение подтверждено: состав участников и сопровождение меняет администратор';

export async function assignConnectionStaff(params: StaffParams): Promise<ServiceResult<StaffResult>> {
  const { connectionId, maintenance = [], actor, mode, allowConfirm = true } = params;
  const admin = createAdminClient();

  const { data: conn, error: connErr } = await admin
    .from('connections')
    .select('connection_id, seller_phone, manager_id, confirmation_status, maintenance_months_total, maintenance_months_limit')
    .eq('connection_id', connectionId)
    .maybeSingle();
  if (connErr) return fail(connErr.message, 'DB_ERROR', 500);
  if (!conn) return fail('Подключение не найдено', 'NOT_FOUND', 404);

  const currentParticipants = await participantIdsOf(connectionId);
  if (mode === 'participant' && !currentParticipants.includes(actor.user_id)) {
    return fail('Изменять состав могут только участники этого подключения', 'FORBIDDEN', 403);
  }

  const requested = params.participants ? uniq(params.participants) : undefined;
  if (requested && requested.length === 0) return fail('В подключении должен остаться хотя бы один участник', 'VALIDATION_ERROR', 422);
  if (requested && requested.length > 3) return fail('В подключении может быть не более трех участников', 'VALIDATION_ERROR', 422);

  // Участник может только исключать: новый состав — подмножество текущего
  if (mode === 'participant' && requested) {
    const added = requested.filter((id) => !currentParticipants.includes(id));
    if (added.length > 0) return fail('Участник может только исключать из подключения, добавляет администратор', 'FORBIDDEN', 403);
  }

  // Состав с выплаченной долей не меняется (061): доли пересчитались бы, а выплата уже прошла.
  // Проверка до первой записи — иначе часть изменений (консультант продавца) осталась бы без остального.
  const compositionChanges =
    !!requested &&
    (requested[0] !== conn.manager_id ||
      requested.length !== currentParticipants.length ||
      requested.some((id) => !currentParticipants.includes(id)));
  // После подтверждения участник состав и сопровождение не меняет — только администратор
  if (mode === 'participant' && conn.confirmation_status === 'confirmed' && (compositionChanges || maintenance.length > 0)) {
    return fail(PARTICIPANT_CONFIRMED_LOCK, 'FORBIDDEN', 403);
  }
  if (compositionChanges) {
    const blocked = await paidPayoutsBlock([connectionId], 'изменить состав участников');
    if (blocked) return blocked;
  }

  const userIds = uniq([...(requested || []), ...maintenance.flatMap((m) => m.user_ids || [])]);
  if (userIds.length > 0) {
    const { data: users } = await admin.from('users').select('user_id, is_active').in('user_id', userIds);
    const active = new Set((users || []).filter((u) => u.is_active).map((u) => u.user_id));
    if (userIds.some((id) => !active.has(id))) return fail('Сотрудник не найден или отключен', 'USER_NOT_FOUND', 404);
  }

  const { data: rows, error: rowsErr } = await admin
    .from('connection_maintenance_assignments')
    .select('month_index, user_id, status')
    .eq('connection_id', connectionId);
  if (rowsErr) return fail(rowsErr.message, 'DB_ERROR', 500);
  const { writes, skipped } = planMaintenance({
    monthsTotal: maintenanceMonths(conn),
    rows: (rows || []) as MaintenanceRow[],
    previousParticipants: currentParticipants,
    // Состав прежний и месяцы заданы явно — остальные месяцы не трогаем
    participants: compositionChanges || maintenance.length === 0 ? requested : undefined,
    maintenance,
    mode,
  });
  const confirmed = !!requested && mode === 'admin' && allowConfirm && conn.confirmation_status !== 'confirmed';

  if (compositionChanges || confirmed || writes.length > 0) {
    const { error } = await admin.rpc('crm_save_connection_staff', {
      p_connection_id: connectionId,
      p_actor: actor.user_id,
      p_participants: compositionChanges || confirmed ? requested : null,
      p_confirm: confirmed,
      p_maintenance: writes as unknown as Json,
      p_expected_participants: currentParticipants,
      p_expected_status: conn.confirmation_status,
    });
    if (error) return connectionRpcError(error);
  }

  scheduleTelegramDispatch();
  return {
    success: true,
    connectionId,
    participantsChanged: compositionChanges,
    managerChanged: !!requested && requested[0] !== conn.manager_id,
    confirmed,
    maintenanceUpdated: writes.length,
    skipped,
  };
}

/** Срок сопровождения подключения в месяцах */
const maintenanceMonths = (c: { maintenance_months_total: number | null; maintenance_months_limit: number | null }) =>
  Math.max(1, Number(c.maintenance_months_total || c.maintenance_months_limit || 2));

/**
 * Удаление подключения (одиночное и массовое): консультант у продавца снимается, назначения
 * сопровождения, участники и начисления по подключению удаляются из обоих регистров.
 * Область видимости и право connections.delete проверяет вызывающий маршрут.
 */
export async function deleteConnection(connectionId: string): Promise<ServiceResult<{ deletedId: string; sellerPhone: string | null }>> {
  const admin = createAdminClient();
  const { data: conn, error: getErr } = await admin
    .from('connections')
    .select('connection_id, seller_phone, manager_id')
    .eq('connection_id', connectionId)
    .maybeSingle();
  if (getErr) return fail(getErr.message, 'DB_ERROR', 500);
  if (!conn) return fail('Подключение не найдено', 'NOT_FOUND', 404);

  // Выплаченные начисления не стираются: иначе баланс сотрудника уходит в минус, а журнал ЗП не сходится
  const blocked = await paidPayoutsBlock([connectionId]);
  if (blocked) return blocked;

  const { error } = await admin.rpc('crm_delete_seller_connection', {
    p_seller_phone: conn.seller_phone,
    p_connection_id: connectionId,
  });
  if (error) return connectionRpcError(error);

  scheduleTelegramDispatch();
  return { success: true, deletedId: connectionId, sellerPhone: conn.seller_phone };
}

/**
 * Подключения из списка, по которым есть выплаты сотрудникам (061): начисление считается выплаченным,
 * если отмечено явно или покрыто выплатами и авансами сотрудника по порядку начислений.
 */
export async function connectionsWithPayouts(connectionIds: string[]): Promise<ServiceResult<{ ids: Set<string> }>> {
  if (connectionIds.length === 0) return { success: true, ids: new Set() };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('connections_with_paid_accruals', { p_connection_ids: connectionIds });
  if (error) return fail(`Не удалось проверить выплаты по подключению: ${error.message}`, 'DB_ERROR', 500);
  return { success: true, ids: new Set((data || []) as string[]) };
}

/** Отказ, если по подключениям уже есть выплаты сотрудникам: «что нельзя сделать» — в начале фразы */
async function paidPayoutsBlock(connectionIds: string[], action = 'удалить'): Promise<ServiceError | null> {
  const paid = await connectionsWithPayouts(connectionIds);
  if (!paid.success) return paid;
  if (paid.ids.size === 0) return null;
  return fail(
    `По подключению уже есть выплаты сотрудникам — ${action} нельзя. Сначала отмените выплату в «Операциях по ЗП».`,
    'HAS_PAYOUTS',
    409
  );
}

/**
 * Снятие консультанта: подключение продавца удаляется вместе с начислениями в обоих регистрах, привязанный
 * лид — в «Назначен». По подключению есть выплаты — отказ, ничего не меняется.
 */
async function releaseSeller(sellerPhone: string): Promise<ServiceResult<object>> {
  const admin = createAdminClient();
  const { data: conns, error } = await admin.from('connections').select('connection_id').eq('seller_phone', sellerPhone);
  if (error) return fail(error.message, 'DB_ERROR', 500);
  const blocked = await paidPayoutsBlock((conns || []).map((c) => c.connection_id), 'снять консультанта');
  if (blocked) return blocked;
  const { error: rpcErr } = await admin.rpc('crm_delete_seller_connection', { p_seller_phone: sellerPhone });
  if (rpcErr) return connectionRpcError(rpcErr);
  return { success: true };
}

/**
 * Окончательное удаление продавца: подключение, начисления и привязку лида снимают триггеры той же командой
 * (trg_seller_cascade_cleanup). По подключению есть выплаты — отказ, ничего не меняется.
 */
export async function deleteSeller(sellerPhone: string): Promise<ServiceResult<object>> {
  const admin = createAdminClient();
  const { data: conns, error } = await admin.from('connections').select('connection_id').eq('seller_phone', sellerPhone);
  if (error) return fail(error.message, 'DB_ERROR', 500);
  const blocked = await paidPayoutsBlock((conns || []).map((c) => c.connection_id));
  if (blocked) return blocked;
  const { error: delErr } = await admin.from('sellers').delete().eq('seller_phone', sellerPhone);
  if (delErr) return connectionRpcError(delErr);
  scheduleTelegramDispatch();
  return { success: true };
}

interface CreateSellerConnectionParams {
  sellerPhone: string;
  /** Полный состав участников; создающий сотрудник обязан быть в списке */
  participants: string[];
  maintenance?: MaintenanceAssignmentInput[];
  actor: Actor;
  /** Право подтверждать подключения: подключение создается сразу подтвержденным */
  canConfirm: boolean;
  /** Origin запроса — для одноразовой ссылки подтверждения в Telegram */
  appOrigin?: string | null;
  /** Основной участник (консультант продавца); по умолчанию — создающий сотрудник */
  primaryUserId?: string;
  /** Создающий сотрудник обязан быть участником (быстрое действие «Подключить…»); привязка лида — нет */
  requireActorParticipant?: boolean;
  /** Лид, который привязывается к продавцу вместе с созданием подключения (одной транзакцией) */
  leadId?: string;
}

/**
 * Подключение продавца сотрудником (быстрое действие в модуле «Продавцы», 043):
 * создающий — обязательный участник и основной (консультант продавца); можно добавить до двух коллег
 * и задать сопровождающих по месяцам (по умолчанию — все участники). Без права подтверждать —
 * подключение ожидает подтверждения администратора.
 */
export async function createSellerConnection(
  params: CreateSellerConnectionParams
): Promise<ServiceResult<{ connectionId: string; confirmationStatus: ConnectionConfirmationStatus; skipped: string[] }>> {
  const { sellerPhone, actor, canConfirm, maintenance = [], appOrigin, requireActorParticipant = true } = params;
  const primary = params.primaryUserId || actor.user_id;
  const participants = uniq([primary, ...params.participants]);
  if (requireActorParticipant && !participants.includes(actor.user_id)) {
    return fail('Вы должны быть участником создаваемого подключения', 'ACTOR_NOT_PARTICIPANT', 422);
  }
  if (participants.length > 3) return fail('В подключении может быть не более трех участников', 'VALIDATION_ERROR', 422);
  // Основной — консультант продавца (по умолчанию создающий сотрудник)
  const ordered = [primary, ...participants.filter((id) => id !== primary)];

  const created = await assignSellerToManager({
    sellerPhone,
    managerId: primary,
    participants: ordered,
    maintenance,
    actor,
    confirmation: canConfirm ? 'confirmed' : 'pending',
    expectUnassigned: true,
    requireApproved: true,
    leadId: params.leadId,
  });
  if (!created.success) return created;
  const { connectionId, confirmationStatus, skipped = [] } = created;
  if (!connectionId || !confirmationStatus) return fail('Подключение не создано', 'DB_ERROR', 500);

  // Ожидает подтверждения: запрос администраторам с составом участников и одноразовой ссылкой (044)
  if (confirmationStatus === 'pending') {
    const { notifyConnectionPendingToAdmins } = await import('@/lib/services/connection-notifications');
    await notifyConnectionPendingToAdmins({ connectionId, appOrigin }).catch((err) =>
      console.warn('[createSellerConnection] Уведомление администраторам не отправлено:', err)
    );
  }

  return { success: true, connectionId, confirmationStatus, skipped };
}

interface AssignParams {
  sellerPhone: string;
  managerId: string | null;
  actor: Actor;
  /** confirmed — назначение администратором; pending — консультант взял продавца сам */
  confirmation: Extract<ConnectionConfirmationStatus, 'confirmed' | 'pending'>;
  /** Состав нового подключения, первый — консультант; по умолчанию — только консультант */
  participants?: string[];
  /** Сопровождение по месяцам нового подключения (по умолчанию — все участники) */
  maintenance?: MaintenanceAssignmentInput[];
  /** Лид, который привязывается вместе с созданием подключения */
  leadId?: string;
  /** Продавец должен быть без консультанта (защита от гонки двух консультантов) */
  expectUnassigned?: boolean;
  /** Только одобренный модерацией продавец (самоназначение консультанта) */
  requireApproved?: boolean;
}

/**
 * Цена тарифа и ставка консультанта на текущую дату. Неизвестный или пробный тариф — цена 0:
 * бонус ждет платного тарифа (2-а), сумму при начислении все равно пересчитывает база (066).
 * null — ставку не удалось прочитать.
 */
async function resolvePlanPriceAndRate(
  admin: ReturnType<typeof createAdminClient>,
  planId: string | null,
  managerId: string
): Promise<{ planPrice: number; connectionPercent: number; maintenancePercent: number } | null> {
  let planPrice = 0;
  const today = todayISODate();
  const currentMonth = today.substring(0, 7);

  if (planId) {
    const { data: planData } = await admin.from('plans').select('plan_id, plan_name, price').eq('plan_id', planId).maybeSingle();
    if (isPaidPlan(planData)) {
      const { data: priceData } = await admin.rpc('get_plan_price_on_date', { p_plan_id: planId, p_date: today });
      planPrice = priceData && Number(priceData) > 0 ? Number(priceData) : Number(planData!.price);
    }
  }

  const { data: rpcRate, error: rateErr } = await admin.rpc('get_employee_rate_on_month', {
    p_user_id: managerId,
    p_month: currentMonth,
  });
  // Сбой — не «ставка не задана»: со значением по умолчанию сотрудник получил бы неверную сумму
  if (rateErr) {
    console.error('Ошибка чтения ставки сотрудника:', rateErr.message);
    return null;
  }
  const { connectionPercent, maintenancePercent } = rateFromRpc(rpcRate);

  return { planPrice, connectionPercent, maintenancePercent };
}

/**
 * Передача продавца с подтвержденным подключением другому консультанту (1-а): меняются консультант
 * в карточке продавца и сопровождение с текущего месяца. Бонус за подключение, участники, основной
 * участник, даты и подтверждение остаются; начисленные и прошедшие месяцы сопровождения не меняются,
 * поэтому выплаты передаче не мешают.
 */
async function transferConfirmedConnection(
  admin: ReturnType<typeof createAdminClient>,
  connection: {
    connection_id: string;
    accrual_month: string | null;
    maintenance_month_start: string | null;
    maintenance_months_total: number | null;
    maintenance_months_limit: number | null;
  },
  /** Консультант продавца, которого видел сервер: успели сменить — отказ */
  previousManagerId: string | null,
  managerId: string,
  actor: Actor
): Promise<ServiceResult<object>> {
  // Месяцы сопровождения с текущего (по Бишкеку) — новому консультанту
  const start = connection.maintenance_month_start || addMonthsISO(connection.accrual_month, 1);
  const total = maintenanceMonths(connection);
  const current = currentMonthISO();
  const maintenance: MaintenanceAssignmentInput[] = [];
  for (let i = 1; i <= total; i++) {
    const month = addMonthsISO(start, i - 1);
    if (!month || month >= current) maintenance.push({ month_index: i, user_ids: [managerId] });
  }
  // Начисленные месяцы функция пропускает
  const { error } = await admin.rpc('crm_transfer_seller', {
    p_connection_id: connection.connection_id,
    p_manager_id: managerId,
    p_actor: actor.user_id,
    p_maintenance: maintenance as unknown as Json,
    p_expected_manager: previousManagerId,
  });
  if (error) return connectionRpcError(error);

  scheduleTelegramDispatch();
  return { success: true };
}

/**
 * Назначение / снятие консультанта продавца с синхронизацией подключения.
 * При managerId = null подключение продавца удаляется (releaseSeller); если по нему уже есть
 * выплаты, снятие отклоняется до первой записи (061). Подтвержденное подключение при смене консультанта
 * не пересоздается — меняется только сопровождение (transferConfirmedConnection, 1-а).
 */
export async function assignSellerToManager(
  params: AssignParams
): Promise<ServiceResult<{ connectionId?: string; confirmationStatus?: ConnectionConfirmationStatus; skipped?: string[] }>> {
  const { sellerPhone, managerId, actor, confirmation, expectUnassigned = false, requireApproved = false, maintenance = [], leadId } = params;
  if (!sellerPhone) return fail('Не указан номер телефона продавца', 'MISSING_PHONE');

  const admin = createAdminClient();

  const { data: seller, error: sellerErr } = await admin
    .from('sellers')
    .select('seller_phone, seller_name, store, plan_id, manager_id, moderation, is_active')
    .eq('seller_phone', sellerPhone)
    .maybeSingle();
  if (sellerErr) return fail(sellerErr.message, 'DB_ERROR', 500);
  if (!seller) return fail('Продавец не найден', 'NOT_FOUND', 404);

  if (requireApproved && seller.moderation !== 'approved') {
    return fail('Взять можно только продавца, одобренного модерацией Sotka', 'SELLER_NOT_APPROVED', 409);
  }

  // Снятие консультанта; с выплатами — отказ, ничего не меняется
  if (!managerId) {
    const released = await releaseSeller(sellerPhone);
    if (!released.success) return released;
    scheduleTelegramDispatch();
    return { success: true };
  }

  // Самоназначение на занятого продавца: понятная причина раньше проверки выплат (гонку закрывает запись ниже)
  if (expectUnassigned && seller.manager_id) {
    return fail('У продавца уже есть консультант', 'SELLER_ALREADY_TAKEN', 409);
  }

  // Подключение продавца одно: существующее обновляется, иначе создается
  const { data: existing, error: existingErr } = await admin
    .from('connections')
    .select(
      'connection_id, manager_id, confirmation_status, accrual_month, maintenance_month_start, maintenance_months_total, maintenance_months_limit'
    )
    .eq('seller_phone', sellerPhone)
    .maybeSingle();
  if (existingErr) return fail(existingErr.message, 'DB_ERROR', 500);

  const team = uniq([managerId, ...(params.participants || [])]);
  const staffIds = uniq([...team, ...maintenance.flatMap((m) => m.user_ids || [])]);
  const { data: users, error: usersErr } = await admin.from('users').select('user_id, is_active').in('user_id', staffIds);
  if (usersErr) return fail(usersErr.message, 'DB_ERROR', 500);
  if ((users || []).filter((u) => u.is_active).length !== staffIds.length) {
    return fail('Сотрудник не найден или отключен', 'USER_NOT_FOUND', 404);
  }

  // Подтвержденное подключение при смене консультанта не пересоздается (1-а)
  if (existing && existing.confirmation_status === 'confirmed') {
    if (seller.manager_id === managerId) {
      return { success: true, connectionId: existing.connection_id, confirmationStatus: 'confirmed' };
    }
    const transferred = await transferConfirmedConnection(admin, existing, seller.manager_id, managerId, actor);
    if (!transferred.success) return transferred;
    return { success: true, connectionId: existing.connection_id, confirmationStatus: 'confirmed' };
  }

  // Ожидающее или отклоненное подключение с новым консультантом начинается заново
  // (с выплаченной долей — отказ до первой записи, 061)
  if (existing && existing.manager_id !== managerId) {
    const blocked = await paidPayoutsBlock([existing.connection_id], 'сменить консультанта');
    if (blocked) return blocked;
  }

  // Тариф и ставка на дату назначения; месяцы бонуса и сопровождения ставит база (по Бишкеку, 061)
  const rate = await resolvePlanPriceAndRate(admin, seller.plan_id, managerId);
  if (!rate) return fail('Не удалось получить ставку сотрудника. Повторите попытку.', 'DB_ERROR', 500);
  const { planPrice, connectionPercent, maintenancePercent } = rate;

  // Состав пишется у нового подключения, при новом консультанте и когда его задал сотрудник;
  // повторное назначение того же консультанта участников и сопровождение не трогает
  const managerChanged = !existing || existing.manager_id !== managerId;
  const participants = params.participants || managerChanged ? team : null;
  let writes: MaintenanceAssignmentInput[] = [];
  let skipped: string[] = [];
  if (participants) {
    let rows: MaintenanceRow[] = [];
    if (existing) {
      const { data, error: rowsErr } = await admin
        .from('connection_maintenance_assignments')
        .select('month_index, user_id, status')
        .eq('connection_id', existing.connection_id);
      if (rowsErr) return fail(rowsErr.message, 'DB_ERROR', 500);
      // Запланированное прежним консультантом снимается вместе с составом
      rows = (data || []).filter((r) => !managerChanged || r.status === 'accrued');
    }
    ({ writes, skipped } = planMaintenance({
      monthsTotal: existing ? maintenanceMonths(existing) : 2,
      rows,
      previousParticipants: existing && !managerChanged ? await participantIdsOf(existing.connection_id) : [managerId],
      participants,
      maintenance,
      mode: 'admin',
    }));
  }

  const { data: connectionId, error: connectErr } = await admin.rpc('crm_connect_seller', {
    p_seller_phone: sellerPhone,
    p_manager_id: managerId,
    p_actor: actor.user_id,
    p_terms: {
      plan_id: seller.plan_id,
      plan_price: planPrice,
      connection_percent: connectionPercent,
      connection_fee: Math.round(planPrice * connectionPercent) / 100,
      maintenance_fee: Math.round(planPrice * maintenancePercent) / 100,
    },
    p_participants: participants,
    p_maintenance: writes as unknown as Json,
    p_confirm: confirmation === 'confirmed',
    p_expect_unassigned: expectUnassigned,
    p_expected_connection_id: existing?.connection_id ?? null,
    p_lead_id: leadId ?? null,
  });
  if (connectErr) return connectionRpcError(connectErr);

  scheduleTelegramDispatch();
  return { success: true, connectionId: connectionId as string, confirmationStatus: confirmation, skipped };
}

interface ConfirmationParams {
  connectionId: string;
  action: 'confirm' | 'reject';
  reason?: string | null;
  actor: Actor;
}

/**
 * Подтверждение или отклонение подключения администратором.
 * confirm: только из pending → confirmed (начисление и уведомление — триггеры 035/036).
 * reject: pending → rejected с причиной; консультант у продавца снимается, привязанный лид
 * возвращается в «Назначен» (одной транзакцией — crm_reject_connection, 074).
 */
export async function setConnectionConfirmation(
  params: ConfirmationParams
): Promise<ServiceResult<{ connectionId: string; confirmationStatus: ConnectionConfirmationStatus; sellerPhone: string }>> {
  const { connectionId, action, actor } = params;
  const reason = (params.reason || '').trim();
  const admin = createAdminClient();

  const { data: conn, error: connErr } = await admin
    .from('connections')
    .select('connection_id, seller_phone, manager_id, confirmation_status')
    .eq('connection_id', connectionId)
    .maybeSingle();
  if (connErr) return fail(connErr.message, 'DB_ERROR', 500);
  if (!conn) return fail('Подключение не найдено', 'NOT_FOUND', 404);

  if (conn.confirmation_status !== 'pending') {
    return fail(
      conn.confirmation_status === 'confirmed'
        ? 'Подключение уже подтверждено'
        : 'Подключение уже отклонено — консультант может взять продавца заново',
      'NOT_PENDING',
      409
    );
  }

  if (action === 'confirm') {
    const { error } = await admin.rpc('crm_save_connection_staff', {
      p_connection_id: connectionId,
      p_actor: actor.user_id,
      p_confirm: true,
      p_expected_status: 'pending',
    });
    if (error) {
      const failure = connectionRpcError(error);
      // Параллельно подключение уже подтвердили или отклонили — эта операция не выполнена
      return failure.code === 'CONNECTION_CHANGED'
        ? fail('Подключение уже обработано другим сотрудником', 'NOT_PENDING', 409)
        : failure;
    }

    scheduleTelegramDispatch();
    return { success: true, connectionId, confirmationStatus: 'confirmed', sellerPhone: conn.seller_phone };
  }

  if (reason.length < 3) {
    return fail('Укажите причину отклонения (не менее 3 символов)', 'REJECTION_REASON_REQUIRED', 422);
  }

  const { error: rejectErr } = await admin.rpc('crm_reject_connection', {
    p_connection_id: connectionId,
    p_reason: reason,
    p_actor: actor.user_id,
  });
  if (rejectErr) return connectionRpcError(rejectErr);

  scheduleTelegramDispatch();
  return { success: true, connectionId, confirmationStatus: 'rejected', sellerPhone: conn.seller_phone };
}
