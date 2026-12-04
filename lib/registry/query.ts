/**
 * Запрос реестра в серверном режиме таблиц (DataJournal `remote`): страница, размер страницы, поиск,
 * уровни сортировки и фильтры колонок. Один формат для браузера (кодирование в параметры URL)
 * и маршрута API (разбор с белым списком колонок).
 *
 * Файл чистый (без импортов с алиасом `@/`): используется в браузере, на сервере и в scripts/verify-registry-query.mjs.
 */
import { SORT_LEVELS_MAX, type SortRule } from '../utils/sort-rules.ts';
import { digitsOnly } from '../utils/phone.ts';

/** Фильтр одной колонки: подстрока, выбранные значения ('' — «не указано»), диапазон чисел или дат «ГГГГ-ММ-ДД» */
export interface RegistryColumnFilter {
  search?: string;
  selectedValues?: string[];
  rangeMin?: string | number;
  rangeMax?: string | number;
}

export type RegistryFilters = Record<string, RegistryColumnFilter>;

export interface RegistryQuery {
  /** Номер страницы с 1 */
  page: number;
  pageSize: number;
  /** Общий поиск (уже после задержки ввода) */
  search: string;
  sort: SortRule[];
  filters: RegistryFilters;
}

/** boolean — значения фильтра 'true' / 'false' */
export type RegistryColumnKind = 'text' | 'enum' | 'uuid' | 'number' | 'date' | 'boolean';

/** Колонка реестра на сервере: ключ колонки DataJournal → колонка представления базы */
export interface RegistryColumnSpec {
  /** Колонка для фильтра по значениям и диапазону */
  column: string;
  kind: RegistryColumnKind;
  /** Колонка сортировки (по умолчанию column); false — сервер по колонке не сортирует */
  sortColumn?: string | false;
  /** Колонка поиска подстроки в фильтре колонки (по умолчанию column у текстовых, у прочих поиска нет) */
  searchColumn?: string;
  /** Допустимые значения (enum): прочие отбрасываются, иначе база ответит ошибкой */
  values?: readonly string[];
  /** Номер без кода страны: «содержит» ищет по цифрам номера в любой записи (+996…, 0…) */
  phone?: boolean;
}

export interface RegistrySpec {
  columns: Record<string, RegistryColumnSpec>;
  /** Второй ключ сортировки: равные значения не перемешиваются между страницами */
  tiebreaker: string;
}

/** Поля, по которым сервер сортирует */
export function registrySortFields(spec: RegistrySpec): string[] {
  return Object.entries(spec.columns)
    .filter(([, c]) => c.sortColumn !== false)
    .map(([key]) => key);
}

/** Поля, фильтр которых принимает сервер (extra — колонки, которые маршрут фильтрует сам) */
export function registryFilterFields(spec: RegistrySpec, extra: readonly string[] = []): string[] {
  return [...Object.keys(spec.columns), ...extra];
}

/** Больше строк за запрос сервер не отдает (канбан берет одну страницу такого размера) */
export const REGISTRY_MAX_PAGE_SIZE = 500;
/** Строк на доске канбана в серверном режиме: больше — уточните поиск или фильтры */
export const REGISTRY_KANBAN_LIMIT = 500;
const MAX_SELECTED_VALUES = 200;
const MAX_TEXT_LENGTH = 200;

/** Активен ли фильтр колонки (пустые поля не считаются) */
export function isRegistryFilterActive(f: RegistryColumnFilter | undefined | null): boolean {
  if (!f) return false;
  return Boolean(
    (f.search && f.search.trim()) ||
      (f.selectedValues && f.selectedValues.length > 0) ||
      (f.rangeMin !== undefined && f.rangeMin !== '') ||
      (f.rangeMax !== undefined && f.rangeMax !== '')
  );
}

/** «created_at:desc,client_name:asc» */
export function encodeSortRules(rules: readonly SortRule[]): string {
  return rules.map((r) => `${r.field}:${r.order}`).join(',');
}

/** Уровни сортировки из параметра: только разрешенные поля, без повторов, не больше SORT_LEVELS_MAX */
export function parseSortParam(raw: string | null | undefined, allowed: readonly string[]): SortRule[] {
  if (!raw) return [];
  const allowedSet = new Set(allowed);
  const seen = new Set<string>();
  const rules: SortRule[] = [];
  for (const part of raw.split(',')) {
    const [field, order] = part.split(':').map((s) => s.trim());
    if (!field || !allowedSet.has(field) || seen.has(field)) continue;
    if (order !== 'asc' && order !== 'desc') continue;
    seen.add(field);
    rules.push({ field, order });
    if (rules.length >= SORT_LEVELS_MAX) break;
  }
  return rules;
}

const cleanText = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_TEXT_LENGTH) : '');
const cleanBound = (v: unknown): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'string' && v.trim() !== '') return v.trim().slice(0, 40);
  return undefined;
};

/** Только активные фильтры, без пустых полей — для компактного параметра URL */
export function compactFilters(filters: RegistryFilters): RegistryFilters {
  const out: RegistryFilters = {};
  for (const [key, f] of Object.entries(filters || {})) {
    if (!isRegistryFilterActive(f)) continue;
    const item: RegistryColumnFilter = {};
    if (f.search && f.search.trim()) item.search = f.search.trim();
    if (f.selectedValues && f.selectedValues.length > 0) item.selectedValues = [...f.selectedValues];
    if (f.rangeMin !== undefined && f.rangeMin !== '') item.rangeMin = f.rangeMin;
    if (f.rangeMax !== undefined && f.rangeMax !== '') item.rangeMax = f.rangeMax;
    out[key] = item;
  }
  return out;
}

/** Фильтры из параметра (JSON): только разрешенные колонки, строки и числа с ограничением длины */
export function parseFiltersParam(raw: string | null | undefined, allowed: readonly string[]): RegistryFilters {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const allowedSet = new Set(allowed);
  const out: RegistryFilters = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!allowedSet.has(key) || !value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const item: RegistryColumnFilter = {};
    const search = cleanText(v.search).trim();
    if (search) item.search = search;
    if (Array.isArray(v.selectedValues)) {
      const values = v.selectedValues
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.slice(0, MAX_TEXT_LENGTH))
        .slice(0, MAX_SELECTED_VALUES);
      if (values.length > 0) item.selectedValues = Array.from(new Set(values));
    }
    const min = cleanBound(v.rangeMin);
    const max = cleanBound(v.rangeMax);
    if (min !== undefined) item.rangeMin = min;
    if (max !== undefined) item.rangeMax = max;
    if (isRegistryFilterActive(item)) out[key] = item;
  }
  return out;
}

/** Номер страницы и размер из параметров (размер — от 1 до REGISTRY_MAX_PAGE_SIZE) */
export function parsePaging(params: URLSearchParams, defaultSize = 50): { page: number; limit: number } {
  const page = Math.max(1, Math.min(100_000, parseInt(params.get('page') || '1', 10) || 1));
  const limit = Math.min(REGISTRY_MAX_PAGE_SIZE, Math.max(1, parseInt(params.get('limit') || String(defaultSize), 10) || defaultSize));
  return { page, limit };
}

/** Параметры URL запроса реестра (пустые не передаются) */
export function registryQueryParams(q: RegistryQuery): Record<string, string | number> {
  const params: Record<string, string | number> = { page: q.page, limit: q.pageSize };
  if (q.search.trim()) params.search = q.search.trim();
  if (q.sort.length > 0) params.sort = encodeSortRules(q.sort);
  const filters = compactFilters(q.filters);
  if (Object.keys(filters).length > 0) params.filters = JSON.stringify(filters);
  return params;
}

/**
 * Цифры для поиска по номеру в колонке, где номер хранится без кода страны: запрос похож на номер
 * (цифры, пробелы, «+», «-», скобки, не меньше 3 цифр) — код 996 и ведущий 0 отбрасываются.
 * «+996 700 12» → «70012», «0700123» → «700123». Не номер — null.
 */
export function nationalSearchDigits(query: string): string | null {
  const q = query.trim();
  if (!q || !/^[\d\s()+\-.]+$/.test(q)) return null;
  let digits = digitsOnly(q);
  if (digits.length < 3) return null;
  // «+996…» — точно код страны; без «+» — только если цифр больше, чем в национальном номере (код 996 есть и у Beeline)
  if (digits.startsWith('996') && (q.startsWith('+') || digits.length > 9)) digits = digits.slice(3);
  else if (digits.startsWith('0') && digits.length >= 4) digits = digits.slice(1);
  return digits.length >= 3 ? digits : null;
}

/** Границы дня «ГГГГ-ММ-ДД» по Бишкеку (UTC+6) для фильтра диапазона дат */
export function bishkekDateBound(date: string, edge: 'start' | 'end'): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return edge === 'start' ? `${date}T00:00:00+06:00` : `${date}T23:59:59.999+06:00`;
}
