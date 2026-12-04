/**
 * Следующий шаг по лиду: встреча («Встреча»), звонок («Перезвонить»), возврат к клиенту («Отложен»),
 * окончание пробного периода («Пробный период»). Дата шага, его срок (просрочено / сегодня / позже)
 * и короткая подпись для списка на телефоне: «Встреча сегодня 15:00», «Звонок: просрочено 2 дн.».
 * Время — по Бишкеку (UTC+6). Файл чистый: используется в браузере и в scripts/verify-lead-funnel.mjs.
 */
import { bishkekDayBounds } from './stats.ts';

export interface NextStepRow {
  status: string;
  meeting_at?: string | null;
  next_contact_at?: string | null;
  postponed_until?: string | null;
  trial_until?: string | null;
}

export type NextStepState = 'overdue' | 'today' | 'future';

/** Поле с датой шага для статуса */
export const NEXT_STEP_FIELD: Record<string, keyof NextStepRow> = {
  Встреча: 'meeting_at',
  Перезвонить: 'next_contact_at',
  Отложен: 'postponed_until',
  'Пробный период': 'trial_until',
};

/** Подпись шага в таблице и карточке */
export const NEXT_STEP_LABEL: Record<string, string> = {
  Встреча: 'Встреча',
  Перезвонить: 'Перезвонить',
  Отложен: 'Вернуться к клиенту',
  'Пробный период': 'Пробный период до',
};

/** Короткая подпись шага в строке списка на телефоне */
export const NEXT_STEP_SHORT_LABEL: Record<string, string> = {
  Встреча: 'Встреча',
  Перезвонить: 'Звонок',
  Отложен: 'Вернуться',
  'Пробный период': 'Конец пробного',
};

const BISHKEK_OFFSET_MS = 6 * 3_600_000;
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Дата шага (ISO) или null, если у статуса нет шага или дата не задана */
export function nextStepIso(row: NextStepRow): string | null {
  const field = NEXT_STEP_FIELD[row.status];
  const value = field ? row[field] : null;
  return typeof value === 'string' && value && Number.isFinite(Date.parse(value)) ? value : null;
}

/** Время шага в миллисекундах — для сортировки по сроку (без шага — null, такие строки в конце) */
export function nextStepTime(row: NextStepRow): number | null {
  const iso = nextStepIso(row);
  return iso ? Date.parse(iso) : null;
}

/** Срок шага: уже прошел (просрочено), сегодня по Бишкеку или позже */
export function nextStepState(iso: string, now: Date = new Date()): NextStepState {
  const t = Date.parse(iso);
  if (t < now.getTime()) return 'overdue';
  return t < bishkekDayBounds(now).end ? 'today' : 'future';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** «чч:мм» по Бишкеку */
function bishkekTime(t: number): string {
  const d = new Date(t + BISHKEK_OFFSET_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** На сколько просрочено: «25 мин», «3 ч», «2 дн.» */
export function overdueSpan(t: number, now: Date = new Date()): string {
  const diff = Math.max(0, now.getTime() - t);
  if (diff < HOUR) return `${Math.max(1, Math.floor(diff / MINUTE))} мин`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} ч`;
  return `${Math.floor(diff / DAY)} дн.`;
}

/**
 * Когда шаг, коротко: «просрочено 2 дн.», «сегодня 15:00», «завтра 12:00», «05.12 12:00»
 * (другой год — «05.12.2027 12:00»).
 */
export function describeNextStepWhen(iso: string, now: Date = new Date()): string {
  const t = Date.parse(iso);
  const state = nextStepState(iso, now);
  if (state === 'overdue') return `просрочено ${overdueSpan(t, now)}`;
  const time = bishkekTime(t);
  if (state === 'today') return `сегодня ${time}`;
  const { end } = bishkekDayBounds(now);
  if (t < end + DAY) return `завтра ${time}`;
  const d = new Date(t + BISHKEK_OFFSET_MS);
  const nowLocal = new Date(now.getTime() + BISHKEK_OFFSET_MS);
  const date = `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}`;
  return d.getUTCFullYear() === nowLocal.getUTCFullYear() ? `${date} ${time}` : `${date}.${d.getUTCFullYear()} ${time}`;
}

/** Подпись для строки списка: «Встреча сегодня 15:00», «Звонок: просрочено 2 дн.»; без шага — null */
export function nextStepSummary(row: NextStepRow, now: Date = new Date()): { text: string; state: NextStepState } | null {
  const iso = nextStepIso(row);
  const label = NEXT_STEP_SHORT_LABEL[row.status];
  if (!iso || !label) return null;
  const state = nextStepState(iso, now);
  const when = describeNextStepWhen(iso, now);
  return { text: state === 'overdue' ? `${label}: ${when}` : `${label} ${when}`, state };
}
