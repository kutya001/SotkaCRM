/**
 * Разбор ответов SQL-счетчиков миграции 063 (продавцы, подключения, операции по ЗП, месяцы, сводка
 * «сотрудник × статус», факт по планам). Счетчики лидов — `leadCountsFromAggregate` в lib/leads/stats.ts.
 *
 * Функции базы возвращают jsonb; здесь он приводится к числам с защитой от мусора.
 * Файл чистый (без импортов): используется сервером и scripts/verify-aggregates.mjs.
 */

function asObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

const count = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

/** Сумма в сомах с точностью до тыйына */
const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

export interface SellerCounts {
  total: number;
  /** Активные в Sotka и не удаленные из источника */
  active: number;
  pendingModeration: number;
  /** С консультантом */
  assigned: number;
  totalBalance: number;
}

export function sellerCountsFromAggregate(raw: unknown): SellerCounts {
  const a = asObject(raw);
  return {
    total: count(a.total),
    active: count(a.active),
    pendingModeration: count(a.pending_moderation),
    assigned: count(a.assigned),
    totalBalance: money(a.total_balance),
  };
}

export interface ConnectionCounts {
  confirmed: number;
  pending: number;
  /** Не отклоненные подключения со статусом клиента «подключен» или «сопровождение» */
  activeClients: number;
}

export function connectionCountsFromAggregate(raw: unknown): ConnectionCounts {
  const a = asObject(raw);
  return { confirmed: count(a.confirmed), pending: count(a.pending), activeClients: count(a.active_clients) };
}

export interface SalaryMonthTotals {
  accrued: number;
  deducted: number;
  /** Выплаты, включая авансы */
  paid: number;
  /** Авансы — часть paid */
  advances: number;
  /** Начисления за подключение (часть accrued) */
  accruedConnection: number;
  /** Начисления за сопровождение (часть accrued) */
  accruedMaintenance: number;
  count: number;
}

export function salaryTotalsFromAggregate(raw: unknown): SalaryMonthTotals {
  const a = asObject(raw);
  return {
    accrued: money(a.accrued),
    deducted: money(a.deducted),
    paid: money(a.paid),
    advances: money(a.advances),
    accruedConnection: money(a.accrued_connection),
    accruedMaintenance: money(a.accrued_maintenance),
    count: count(a.count),
  };
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Расчетные месяцы «ГГГГ-ММ» от новых к старым, без повторов; текущий месяц добавляется всегда */
export function monthsFromAggregate(raw: unknown, currentMonth: string): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const months = new Set<string>(MONTH_RE.test(currentMonth) ? [currentMonth] : []);
  for (const m of list) if (typeof m === 'string' && MONTH_RE.test(m)) months.add(m);
  return Array.from(months).sort().reverse();
}

export interface LeadMatrixCell {
  assigned_to: string | null;
  status: string;
  count: number;
}

/** Ответ `crm_lead_matrix`: ячейки «сотрудник × статус» */
export function matrixCellsFromAggregate(raw: unknown): LeadMatrixCell[] {
  const list = Array.isArray(raw) ? raw : [];
  const cells: LeadMatrixCell[] = [];
  for (const item of list) {
    const row = asObject(item);
    if (typeof row.status !== 'string') continue;
    const n = count(row.count);
    if (n === 0) continue;
    cells.push({ assigned_to: typeof row.assigned_to === 'string' ? row.assigned_to : null, status: row.status, count: n });
  }
  return cells;
}

/** Ответ `crm_plan_facts`: факт по идентификатору плана (нет плана в ответе — 0) */
export function planFactsFromAggregate(raw: unknown): Map<string, number> {
  const facts = new Map<string, number>();
  for (const [planId, n] of Object.entries(asObject(raw))) facts.set(planId, count(n));
  return facts;
}
