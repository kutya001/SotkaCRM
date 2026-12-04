/**
 * Подсчет лидов по статусам и причинам отмены (вкладки «Лидов», аналитика, воронки API).
 * Файл чистый: импортирует только чистые модули — используется на сервере, в браузере и в проверках.
 */
import { CANCEL_REASONS, cancelReasonLabel } from './cancel-reasons.ts';

export interface LeadStatusCounts {
  total: number;
  open: number;
  noAnswer: number;
  processed: number;
  assigned: number;
  meeting: number;
  callback: number;
  signed: number;
  cancelled: number;
  /** «Перезвонить» с датой контакта не позже конца сегодняшнего дня (включая просроченные) */
  callbackDue: number;
  /** «Встреча» сегодня */
  meetingsToday: number;
  /** «Встреча» сегодня или уже прошедшая — итог встречи не внесен (входит в «На сегодня») */
  meetingsDue: number;
  /** «Отложен» */
  postponed: number;
  /** «Отложен», дата возврата которого наступила (сегодня или раньше) */
  postponedDue: number;
  /** «Пробный период» */
  trial: number;
  /** «Пробный период», который заканчивается сегодня или уже закончился */
  trialDue: number;
}

export const EMPTY_LEAD_STATUS_COUNTS: LeadStatusCounts = {
  total: 0,
  open: 0,
  noAnswer: 0,
  processed: 0,
  assigned: 0,
  meeting: 0,
  callback: 0,
  signed: 0,
  cancelled: 0,
  callbackDue: 0,
  meetingsToday: 0,
  meetingsDue: 0,
  postponed: 0,
  postponedDue: 0,
  trial: 0,
  trialDue: 0,
};

/** Ключ счетчика для статуса */
export const STATUS_COUNT_KEY: Record<string, keyof LeadStatusCounts> = {
  Открыт: 'open',
  'Нет ответа': 'noAnswer',
  Обработан: 'processed',
  Назначен: 'assigned',
  Встреча: 'meeting',
  Перезвонить: 'callback',
  Отложен: 'postponed',
  'Пробный период': 'trial',
  Подписан: 'signed',
  Отмена: 'cancelled',
};

/** Часовой пояс CRM — Бишкек (UTC+6, без перехода на летнее время) */
const BISHKEK_OFFSET_MS = 6 * 3_600_000;

/** Границы «сегодня» по Бишкеку в UTC: [начало, конец) */
export function bishkekDayBounds(now: Date = new Date()): { start: number; end: number } {
  const local = new Date(now.getTime() + BISHKEK_OFFSET_MS);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const start = startLocal - BISHKEK_OFFSET_MS;
  return { start, end: start + 86_400_000 };
}

/** Начала «сегодня», недели (с понедельника) и месяца по Бишкеку в UTC-миллисекундах */
export function bishkekPeriodStarts(now: Date = new Date()): { day: number; week: number; month: number } {
  const { start: day } = bishkekDayBounds(now);
  const local = new Date(day + BISHKEK_OFFSET_MS);
  const week = day - ((local.getUTCDay() + 6) % 7) * 86_400_000;
  const month = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - BISHKEK_OFFSET_MS;
  return { day, week, month };
}

export interface LeadStatsRow {
  status: string;
  meeting_at?: string | null;
  next_contact_at?: string | null;
  trial_until?: string | null;
  postponed_until?: string | null;
}

/** Звонок, срок которого наступил (сегодня или просрочен) */
export function isCallbackDue(row: LeadStatsRow, now: Date = new Date()): boolean {
  return row.status === 'Перезвонить' && Boolean(row.next_contact_at) && Date.parse(row.next_contact_at as string) < bishkekDayBounds(now).end;
}

/** Встреча сегодня (по Бишкеку) */
export function isMeetingToday(row: LeadStatsRow, now: Date = new Date()): boolean {
  if (row.status !== 'Встреча' || !row.meeting_at) return false;
  const t = Date.parse(row.meeting_at);
  const { start, end } = bishkekDayBounds(now);
  return t >= start && t < end;
}

/** Встреча сегодня или уже прошла, а статус все еще «Встреча»: пора внести итог */
export function isMeetingDue(row: LeadStatsRow, now: Date = new Date()): boolean {
  return row.status === 'Встреча' && Boolean(row.meeting_at) && Date.parse(row.meeting_at as string) < bishkekDayBounds(now).end;
}

/** Отложенный лид: дата возврата наступила (сегодня или раньше) */
export function isPostponedDue(row: LeadStatsRow, now: Date = new Date()): boolean {
  return row.status === 'Отложен' && Boolean(row.postponed_until) && Date.parse(row.postponed_until as string) < bishkekDayBounds(now).end;
}

/** Пробный период заканчивается сегодня или уже закончился — пора предлагать платный тариф */
export function isTrialDue(row: LeadStatsRow, now: Date = new Date()): boolean {
  return row.status === 'Пробный период' && Boolean(row.trial_until) && Date.parse(row.trial_until as string) < bishkekDayBounds(now).end;
}

/**
 * Вкладка «На сегодня»: встречи сегодня и прошедшие без итога, звонки, срок которых наступил, отложенные лиды,
 * к которым пора вернуться, и заканчивающиеся пробные периоды
 */
export function isLeadDueToday(row: LeadStatsRow, now: Date = new Date()): boolean {
  return isCallbackDue(row, now) || isMeetingDue(row, now) || isPostponedDue(row, now) || isTrialDue(row, now);
}

/** Число лидов вкладки «На сегодня» */
export function dueTodayCount(counts: LeadStatusCounts): number {
  return counts.callbackDue + counts.meetingsDue + counts.postponedDue + counts.trialDue;
}

export function countLeadStatuses(rows: LeadStatsRow[], now: Date = new Date()): LeadStatusCounts {
  const counts: LeadStatusCounts = { ...EMPTY_LEAD_STATUS_COUNTS, total: rows.length };
  for (const row of rows) {
    const key = STATUS_COUNT_KEY[row.status];
    if (key) counts[key]++;
    if (isCallbackDue(row, now)) counts.callbackDue++;
    if (isMeetingToday(row, now)) counts.meetingsToday++;
    if (isMeetingDue(row, now)) counts.meetingsDue++;
    if (isTrialDue(row, now)) counts.trialDue++;
    if (isPostponedDue(row, now)) counts.postponedDue++;
  }
  return counts;
}

export interface CancelReasonCount {
  code: string;
  label: string;
  count: number;
}

/** Отмены по причинам (в порядке списка, «Не указана» — старые отмены без кода — в конце) */
export function countCancelReasons(rows: { status: string; cancel_reason_code?: string | null }[]): CancelReasonCount[] {
  const map = new Map<string, number>();
  for (const row of rows) {
    if (row.status !== 'Отмена') continue;
    const code = row.cancel_reason_code || 'unknown';
    map.set(code, (map.get(code) || 0) + 1);
  }
  return orderCancelReasons(map);
}

/** Причины в порядке списка; неизвестные коды и отмены без кода — одной строкой «Не указана» в конце */
function orderCancelReasons(map: Map<string, number>): CancelReasonCount[] {
  const known = new Set(CANCEL_REASONS.map((r) => r.code));
  const ordered: CancelReasonCount[] = CANCEL_REASONS.filter((r) => (map.get(r.code) || 0) > 0).map((r) => ({
    code: r.code,
    label: r.label,
    count: map.get(r.code) || 0,
  }));
  let unknown = 0;
  for (const [code, count] of map) if (!known.has(code)) unknown += count;
  if (unknown > 0) ordered.push({ code: 'unknown', label: cancelReasonLabel(null), count: unknown });
  return ordered;
}

/**
 * Ответ SQL-функции `crm_lead_counts` (миграция 063): счетчики считает база, без потолка 1000 строк.
 * Сутки, неделя и месяц — по Бишкеку, как в функциях выше.
 */
export interface LeadCountsAggregate {
  total?: number;
  by_status?: Record<string, number>;
  callback_due?: number;
  meetings_today?: number;
  /** Встречи сегодня и прошедшие (миграция 064) */
  meetings_due?: number;
  postponed_due?: number;
  trial_due?: number;
  created_today?: number;
  created_week?: number;
  created_month?: number;
  cancel_reasons?: Record<string, number>;
}

const toCount = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

function asAggregate(raw: unknown): LeadCountsAggregate {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as LeadCountsAggregate) : {};
}

/** Счетчики вкладок из ответа `crm_lead_counts` */
export function leadCountsFromAggregate(raw: unknown): LeadStatusCounts {
  const agg = asAggregate(raw);
  const counts: LeadStatusCounts = { ...EMPTY_LEAD_STATUS_COUNTS, total: toCount(agg.total) };
  for (const [status, n] of Object.entries(agg.by_status || {})) {
    const key = STATUS_COUNT_KEY[status];
    if (key) counts[key] += toCount(n);
  }
  counts.callbackDue = toCount(agg.callback_due);
  counts.meetingsToday = toCount(agg.meetings_today);
  counts.meetingsDue = toCount(agg.meetings_due);
  counts.postponedDue = toCount(agg.postponed_due);
  counts.trialDue = toCount(agg.trial_due);
  return counts;
}

/** Число лидов в статусах из ответа `crm_lead_counts` (например, активные статусы для профиля) */
export function leadsInStatuses(raw: unknown, statuses: readonly string[]): number {
  const byStatus = asAggregate(raw).by_status || {};
  return statuses.reduce((sum, status) => sum + toCount(byStatus[status]), 0);
}

/** Созданные сегодня, за неделю (с понедельника) и за месяц — по Бишкеку */
export function createdPeriodsFromAggregate(raw: unknown): { today: number; week: number; month: number } {
  const agg = asAggregate(raw);
  return { today: toCount(agg.created_today), week: toCount(agg.created_week), month: toCount(agg.created_month) };
}

/** Причины отмены из ответа `crm_lead_counts` */
export function cancelReasonsFromAggregate(raw: unknown): CancelReasonCount[] {
  const map = new Map<string, number>();
  for (const [code, n] of Object.entries(asAggregate(raw).cancel_reasons || {})) {
    const count = toCount(n);
    if (count > 0) map.set(code, count);
  }
  return orderCancelReasons(map);
}
