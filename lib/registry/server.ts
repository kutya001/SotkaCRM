/**
 * Серверный режим таблиц: запрос реестра (lib/registry/query.ts) применяется к выборке PostgREST.
 * Колонки — только из описания реестра (RegistrySpec): ключ колонки DataJournal → колонка представления,
 * тип для фильтра, колонки сортировки и поиска. Неизвестные ключи и значения отбрасываются, а не уходят в базу.
 */
import { ilikeAnyFilter, postgrestIlikeValue } from '@/lib/api/search';
import type { SortRule } from '@/lib/utils/sort-rules';
import {
  bishkekDateBound,
  nationalSearchDigits,
  type RegistryColumnFilter,
  type RegistryColumnSpec,
  type RegistryFilters,
  type RegistrySpec,
} from './query';

import { PG_UUID_REGEX as UUID_RE } from '@/lib/validations';

/** Значение для списка `in.(…)`: в двойных кавычках, без кавычек и обратной черты внутри */
export function postgrestListValue(value: string): string {
  return `"${value.replace(/["\\]/g, ' ')}"`;
}

/**
 * Условие «значение из списка или не указано» для `.or()`; null — ни одного допустимого значения.
 * Пустые поля сервис пишет как null (пустая строка в форме → null), поэтому «не указано» — is.null.
 */
export function selectedValuesCondition(spec: RegistryColumnSpec, values: readonly string[]): string | null {
  const hasEmpty = values.includes('');
  let list = values.filter((v) => v !== '');
  if (spec.kind === 'uuid') list = list.filter((v) => UUID_RE.test(v));
  if (spec.kind === 'enum' && spec.values) list = list.filter((v) => spec.values!.includes(v));
  if (spec.kind === 'number') list = list.filter((v) => Number.isFinite(Number(v)));
  const parts: string[] = [];
  if (spec.kind === 'boolean') {
    // Да / нет — is.true / is.false (in.(…) для boolean не нужен)
    for (const v of ['true', 'false'] as const) if (list.includes(v)) parts.push(`${spec.column}.is.${v}`);
  } else if (list.length > 0) {
    parts.push(`${spec.column}.in.(${list.map(postgrestListValue).join(',')})`);
  }
  if (hasEmpty) parts.push(`${spec.column}.is.null`);
  return parts.length > 0 ? parts.join(',') : null;
}

/* Выборка PostgREST: методы фильтра вызываются по имени колонки из описания, типы колонок здесь не известны */
type AnyQuery = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Отбор, в который не попадает ни одна запись (выбраны только недопустимые значения) */
function emptySelection(q: AnyQuery, column: string): AnyQuery {
  return q.is(column, null).not(column, 'is', null);
}

function applyColumnFilter(q: AnyQuery, spec: RegistryColumnSpec, f: RegistryColumnFilter): AnyQuery {
  if (f.selectedValues && f.selectedValues.length > 0) {
    const condition = selectedValuesCondition(spec, f.selectedValues);
    q = condition ? q.or(condition) : emptySelection(q, spec.column);
  }

  const search = f.search?.trim();
  const searchColumn = spec.searchColumn ?? (spec.kind === 'text' ? spec.column : null);
  if (search && searchColumn) {
    const digits = spec.phone ? nationalSearchDigits(search) : null;
    // postgrestIlikeValue — "%…%" в кавычках для .or(); здесь значение без кавычек
    q = q.ilike(searchColumn, postgrestIlikeValue(digits ?? search).slice(1, -1));
  }

  const min = f.rangeMin !== undefined && f.rangeMin !== '' ? String(f.rangeMin) : null;
  const max = f.rangeMax !== undefined && f.rangeMax !== '' ? String(f.rangeMax) : null;
  if (spec.kind === 'number') {
    if (min !== null && Number.isFinite(Number(min))) q = q.gte(spec.column, Number(min));
    if (max !== null && Number.isFinite(Number(max))) q = q.lte(spec.column, Number(max));
  } else if (spec.kind === 'date') {
    const from = min ? bishkekDateBound(min, 'start') : null;
    const to = max ? bishkekDateBound(max, 'end') : null;
    if (from) q = q.gte(spec.column, from);
    if (to) q = q.lte(spec.column, to);
  }
  return q;
}

/** Фильтры колонок по описанию реестра; ключи вне описания пропускаются (их применяет маршрут) */
export function applyRegistryFilters<Q>(query: Q, filters: RegistryFilters, spec: RegistrySpec): Q {
  let q = query as AnyQuery;
  for (const [key, f] of Object.entries(filters)) {
    const col = spec.columns[key];
    if (col) q = applyColumnFilter(q, col, f);
  }
  return q as Q;
}

/**
 * Уровни сортировки (пустые значения — в конце в любом направлении, как в DataJournal);
 * без уровней — `fallback`. Последним всегда идет второй ключ описания.
 */
export function applyRegistrySort<Q>(query: Q, rules: readonly SortRule[], spec: RegistrySpec, fallback: readonly SortRule[]): Q {
  let q = query as AnyQuery;
  const used = new Set<string>();
  for (const rule of rules.length > 0 ? rules : fallback) {
    const col = spec.columns[rule.field];
    if (!col || col.sortColumn === false) continue;
    const sortColumn = col.sortColumn ?? col.column;
    if (used.has(sortColumn)) continue;
    used.add(sortColumn);
    q = q.order(sortColumn, { ascending: rule.order === 'asc', nullsFirst: false });
  }
  if (!used.has(spec.tiebreaker)) q = q.order(spec.tiebreaker, { ascending: true });
  return q as Q;
}

/**
 * Общий поиск: подстрока в любой из текстовых колонок; запрос-номер — еще и по цифрам номера
 * без кода страны и ведущего нуля (колонка phoneColumn).
 */
export function applyRegistrySearch<Q>(
  query: Q,
  search: string,
  options: { textColumns: readonly string[]; phoneColumn?: string }
): Q {
  const text = search.trim();
  if (!text) return query;
  const conditions = [ilikeAnyFilter(options.textColumns, text)];
  const digits = options.phoneColumn ? nationalSearchDigits(text) : null;
  if (digits && options.phoneColumn) conditions.push(`${options.phoneColumn}.ilike.${postgrestIlikeValue(digits)}`);
  return (query as AnyQuery).or(conditions.join(',')) as Q;
}

/** Ответ PostgREST на смещение за концом выборки */
const RANGE_NOT_SATISFIABLE = 'PGRST103';

export interface RegistryPageRequest {
  /** Сервисный клиент Supabase (права и область данных уже проверены) */
  client: unknown;
  /** Представление реестра */
  view: string;
  /** Колонки строки через запятую */
  columns: string;
  /** Колонка для запроса одного итога */
  keyColumn: string;
  /** Отбор строк: область данных, вкладка, фильтры страницы и колонок, поиск — один для страницы и итога */
  narrow: (query: AnyQuery) => AnyQuery;
  /** Уровни сортировки (applyRegistrySort) */
  order: (query: AnyQuery) => AnyQuery;
  page: number;
  limit: number;
}

/**
 * Страница реестра и итог отбора. Страница за концом списка (записи удалили или отбор сузился) —
 * пустая страница и настоящий итог, а не ошибка: таблица сама перейдет на последнюю страницу.
 */
export async function fetchRegistryPage<Row>({
  client,
  view,
  columns,
  keyColumn,
  narrow,
  order,
  page,
  limit,
}: RegistryPageRequest): Promise<{ rows: Row[]; total: number }> {
  const db = client as AnyQuery;
  const from = (page - 1) * limit;
  const { data, count, error } = await order(narrow(db.from(view).select(columns, { count: 'exact' }))).range(from, from + limit - 1);
  if (error?.code === RANGE_NOT_SATISFIABLE) {
    const { count: total, error: countError } = await narrow(db.from(view).select(keyColumn, { count: 'exact', head: true }));
    if (countError) throw countError;
    return { rows: [], total: total || 0 };
  }
  if (error) throw error;
  return { rows: (data || []) as Row[], total: count || 0 };
}

