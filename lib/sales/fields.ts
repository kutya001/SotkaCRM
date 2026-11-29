/**
 * Поля шаблонов скриптов продаж: то, что сотрудник выбирает перед отправкой, а не вписывает руками.
 *
 * Синтаксис в тексте скрипта (lib/sales/scripts.ts):
 *   [Подпись]                         — текст (по умолчанию)
 *   [дата:Подпись]                    — дата → «30 ноября (завтра)»
 *   [время:Подпись]                   — время → «16:00»
 *   [интервал:Подпись]                — интервал времени → «16:00–17:00»
 *   [дата-время:Подпись]              — дата и время → «30 ноября (завтра) в 16:00»
 *   [выбор:Подпись|Вариант 1|Вариант 2] — один из вариантов
 * Поля с одинаковой подписью — одно поле (значение подставляется во все места).
 * Без значения поле остается в тексте как «[Подпись]».
 * Файл чистый (без импортов): используется в браузере, API и проверках.
 */

export type ScriptFieldType = 'text' | 'date' | 'time' | 'timeRange' | 'datetime' | 'choice';

export interface ScriptField {
  /** Ключ поля — подпись в нижнем регистре */
  key: string;
  label: string;
  type: ScriptFieldType;
  options?: string[];
}

const TYPE_BY_PREFIX: Record<string, ScriptFieldType> = {
  дата: 'date',
  время: 'time',
  интервал: 'timeRange',
  'дата-время': 'datetime',
  выбор: 'choice',
};

const PLACEHOLDER_RE = /\[([^\][]+)\]/g;

function parsePlaceholder(inner: string): ScriptField {
  const m = inner.match(/^\s*(дата-время|дата|время|интервал|выбор)\s*:\s*(.+)$/u);
  if (!m) {
    const label = inner.trim();
    return { key: label.toLowerCase(), label, type: 'text' };
  }
  const type = TYPE_BY_PREFIX[m[1]];
  if (type === 'choice') {
    const [label, ...options] = m[2].split('|').map((s) => s.trim()).filter(Boolean);
    return { key: (label || '').toLowerCase(), label: label || 'Вариант', type, options };
  }
  const label = m[2].trim();
  return { key: label.toLowerCase(), label, type };
}

/** Поля шаблона в порядке появления, без повторов */
export function parseScriptFields(text: string): ScriptField[] {
  const seen = new Map<string, ScriptField>();
  for (const m of text.matchAll(PLACEHOLDER_RE)) {
    const field = parsePlaceholder(m[1]);
    if (field.key && !seen.has(field.key)) seen.set(field.key, field);
  }
  return Array.from(seen.values());
}

/**
 * Подстановка значений (уже отформатированных) по ключу поля.
 * Незаполненное поле остается «[Подпись]» — без служебного типа.
 */
export function applyScriptFields(text: string, values: Record<string, string> = {}): string {
  return text.replace(PLACEHOLDER_RE, (_whole, inner: string) => {
    const field = parsePlaceholder(inner);
    const value = (values[field.key] || '').trim();
    return value || `[${field.label}]`;
  });
}

/** Подписи незаполненных полей: «[Подпись]» и «[дата:Подпись]» → «Подпись» */
export function fieldLabelsOf(text: string): string[] {
  return Array.from(text.matchAll(PLACEHOLDER_RE), (m) => parsePlaceholder(m[1]).label);
}

const MONTHS_GENITIVE = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

/** Разбор «ГГГГ-ММ-ДД» без часового пояса */
function parseDateOnly(value: string): { y: number; m: number; d: number } | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function dayNumber(y: number, m: number, d: number): number {
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** «30 ноября (завтра)», «3 декабря (среда)»; день недели и «сегодня» — по календарю устройства */
export function formatFieldDate(value: string, now: Date = new Date()): string {
  const p = parseDateOnly(value);
  if (!p) return '';
  const diff = dayNumber(p.y, p.m, p.d) - dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const relative =
    diff === 0
      ? 'сегодня'
      : diff === 1
      ? 'завтра'
      : diff === 2
      ? 'послезавтра'
      : WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
  const year = p.y !== now.getFullYear() ? ` ${p.y}` : '';
  return `${p.d} ${MONTHS_GENITIVE[p.m - 1]}${year} (${relative})`;
}

function formatTime(value: string): string {
  const m = (value || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

/**
 * Значение поля для текста сообщения. Хранимые значения:
 * date — «ГГГГ-ММ-ДД», time — «чч:мм», timeRange — «чч:мм-чч:мм», datetime — «ГГГГ-ММ-ДДTчч:мм».
 */
export function formatFieldValue(field: Pick<ScriptField, 'type'>, raw: string | null | undefined, now: Date = new Date()): string {
  const value = (raw || '').trim();
  if (!value) return '';
  switch (field.type) {
    case 'date':
      return formatFieldDate(value, now);
    case 'time':
      return formatTime(value);
    case 'timeRange': {
      const [from, to] = value.split('-').map(formatTime);
      if (from && to) return `${from}–${to}`;
      return from || to || '';
    }
    case 'datetime': {
      const date = formatFieldDate(value, now);
      const time = formatTime(value.split('T')[1] || '');
      if (date && time) return `${date} в ${time}`;
      return date || '';
    }
    default:
      return value;
  }
}

/** Значение «ГГГГ-ММ-ДД» для даты через N дней от сегодня (по календарю устройства) */
export function dateInputValue(daysFromToday: number, now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromToday);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Значения по умолчанию из договоренности с клиентом (дата встречи лида): первому полю
 * каждого типа — дата, время, интервал «время — плюс час» или дата и время.
 */
export function defaultFieldValues(fields: ScriptField[], appointmentIso: string | null | undefined): Record<string, string> {
  const values: Record<string, string> = {};
  if (!appointmentIso) return values;
  const at = new Date(appointmentIso);
  if (Number.isNaN(at.getTime())) return values;
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const end = new Date(at.getTime() + 3_600_000);
  const timeEnd = `${pad(end.getHours())}:${pad(end.getMinutes())}`;
  const used = new Set<ScriptFieldType>();
  for (const f of fields) {
    if (used.has(f.type)) continue;
    if (f.type === 'date') values[f.key] = date;
    else if (f.type === 'time') values[f.key] = time;
    else if (f.type === 'timeRange') values[f.key] = `${time}-${timeEnd}`;
    else if (f.type === 'datetime') values[f.key] = `${date}T${time}`;
    else continue;
    used.add(f.type);
  }
  return values;
}
