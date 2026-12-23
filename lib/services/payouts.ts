/** Журнал ЗП: список операций, создание, расчетный лист и массовые операции (маршруты /api/v1/payouts) */
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { scheduleTelegramDispatch } from '@/lib/telegram/outbox';
import { requirePermission } from '@/lib/auth/check-role';
import {
  PayoutSchema,
  PayoutsBatchSchema,
  type PayoutUpdateInput,
  PG_UUID_REGEX,
  type SalaryOperationType,
  type SalaryOperationSign,
} from '@/lib/validations';
import { roundMoney } from '@/lib/utils/money';
import { classifySalaryOperation, signOfKind, OPERATION_TYPES_BY_KIND, SETTLEMENT_MONTH_REGEX, type SalaryOperationKind } from '@/lib/payroll/classify';
import { computePayrollSheet } from '@/lib/payroll/server';
import type { UserRole, PayoutCategoryType } from '@/types/database.types';
import { todayISODate, currentMonthISO } from '@/lib/utils/format';

export interface PayoutItem {
  payout_id: string;
  user_id: string;
  employee_id?: string | null;
  accrual_month: string;
  settlement_month: string;
  actual_date: string;
  payout_date: string;
  amount: number;
  operation_sign: SalaryOperationSign;
  /** Вид операции: начисление / удержание / выплата */
  kind: SalaryOperationKind;
  operation_type: SalaryOperationType;
  payout_category?: PayoutCategoryType;
  payment_method: string | null;
  note?: string | null;
  comment: string | null;
  description?: string | null;
  connection_id?: string | null;
  seller_phone?: string | null;
  source_name?: string | null;
  store?: string | null;
  seller_name?: string | null;
  status?: string | null;
  created_by: string;
  created_at: string;
  connection?: {
    connection_id: string;
    seller_name?: string | null;
    store?: string | null;
    seller_phone?: string | null;
  } | null;
  recipient?: {
    user_id: string;
    full_name: string;
    role: string;
    login: string;
    color?: string;
  } | null;
  creator?: {
    user_id: string;
    full_name: string;
    role: string;
  } | null;
}

export interface GetPayoutsParams {
  page?: number;
  pageSize?: number;
  search?: string;
  accrualMonth?: string;
  category?: string;
  userId?: string;
  tab?: 'all' | 'accruals' | 'deductions' | 'payouts';
  operationType?: string;
  operationSign?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface PayoutsResponse {
  payouts: PayoutItem[];
  totalCount: number;
  currentUserRole?: UserRole;
  currentUserId?: string;
  error?: string;
}

export interface CreatePayoutInput {
  user_id: string;
  employee_id?: string | null;
  accrual_month?: string;
  settlement_month?: string;
  payout_date?: string;
  actual_date?: string;
  amount: number;
  operation_sign?: SalaryOperationSign;
  operation_type?: SalaryOperationType;
  payout_category?: PayoutCategoryType;
  payment_method?: string | null;
  comment?: string | null;
  note?: string | null;
  description?: string | null;
  connection_id?: string | null;
  seller_phone?: string | null;
  accrual_ids?: string[] | null;
}

/**
 * Получение реестра операций по ЗП с учетом прав (payouts.menu)
 * payouts.view_all: операции всех сотрудников (с фильтром по сотруднику по запросу)
 * иначе: строго свои строки (user_id = me или employee_id = me)
 */
export async function getPayouts(
  params: GetPayoutsParams = {}
): Promise<PayoutsResponse> {
  let ctx;
  try {
    ctx = await requirePermission('payouts.menu');
  } catch (err: any) {
    return { payouts: [], totalCount: 0, error: err?.message || 'Пользователь не аутентифицирован' };
  }
  const { profile } = ctx;
  const viewAll = ctx.canViewAll('payouts');
  // Права проверены выше; область видимости накладывается явно в коде
  const supabase = createAdminClient();

  const {
    page = 1,
    pageSize = 50,
    search = '',
    accrualMonth,
    category,
    userId,
    tab,
    operationType,
    operationSign,
    sortBy = 'actual_date',
    sortOrder = 'desc',
  } = params;

  let query = supabase
    .from('employee_payouts')
    .select(
      `
      *,
      connection:connections!employee_payouts_connection_id_fkey(connection_id, seller_name, store, seller_phone),
      recipient:users!employee_payouts_user_id_fkey(user_id, full_name, role, login, color),
      creator:users!employee_payouts_created_by_fkey(user_id, full_name, role)
    `,
      { count: 'exact' }
    );

  if (!viewAll) {
    query = query.or(`user_id.eq.${profile.user_id},employee_id.eq.${profile.user_id}`);
  } else if (userId && userId !== 'all') {
    query = query.or(`user_id.eq.${userId},employee_id.eq.${userId}`);
  }

  // Фильтр по месяцу начисления
  if (accrualMonth && accrualMonth !== 'all') {
    query = query.or(`settlement_month.eq.${accrualMonth},accrual_month.eq.${accrualMonth}`);
  }

  // Фильтр по табу реестра: Начисления / Удержания / Выплаты (выплата ЗП и аванс)
  if (tab === 'accruals') {
    query = query.in('operation_type', OPERATION_TYPES_BY_KIND.accrual);
  } else if (tab === 'deductions') {
    query = query.in('operation_type', OPERATION_TYPES_BY_KIND.deduction);
  } else if (tab === 'payouts') {
    query = query.in('operation_type', OPERATION_TYPES_BY_KIND.payout);
  }

  // Фильтр по категории
  if (category && category !== 'all') {
    query = query.eq('operation_type', category as any);
  }

  // Фильтр по виду операции
  if (operationType && operationType !== 'all') {
    query = query.eq('operation_type', operationType as any);
  }

  // Фильтр по знаку операции (+ или -)
  if (operationSign && operationSign !== 'all') {
    query = query.eq('operation_sign', operationSign as any);
  }

  // Сортировка
  const isAsc = sortOrder === 'asc';
  // Последние уровни — время записи и ключ: у операций одной даты порядок одинаков на всех страницах
  query = query
    .order(sortBy, { ascending: isAsc, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('payout_id');

  // Пагинация
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  // Реестры подключений и ЗП синхронизирует БД в обе стороны (061): чтение ничего не дописывает
  const { data, count, error } = await query;

  if (error) {
    console.error('Error fetching salary operations:', error);
    return {
      payouts: [],
      totalCount: 0,
      currentUserRole: profile.role as UserRole,
      currentUserId: profile.user_id,
      error: error.message,
    };
  }

  let filteredPayouts: PayoutItem[] = ((data as any[]) || []).map((p) => {
    // Знак — по виду операции, а не по полю operation_sign (DEFAULT '+' в БД)
    const kind = classifySalaryOperation(p);
    const rawSign: SalaryOperationSign = signOfKind(kind);

    const sourceName = p.connection?.store || p.connection?.seller_name || p.note;
    const store = p.connection?.store;
    const sellerName = p.connection?.seller_name;

    return {
      ...p,
      status: p.status || 'paid',
      employee_id: p.employee_id || p.user_id,
      settlement_month: p.settlement_month || p.accrual_month,
      actual_date: p.actual_date || p.payout_date || p.created_at?.slice(0, 10),
      operation_sign: rawSign,
      kind,
      operation_type: (p.operation_type as SalaryOperationType) || 'payout',
      note: p.note || p.comment || p.description,
      source_name: sourceName,
      store: store,
      seller_name: sellerName,
    };
  });

  // Клиентский поиск по сотруднику, примечанию, источнику или кошельку
  if (search.trim()) {
    const q = search.toLowerCase().trim();
    filteredPayouts = filteredPayouts.filter(
      (p) =>
        p.recipient?.full_name?.toLowerCase().includes(q) ||
        p.recipient?.login?.toLowerCase().includes(q) ||
        p.payment_method?.toLowerCase().includes(q) ||
        p.note?.toLowerCase().includes(q) ||
        p.comment?.toLowerCase().includes(q) ||
        p.source_name?.toLowerCase().includes(q) ||
        p.store?.toLowerCase().includes(q) ||
        p.seller_name?.toLowerCase().includes(q) ||
        p.seller_phone?.includes(q) ||
        p.connection_id?.includes(q)
    );
  }

  return {
    payouts: filteredPayouts,
    totalCount: count || filteredPayouts.length,
    currentUserRole: profile.role as UserRole,
    currentUserId: profile.user_id,
  };
}

/** Категория операции по ее виду (правила миграции 019) */
function categoryForOperationType(
  operationType: string,
  fallback?: PayoutCategoryType | null
): PayoutCategoryType {
  if (operationType === 'advance') return 'аванс';
  if (operationType === 'payout') return 'выплата зп';
  if (operationType === 'deduction' || operationType === 'fine') return 'удержание';
  if (operationType === 'salary_base' || operationType === 'accrual_maintenance') return 'прочие начисления';
  if (operationType === 'bonus_other' || operationType === 'accrual_connection') return 'бонус';
  return fallback || 'выплата зп';
}

/**
 * Создание операции по ЗП (начисление, удержание, штраф или выплата) — право payouts.create
 */
/** Текст отказа базы при записи операции: повтор начисления за месяц — по-русски, остальное — как есть */
function payoutWriteError(error: { code?: string; message: string }): string {
  return error.code === '23505' ? 'Такая операция у сотрудника за этот месяц уже есть' : error.message;
}

/**
 * Правка одной операции (право payouts.edit и поля проверяет маршрут). Расчетный месяц пишется в обе
 * колонки: по `accrual_month` считают часть отчетов, расхождение показало бы операцию в двух месяцах.
 * null — операции нет.
 */
export async function updatePayout(payoutId: string, changes: PayoutUpdateInput) {
  const patch: Record<string, unknown> = {};
  if (changes.amount !== undefined) patch.amount = roundMoney(changes.amount);
  if (changes.settlement_month) {
    patch.settlement_month = changes.settlement_month;
    patch.accrual_month = changes.settlement_month;
  }
  if (changes.actual_date) {
    patch.actual_date = changes.actual_date;
    patch.payout_date = changes.actual_date;
  }
  if (changes.note !== undefined) {
    const note = changes.note?.trim() || null;
    patch.note = note;
    patch.comment = note;
  }
  if (changes.status) patch.status = changes.status;

  const { data, error } = await createAdminClient()
    .from('employee_payouts')
    .update(patch as any)
    .eq('payout_id', payoutId)
    .select('*')
    .maybeSingle();
  if (error?.code === '23505') throw Object.assign(new Error(payoutWriteError(error)), { hint: 'DUPLICATE_ACCRUAL' });
  if (error) throw error;
  return data;
}

export async function createPayout(
  input: CreatePayoutInput
): Promise<{ success: boolean; error?: string; payout_id?: string }> {
  try {
    const { profile } = await requirePermission('payouts.create');

    const parsed = PayoutSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0].message };
    }

    const valid = parsed.data;
    const currentMonth = currentMonthISO();
    const today = todayISODate();

    const effMonth = valid.settlement_month || valid.accrual_month || currentMonth;
    const effDate = valid.actual_date || valid.payout_date || today;

    // Знак и категория определяются видом операции, а не присланным знаком
    const effSign: SalaryOperationSign = signOfKind(
      classifySalaryOperation({ operation_type: valid.operation_type })
    );
    const effCategory = categoryForOperationType(valid.operation_type || 'payout', valid.payout_category);

    const adminSupabase = createAdminClient();
    const operationType = valid.operation_type || 'payout';
    const paymentMethod = valid.payment_method ? valid.payment_method.trim() : null;
    const comment = (valid.note || valid.comment || valid.description || '').trim();
    const accrualIds = valid.accrual_ids && valid.accrual_ids.length > 0 ? valid.accrual_ids : undefined;

    // RPC доступна только service_role (миграция 029), право payouts.create проверено выше
    const { data, error } = await adminSupabase.rpc('process_employee_payout_atomic', {
      p_user_id: valid.user_id,
      p_accrual_month: effMonth,
      p_payout_date: effDate,
      p_amount: roundMoney(valid.amount),
      p_payout_category: effCategory,
      p_payment_method: paymentMethod,
      p_comment: comment,
      p_created_by: profile.user_id,
      p_operation_type: operationType,
      p_settlement_month: effMonth,
      p_accrual_ids: accrualIds,
      p_operation_sign: effSign,
      p_connection_id: valid.connection_id || undefined,
      p_seller_phone: valid.seller_phone || undefined,
    });

    // Версия с видом и знаком операции есть в БД всегда (019, обновлена в 061): ошибка — отказ, без обходных путей
    if (error) {
      console.error('Error creating salary operation atomically:', error);
      return { success: false, error: payoutWriteError(error) };
    }
    const payoutId: string | undefined = (data as any)?.payout_id;

    revalidatePath('/payouts');
    revalidatePath('/connections');
    revalidatePath('/profile');
    scheduleTelegramDispatch();

    return { success: true, payout_id: payoutId };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка проведения операции по ЗП' };
  }
}

/**
 * Получение расчетного листа сотрудника за месяц (payouts.menu; чужой лист — payouts.view_all)
 */
export async function getPayrollSheet(employeeId: string, month: string) {
  let ctx;
  try {
    ctx = await requirePermission('payouts.menu');
  } catch (err: any) {
    return { success: false, error: err.message || 'Пользователь не аутентифицирован' };
  }
  const { profile } = ctx;

  if (!PG_UUID_REGEX.test(employeeId) || !SETTLEMENT_MONTH_REGEX.test(month)) {
    return { success: false, error: 'Некорректные параметры расчетного листа' };
  }

  // Чужой расчетный лист доступен только с правом payouts.view_all
  if (employeeId !== profile.user_id && !ctx.canViewAll('payouts')) {
    return { success: false, error: 'Просмотр расчетного листка других сотрудников запрещен' };
  }

  // Расчет в одном месте с итогами реестра (lib/payroll): аванс — выплата, знак — по виду операции.
  // Область (сотрудник) задана выше, выборка — сервисным клиентом.
  try {
    const sheet = await computePayrollSheet(createAdminClient(), employeeId, month);
    return { success: true, sheet };
  } catch (err: any) {
    console.error('Error computing payroll sheet:', err);
    return { success: false, error: err.message || 'Ошибка расчета расчетного листа' };
  }
}

/**
 * Массовое изменение или удаление операций по ЗП — право payouts.bulk плюс payouts.edit / payouts.delete.
 * update: расчетный месяц, дата, кошелек (только для выплат), вид операции (ручные виды), примечание.
 */
export async function batchPayouts(
  input: unknown
): Promise<{ success: boolean; error?: string; updated?: number; deleted?: number; skipped?: number }> {
  try {
    await requirePermission('payouts.bulk');

    const parsed = PayoutsBatchSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message || 'Некорректные данные' };
    }
    const batch = parsed.data;
    const ids = Array.from(new Set(batch.ids));

    // Право на само действие: удаление или редактирование операций
    await requirePermission(batch.action === 'delete' ? 'payouts.delete' : 'payouts.edit');
    const supabase = createAdminClient();

    if (batch.action === 'delete') {
      // Начисления подключений, закрытые этими выплатами, снова становятся неоплаченными
      const { error: unfreezeErr } = await supabase
        .from('connection_accruals')
        .update({ is_paid: false, payout_id: null, paid_at: null, updated_at: new Date().toISOString() } as any)
        .in('payout_id', ids);
      if (unfreezeErr) {
        return { success: false, error: `Не удалось разблокировать начисления: ${unfreezeErr.message}` };
      }

      const { data: deletedRows, error: delErr } = await supabase
        .from('employee_payouts')
        .delete()
        .in('payout_id', ids)
        .select('payout_id');
      if (delErr) {
        return { success: false, error: delErr.message };
      }

      revalidatePath('/payouts');
      revalidatePath('/profile');
      return { success: true, deleted: deletedRows?.length || 0 };
    }

    const changes = batch.changes;
    const { data: rows, error: rowsErr } = await supabase
      .from('employee_payouts')
      .select('payout_id, operation_type, payout_category, operation_sign, payment_method')
      .in('payout_id', ids);
    if (rowsErr) {
      return { success: false, error: rowsErr.message };
    }
    if (!rows || rows.length === 0) {
      return { success: false, error: 'Операции не найдены' };
    }

    if (changes.operation_type) {
      const systemRows = rows.filter((r: any) =>
        ['accrual_connection', 'accrual_maintenance'].includes(r.operation_type)
      );
      if (systemRows.length > 0) {
        return {
          success: false,
          error: `Вид операции нельзя менять у бонусов по подключениям/сопровождению (выбрано: ${systemRows.length})`,
        };
      }
    }

    const updates = rows.map((row: any) => {
      const operationType: string = changes.operation_type || row.operation_type || 'payout';
      const kind = classifySalaryOperation({ ...row, operation_type: operationType });
      const patch: Record<string, any> = {};

      if (changes.settlement_month) {
        patch.settlement_month = changes.settlement_month;
        patch.accrual_month = changes.settlement_month;
      }
      if (changes.actual_date) {
        patch.actual_date = changes.actual_date;
        patch.payout_date = changes.actual_date;
      }
      if (changes.note !== undefined) {
        const note = changes.note?.trim() || null;
        patch.note = note;
        patch.comment = note;
        patch.description = note;
      }
      if (changes.operation_type) {
        patch.operation_type = operationType;
        patch.payout_category = categoryForOperationType(operationType, row.payout_category);
      }
      // Знак всегда приводим к виду операции (исправляет старые записи с DEFAULT '+')
      patch.operation_sign = signOfKind(kind);

      if (kind === 'payout') {
        const method = changes.payment_method || row.payment_method;
        if (!method || !['mbank', 'odengi', 'bakai', 'abank', 'cash'].includes(method)) {
          return { id: row.payout_id, patch, error: 'missing_payment_method' as const };
        }
        if (changes.payment_method) patch.payment_method = changes.payment_method;
      } else if (changes.operation_type) {
        // Кошелек относится только к выплатам
        patch.payment_method = null;
      }

      return { id: row.payout_id as string, patch, error: null };
    });

    const missingMethod = updates.filter((u) => u.error === 'missing_payment_method');
    if (missingMethod.length > 0) {
      return {
        success: false,
        error: `Для выплат и авансов нужен кошелек: выберите кошелек в массовом изменении (операций без кошелька: ${missingMethod.length})`,
      };
    }

    let updated = 0;
    const CHUNK = 20;
    for (let i = 0; i < updates.length; i += CHUNK) {
      const results = await Promise.all(
        updates.slice(i, i + CHUNK).map((u) =>
          supabase.from('employee_payouts').update(u.patch as any).eq('payout_id', u.id).select('payout_id')
        )
      );
      for (const res of results) {
        if (res.error) {
          revalidatePath('/payouts');
          return { success: false, error: `Изменено ${updated} из ${updates.length}: ${res.error.message}`, updated };
        }
        updated += res.data?.length || 0;
      }
    }

    revalidatePath('/payouts');
    revalidatePath('/profile');
    return { success: true, updated, skipped: ids.length - rows.length };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка массового изменения операций' };
  }
}
