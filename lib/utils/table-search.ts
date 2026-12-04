/**
 * Общий поиск по таблице (DataJournal): текст строки и номера телефонов в нескольких формах,
 * чтобы находились «0700 123 456», «+996 700 123 456» и «700123456», а связанные записи (сотрудник и т. п.) —
 * по имени, а не «[object Object]». Файл чистый: используется в браузере и в scripts/verify-consultant-phone.mjs.
 */
import { digitsOnly, splitFullNumber } from './phone.ts';

/** Поля объекта, по которым ищется связанная запись */
const NAME_KEYS = ['full_name', 'short_name', 'name', 'label', 'title', 'client_name', 'login'] as const;

/** Текст значения для поиска: примитив — как есть, объект — по имени, массив — по элементам */
export function searchableText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (Array.isArray(val)) return val.map(searchableText).filter(Boolean).join(' ');
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return NAME_KEYS.map((k) => (typeof obj[k] === 'string' ? (obj[k] as string) : '')).filter(Boolean).join(' ');
  }
  return String(val);
}

/**
 * Формы номера для поиска через пробел: с кодом страны, национальный, с ведущим нулем
 * (для России и Казахстана — еще с «8»): «996700123456 700123456 0700123456».
 */
export function phoneSearchForms(raw: unknown): string {
  const digits = digitsOnly(raw);
  if (!digits) return '';
  const parts = splitFullNumber(digits);
  if (!parts) return digits;
  const forms = [`${parts.countryCode}${parts.national}`, parts.national, `0${parts.national}`];
  if (parts.countryCode === '7') forms.push(`8${parts.national}`);
  return forms.join(' ');
}

/** Запрос похож на номер — только цифры, пробелы, «+», «-», скобки и точки, не меньше 3 цифр: его цифры */
export function phoneQueryDigits(query: string): string | null {
  const q = query.trim();
  if (!q || !/^[\d\s()+\-.]+$/.test(q)) return null;
  const digits = digitsOnly(q);
  return digits.length >= 3 ? digits : null;
}

export interface RowSearchEntry {
  /** Все значения строки в нижнем регистре */
  text: string;
  /** Формы номеров телефонов строки (phoneSearchForms) */
  phones: string;
}

/** Совпадает ли строка с запросом: по тексту или, если запрос — номер, по цифрам номера в любой форме */
export function rowMatchesSearch(entry: RowSearchEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (entry.text.includes(q)) return true;
  const digits = phoneQueryDigits(q);
  return digits !== null && entry.phones.includes(digits);
}
