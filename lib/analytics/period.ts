/**
 * Период аналитики: готовые варианты и свои даты, границы по времени Бишкека (UTC+6, без перехода на летнее время).
 * Даты — «ГГГГ-ММ-ДД», обе границы включительно. Файл чистый: страница, маршруты и скрипты проверки.
 */

export type AnalyticsPreset = 'month' | 'prev_month' | 'quarter' | 'year' | 'all' | 'custom';

export const ANALYTICS_PRESETS: { id: AnalyticsPreset; label: string }[] = [
  { id: 'month', label: 'Этот месяц' },
  { id: 'prev_month', label: 'Прошлый месяц' },
  { id: 'quarter', label: '3 месяца' },
  { id: 'year', label: 'Этот год' },
  { id: 'all', label: 'Все время' },
  { id: 'custom', label: 'Свои даты' },
];

export const DEFAULT_ANALYTICS_PRESET: AnalyticsPreset = 'month';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Корректная дата «ГГГГ-ММ-ДД» (с проверкой числа месяца) */
export function isISODate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = value.match(ISO_DATE);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function fromUTC(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Сдвиг даты на n дней */
export function addDaysISO(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return fromUTC(new Date(Date.UTC(y, m - 1, d + n)));
}

export interface PeriodDates {
  /** null — без нижней границы */
  fromDate: string | null;
  /** null — без верхней границы */
  toDate: string | null;
}

/** Даты варианта периода относительно сегодняшней даты по Бишкеку (todayISODate) */
export function presetDates(preset: AnalyticsPreset, today: string): PeriodDates {
  if (!isISODate(today)) return { fromDate: null, toDate: null };
  const [y, m] = today.split('-').map(Number);
  switch (preset) {
    case 'month':
      return { fromDate: `${y}-${pad(m)}-01`, toDate: today };
    case 'prev_month': {
      const start = new Date(Date.UTC(y, m - 2, 1));
      const end = new Date(Date.UTC(y, m - 1, 0));
      return { fromDate: fromUTC(start), toDate: fromUTC(end) };
    }
    case 'quarter':
      return { fromDate: fromUTC(new Date(Date.UTC(y, m - 3, 1))), toDate: today };
    case 'year':
      return { fromDate: `${y}-01-01`, toDate: today };
    case 'all':
    case 'custom':
    default:
      return { fromDate: null, toDate: null };
  }
}

/** Ошибка своих дат или null */
export function validatePeriod(period: PeriodDates): string | null {
  if (period.fromDate !== null && !isISODate(period.fromDate)) return 'Неверная дата начала периода';
  if (period.toDate !== null && !isISODate(period.toDate)) return 'Неверная дата окончания периода';
  if (period.fromDate && period.toDate && period.fromDate > period.toDate) return 'Дата начала позже даты окончания';
  return null;
}

/** Границы периода для отметок времени (created_at): начало первого дня и конец последнего по Бишкеку */
export function periodTimestampBounds(period: PeriodDates): { from: string | null; to: string | null } {
  return {
    from: period.fromDate ? `${period.fromDate}T00:00:00+06:00` : null,
    to: period.toDate ? `${period.toDate}T23:59:59.999+06:00` : null,
  };
}

function ddmmyyyy(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}

/** Подпись периода: «01.12.2026 – 04.12.2026», «с 01.12.2026», «по 04.12.2026», «за все время» */
export function periodLabel(period: PeriodDates): string {
  const { fromDate, toDate } = period;
  if (fromDate && toDate) return fromDate === toDate ? ddmmyyyy(fromDate) : `${ddmmyyyy(fromDate)} – ${ddmmyyyy(toDate)}`;
  if (fromDate) return `с ${ddmmyyyy(fromDate)}`;
  if (toDate) return `по ${ddmmyyyy(toDate)}`;
  return 'за все время';
}

/** Параметры адреса для маршрутов аналитики (startDate / endDate — даты «ГГГГ-ММ-ДД») */
export function periodQuery(period: PeriodDates): { startDate?: string; endDate?: string } {
  return {
    ...(period.fromDate ? { startDate: period.fromDate } : {}),
    ...(period.toDate ? { endDate: period.toDate } : {}),
  };
}

/** Чтение периода из адреса запроса маршрута; error — текст для 400 */
export function parsePeriodParams(params: URLSearchParams): PeriodDates & { error: string | null } {
  const fromDate = params.get('startDate') || null;
  const toDate = params.get('endDate') || null;
  const period = { fromDate, toDate };
  return { ...period, error: validatePeriod(period) };
}
