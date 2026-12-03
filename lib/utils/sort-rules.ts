/**
 * Многоуровневая сортировка таблиц (DataJournal): список уровней «поле + направление».
 * Сначала строки сравниваются по первому уровню, при равенстве — по второму и т. д.
 * Пустые значения всегда в конце, в любом направлении. Файл чистый (проверка — verify-kanban-order).
 */
export type SortOrder = 'asc' | 'desc';

export interface SortRule {
  field: string;
  order: SortOrder;
}

/** Не больше уровней сортировки */
export const SORT_LEVELS_MAX = 4;

const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

/**
 * Один общий сравниватель строк: `localeCompare` с языком и параметрами при каждом вызове заново
 * строит правила сравнения и на тысячах строк в разы медленнее готового `Intl.Collator`.
 */
export const RU_COLLATOR = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

/** Сравнение двух непустых значений: числа — как числа, остальное — по-русски с учетом цифр */
export function compareSortValues(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return RU_COLLATOR.compare(String(a), String(b));
}

/** Отсортированная копия строк; без уровней — исходный порядок */
export function sortRows<T extends Record<string, any>>(
  rows: readonly T[],
  rules: readonly SortRule[],
  valueOf: (row: T, field: string) => unknown = (row, field) => row[field]
): T[] {
  if (rules.length === 0) return [...rows];
  return [...rows].sort((x, y) => {
    for (const rule of rules) {
      const a = valueOf(x, rule.field);
      const b = valueOf(y, rule.field);
      const aEmpty = isEmpty(a);
      const bEmpty = isEmpty(b);
      if (aEmpty && bEmpty) continue;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      const diff = compareSortValues(a, b);
      if (diff !== 0) return rule.order === 'asc' ? diff : -diff;
    }
    return 0;
  });
}

/**
 * Нажатие на заголовок колонки: одна сортировка по этой колонке — по возрастанию, затем по убыванию,
 * затем выключить. Многоуровневая сортировка настраивается в окне «Фильтры и сортировка».
 */
export function cycleHeaderSort(rules: readonly SortRule[], field: string): SortRule[] {
  const current = rules.length === 1 && rules[0].field === field ? rules[0] : null;
  if (!current) return [{ field, order: 'asc' }];
  if (current.order === 'asc') return [{ field, order: 'desc' }];
  return [];
}

/** Сохраненные уровни из localStorage; мусор и неизвестные поля отбрасываются */
export function parseSortRules(raw: string | null | undefined, knownFields?: readonly string[]): SortRule[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed
      .filter(
        (r): r is SortRule =>
          r && typeof r.field === 'string' && (r.order === 'asc' || r.order === 'desc') && (!knownFields || knownFields.includes(r.field))
      )
      .filter((r) => (seen.has(r.field) ? false : (seen.add(r.field), true)))
      .slice(0, SORT_LEVELS_MAX)
      .map((r) => ({ field: r.field, order: r.order }));
  } catch {
    return [];
  }
}

/** Размеры страницы таблиц и карточек */
export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 25;

/** Сохраненный размер страницы: только из списка, иначе — по умолчанию */
export function parsePageSize(raw: string | null | undefined): number {
  const n = Number(raw);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_PAGE_SIZE;
}
