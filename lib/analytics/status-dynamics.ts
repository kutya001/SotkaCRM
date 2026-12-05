/**
 * Динамика смен статуса лидов (миграция 071): разбор ответа базы, раскладка по дням / неделям / месяцам,
 * сводка «сотрудник × статус» и шкала графика. Смена статуса — запись журнала lead_events (057) с полем
 * status; создание лида — переход в начальный статус («Открыт»). День — по Бишкеку.
 * Файл чистый: маршруты, страница аналитики и scripts/verify-status-dynamics.mjs.
 */
import { LEAD_STATUSES } from '../leads/status-rules.ts';
import { addDaysISO, isISODate, presetDates, type PeriodDates } from './period.ts';

export interface StatusDynamicsCell {
  /** День по Бишкеку, «ГГГГ-ММ-ДД» */
  day: string;
  /** Кто сменил статус; null — без сотрудника (импорт, системная запись) */
  actor_id: string | null;
  /** Новый статус */
  status: string;
  count: number;
}

export interface StatusDynamicsActor {
  actor_id: string | null;
  /** Лидов затронуто за период */
  leads: number;
  /** Лидов создано за период */
  created: number;
}

export interface StatusDynamics {
  cells: StatusDynamicsCell[];
  actors: StatusDynamicsActor[];
  /** Лидов затронуто всего (без повторов) */
  leads: number;
  /** С какого момента ведется журнал (ISO) или null — журнал пуст */
  journal_start: string | null;
}

const count = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

const idOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Ответ `crm_lead_status_dynamics`; null — ответ не похож на ожидаемый */
export function parseStatusDynamics(raw: unknown): StatusDynamics | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.cells) || !Array.isArray(obj.actors)) return null;
  const cells: StatusDynamicsCell[] = [];
  for (const item of obj.cells) {
    if (!Array.isArray(item)) continue;
    const [day, actor, status, n] = item;
    const c = count(n);
    if (!isISODate(day) || typeof status !== 'string' || !status || c === 0) continue;
    cells.push({ day, actor_id: idOrNull(actor), status, count: c });
  }
  const actors: StatusDynamicsActor[] = [];
  for (const item of obj.actors) {
    if (!Array.isArray(item)) continue;
    actors.push({ actor_id: idOrNull(item[0]), leads: count(item[1]), created: count(item[2]) });
  }
  return {
    cells,
    actors,
    leads: count(obj.leads),
    journal_start: typeof obj.journal_start === 'string' && obj.journal_start ? obj.journal_start : null,
  };
}

/** Статусы для таблиц и графика: порядок воронки, затем незнакомые значения из журнала (если встретились) */
export function dynamicsStatuses(cells: readonly { status: string }[]): string[] {
  const known = new Set<string>(LEAD_STATUSES);
  const extra = new Set<string>();
  for (const c of cells) if (!known.has(c.status)) extra.add(c.status);
  return [...LEAD_STATUSES, ...Array.from(extra).sort((a, b) => a.localeCompare(b, 'ru'))];
}

// ---------- Шаг графика ----------

export type Granularity = 'day' | 'week' | 'month';

export const GRANULARITIES: { id: Granularity; label: string }[] = [
  { id: 'day', label: 'По дням' },
  { id: 'week', label: 'По неделям' },
  { id: 'month', label: 'По месяцам' },
];

/** Больше столбцов график не рисует: шаг с таким числом столбцов недоступен */
export const MAX_BUCKETS = 400;

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

function weekday(date: string): number {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Число дней между датами включительно */
export function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = parts(from);
  const [y2, m2, d2] = parts(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
}

/** Первый день столбца: сам день, понедельник недели или первое число месяца */
export function bucketStart(day: string, granularity: Granularity): string {
  if (granularity === 'week') return addDaysISO(day, -((weekday(day) + 6) % 7));
  if (granularity === 'month') return `${day.slice(0, 7)}-01`;
  return day;
}

/** Последний день столбца */
export function bucketEnd(start: string, granularity: Granularity): string {
  if (granularity === 'week') return addDaysISO(start, 6);
  if (granularity === 'month') {
    const [y, m] = parts(start);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${start.slice(0, 7)}-${String(last).padStart(2, '0')}`;
  }
  return start;
}

function nextBucket(start: string, granularity: Granularity): string {
  if (granularity === 'month') return addDaysISO(bucketEnd(start, 'month'), 1);
  return addDaysISO(start, granularity === 'week' ? 7 : 1);
}

/** Сколько столбцов будет в диапазоне */
export function bucketCount(from: string, to: string, granularity: Granularity): number {
  if (from > to) return 0;
  const days = daysBetween(from, to);
  if (granularity === 'day') return days;
  if (granularity === 'week') return Math.ceil(daysBetween(bucketStart(from, 'week'), to) / 7);
  const [y1, m1] = parts(from);
  const [y2, m2] = parts(to);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

/**
 * Шаг по умолчанию: до 3 месяцев — по дням, до 2 лет — по неделям, дальше — по месяцам. На узком экране
 * (narrow, телефон) дни — только до двух недель: иначе линии сливаются в «пилу».
 */
export function defaultGranularity(from: string, to: string, options: { narrow?: boolean } = {}): Granularity {
  const days = from <= to ? daysBetween(from, to) : 1;
  if (days <= (options.narrow ? 14 : 93)) return 'day';
  if (days <= 730) return 'week';
  return 'month';
}

/** Шаги, при которых столбцов не больше MAX_BUCKETS */
export function availableGranularities(from: string, to: string): Granularity[] {
  return GRANULARITIES.map((g) => g.id).filter((g) => bucketCount(from, to, g) <= MAX_BUCKETS);
}

function ddmm(date: string): string {
  const [, m, d] = date.split('-');
  return `${d}.${m}`;
}

function ddmmyyyy(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}

/** Короткая подпись под столбцом: «05.12», «01.12» (неделя — по первому дню), «12.2026» */
export function bucketShortLabel(start: string, granularity: Granularity): string {
  if (granularity === 'month') return `${start.slice(5, 7)}.${start.slice(0, 4)}`;
  return ddmm(start);
}

/** Полная подпись столбца по датам внутри периода: «пт, 05.12.2026», «01.12 – 07.12.2026», «Декабрь 2026» */
export function bucketLabel(from: string, to: string, granularity: Granularity): string {
  if (granularity === 'day') return `${WEEKDAYS[weekday(from)]}, ${ddmmyyyy(from)}`;
  if (granularity === 'month' && from === `${from.slice(0, 7)}-01` && to === bucketEnd(from, 'month')) {
    return `${MONTHS[Number(from.slice(5, 7)) - 1]} ${from.slice(0, 4)}`;
  }
  if (from === to) return ddmmyyyy(from);
  return from.slice(0, 4) === to.slice(0, 4) ? `${ddmm(from)} – ${ddmmyyyy(to)}` : `${ddmmyyyy(from)} – ${ddmmyyyy(to)}`;
}

export interface DynamicsBucket {
  /** Первый день столбца (ключ) */
  key: string;
  /** Даты столбца внутри периода, включительно: по ним открывается детализация */
  from: string;
  to: string;
  label: string;
  shortLabel: string;
  /** Смен статуса по новому статусу */
  counts: Record<string, number>;
  total: number;
}

/**
 * Фильтр ячеек: только сотрудник (actorId: undefined — все, null — без сотрудника), только выбранные сотрудники
 * (actorIds: пусто — все, null в списке — «Без сотрудника») и только даты диапазона
 */
export function filterCells(
  cells: readonly StatusDynamicsCell[],
  options: { actorId?: string | null; actorIds?: readonly (string | null)[] | null; from?: string | null; to?: string | null } = {}
): StatusDynamicsCell[] {
  const actors = options.actorIds && options.actorIds.length > 0 ? new Set(options.actorIds) : null;
  return cells.filter(
    (c) =>
      (options.actorId === undefined || c.actor_id === options.actorId) &&
      (!actors || actors.has(c.actor_id)) &&
      (!options.from || c.day >= options.from) &&
      (!options.to || c.day <= options.to)
  );
}

// ---------- Период динамики на главной ----------

export type DynamicsPeriodId = '7d' | '30d' | 'month' | 'prev_month' | 'quarter';

/** Готовые периоды графика на главной (на странице аналитики — общий период страницы) */
export const DYNAMICS_PERIODS: { id: DynamicsPeriodId; label: string }[] = [
  { id: '7d', label: '7 дней' },
  { id: '30d', label: '30 дней' },
  { id: 'month', label: 'Этот месяц' },
  { id: 'prev_month', label: 'Прошлый месяц' },
  { id: 'quarter', label: '3 месяца' },
];

export const DEFAULT_DYNAMICS_PERIOD: DynamicsPeriodId = '30d';

export function isDynamicsPeriodId(value: unknown): value is DynamicsPeriodId {
  return typeof value === 'string' && DYNAMICS_PERIODS.some((p) => p.id === value);
}

/** Даты периода относительно сегодняшней даты по Бишкеку: «7 дней» и «30 дней» — включая сегодня */
export function dynamicsPeriodDates(id: DynamicsPeriodId, today: string): PeriodDates {
  if (!isISODate(today)) return { fromDate: null, toDate: null };
  if (id === '7d') return { fromDate: addDaysISO(today, -6), toDate: today };
  if (id === '30d') return { fromDate: addDaysISO(today, -29), toDate: today };
  return presetDates(id, today);
}

/** Диапазон графика: даты периода, а без начала — с первой смены (или начала журнала), без конца — по сегодня */
export function timelineRange(
  cells: readonly StatusDynamicsCell[],
  options: { fromDate: string | null; toDate: string | null; today: string; journalStart?: string | null }
): { from: string; to: string } {
  const to = options.toDate || options.today;
  let from = options.fromDate;
  if (!from) {
    const first = cells.reduce<string | null>((min, c) => (min === null || c.day < min ? c.day : min), null);
    const journal = options.journalStart && isISODate(options.journalStart.slice(0, 10)) ? options.journalStart.slice(0, 10) : null;
    from = first || journal || to;
  }
  return from <= to ? { from, to } : { from: to, to };
}

/** Столбцы графика без пропусков: дни (недели, месяцы) без смен — нулевые */
export function buildTimeline(
  cells: readonly StatusDynamicsCell[],
  options: { from: string; to: string; granularity: Granularity }
): DynamicsBucket[] {
  const { from, to, granularity } = options;
  if (!isISODate(from) || !isISODate(to) || from > to) return [];
  if (bucketCount(from, to, granularity) > MAX_BUCKETS) return [];
  const buckets: DynamicsBucket[] = [];
  const byKey = new Map<string, DynamicsBucket>();
  for (let start = bucketStart(from, granularity); start <= to; start = nextBucket(start, granularity)) {
    const end = bucketEnd(start, granularity);
    const clippedFrom = start < from ? from : start;
    const clippedTo = end > to ? to : end;
    const bucket: DynamicsBucket = {
      key: start,
      from: clippedFrom,
      to: clippedTo,
      label: bucketLabel(clippedFrom, clippedTo, granularity),
      shortLabel: bucketShortLabel(start, granularity),
      counts: {},
      total: 0,
    };
    buckets.push(bucket);
    byKey.set(start, bucket);
  }
  for (const c of cells) {
    if (c.day < from || c.day > to) continue;
    const bucket = byKey.get(bucketStart(c.day, granularity));
    if (!bucket) continue;
    bucket.counts[c.status] = (bucket.counts[c.status] || 0) + c.count;
    bucket.total += c.count;
  }
  return buckets;
}

// ---------- Сводка «сотрудник × статус» ----------

export interface DynamicsEmployee {
  user_id: string;
  name: string;
  color?: string | null;
  is_active?: boolean | null;
}

export interface EmployeeStatusRow {
  /** null — без сотрудника */
  user_id: string | null;
  name: string;
  color: string | null;
  is_active: boolean;
  counts: Record<string, number>;
  total: number;
  /** Лидов затронуто (только за весь период; при выборе столбца — null) */
  leads: number | null;
  created: number | null;
}

export const NO_ACTOR_LABEL = 'Без сотрудника';
export const REMOVED_ACTOR_LABEL = 'Сотрудник удален';

/**
 * Строки: все действующие сотрудники (с нулями — видно, кто не работал) и все, кто менял статусы;
 * «Без сотрудника» — последней. Порядок — по числу смен, затем по имени.
 * actors — итоги базы по лидам (передавайте только для всего периода, для части — без них).
 */
export function buildEmployeeStatusTable(
  cells: readonly StatusDynamicsCell[],
  employees: readonly DynamicsEmployee[],
  actors: readonly StatusDynamicsActor[] | null
): { rows: EmployeeStatusRow[]; totals: Record<string, number>; total: number } {
  const byId = new Map<string, EmployeeStatusRow>();
  const make = (user_id: string | null, name: string, color: string | null, is_active: boolean): EmployeeStatusRow => ({
    user_id,
    name,
    color,
    is_active,
    counts: {},
    total: 0,
    leads: actors ? 0 : null,
    created: actors ? 0 : null,
  });
  for (const e of employees) {
    byId.set(e.user_id, make(e.user_id, (e.name || '').trim() || 'Без имени', e.color ?? null, e.is_active !== false));
  }
  const noActor = make(null, NO_ACTOR_LABEL, null, true);
  const rowFor = (id: string | null): EmployeeStatusRow => {
    if (id === null) return noActor;
    let row = byId.get(id);
    if (!row) {
      row = make(id, REMOVED_ACTOR_LABEL, null, false);
      byId.set(id, row);
    }
    return row;
  };

  const totals: Record<string, number> = {};
  let total = 0;
  for (const c of cells) {
    const row = rowFor(c.actor_id);
    row.counts[c.status] = (row.counts[c.status] || 0) + c.count;
    row.total += c.count;
    totals[c.status] = (totals[c.status] || 0) + c.count;
    total += c.count;
  }
  for (const a of actors || []) {
    const row = rowFor(a.actor_id);
    row.leads = a.leads;
    row.created = a.created;
  }

  const rows = Array.from(byId.values())
    .filter((r) => r.is_active || r.total > 0)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ru'));
  if (noActor.total > 0) rows.push(noActor);
  return { rows, totals, total };
}

// ---------- Шкала графика ----------

/** «Круглые» деления оси: 0 … верх не меньше max, шаг 1 / 2 / 5 × 10^k, не больше maxTicks делений */
export function niceTicks(max: number, maxTicks = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];
  const rough = max / Math.max(1, maxTicks);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => s >= rough && Number.isInteger(s)) ?? Math.ceil(rough);
  const safeStep = Math.max(1, step);
  const top = Math.ceil(max / safeStep) * safeStep;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += safeStep) ticks.push(v);
  return ticks;
}

// ---------- Лиды сотрудника ----------

export interface StatusLeadChange {
  at: string;
  /** null — лид создан этим переходом */
  from: string | null;
  to: string | null;
  created: boolean;
}

export interface StatusLeadItem {
  lead_id: string;
  client_name: string;
  phone: string | null;
  country_code: string | null;
  /** Текущий статус лида */
  status: string | null;
  assigned_to: string | null;
  /** Последний подходящий переход */
  last_at: string;
  /** Переходы этого сотрудника по лиду за период, от старых к новым */
  changes: StatusLeadChange[];
}

/** Ответ `crm_lead_status_leads`; null — ответ не похож на ожидаемый */
export function parseStatusLeads(raw: unknown): { total: number; items: StatusLeadItem[] } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return null;
  const items: StatusLeadItem[] = [];
  for (const it of obj.items) {
    if (!it || typeof it !== 'object') continue;
    const row = it as Record<string, unknown>;
    if (typeof row.lead_id !== 'string' || typeof row.last_at !== 'string') continue;
    const changes: StatusLeadChange[] = [];
    for (const ch of Array.isArray(row.changes) ? row.changes : []) {
      if (!ch || typeof ch !== 'object') continue;
      const c = ch as Record<string, unknown>;
      if (typeof c.at !== 'string') continue;
      changes.push({
        at: c.at,
        from: typeof c.from === 'string' ? c.from : null,
        to: typeof c.to === 'string' ? c.to : null,
        created: c.created === true,
      });
    }
    items.push({
      lead_id: row.lead_id,
      client_name: typeof row.client_name === 'string' && row.client_name.trim() ? row.client_name : 'Без имени',
      phone: typeof row.phone === 'string' ? row.phone : null,
      country_code: typeof row.country_code === 'string' ? row.country_code : null,
      status: typeof row.status === 'string' ? row.status : null,
      assigned_to: idOrNull(row.assigned_to),
      last_at: row.last_at,
      changes,
    });
  }
  return { total: count(obj.total), items };
}
