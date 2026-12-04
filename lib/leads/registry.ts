/**
 * Реестр лидов в серверном режиме таблицы: колонки представления crm_leads_registry (миграция 069),
 * по которым сервер ищет, фильтрует и сортирует, и фильтр «Оператор» по кодам номера.
 * Файл чистый (только относительные импорты): его проверяет scripts/verify-registry-query.mjs.
 */
import type { RegistrySpec } from '../registry/query.ts';
import type { SortRule } from '../utils/sort-rules.ts';
import { LEAD_STATUSES } from './status-rules.ts';

export const LEADS_REGISTRY_VIEW = 'crm_leads_registry';

/** Ключ колонки DataJournal на странице «Лиды» → колонка представления */
export const LEADS_REGISTRY_SPEC: RegistrySpec = {
  tiebreaker: 'lead_id',
  columns: {
    lead_id: { column: 'lead_id', kind: 'uuid', searchColumn: 'lead_id_text' },
    client_name: { column: 'client_name', kind: 'text' },
    point_name: { column: 'point_name', kind: 'text' },
    instagram: { column: 'instagram', kind: 'text' },
    phone: { column: 'phone', kind: 'text', phone: true },
    // Сортировка по статусу — порядок воронки (порядок значений enum lead_status)
    status: { column: 'status', kind: 'enum', values: LEAD_STATUSES, searchColumn: 'status_text' },
    next_step: { column: 'next_step_at', kind: 'date' },
    assigned_to: { column: 'assigned_to', kind: 'uuid', sortColumn: 'assigned_name', searchColumn: 'assigned_name' },
    preferred_plan_id: { column: 'preferred_plan_id', kind: 'text', sortColumn: false },
    owner_name: { column: 'owner_name', kind: 'text' },
    address: { column: 'address', kind: 'text' },
    created_at: { column: 'created_at', kind: 'date' },
    comment: { column: 'comment', kind: 'text', sortColumn: false },
  },
};

/** Колонка «Оператор» вычисляется по коду номера: фильтр применяет маршрут, сортировки нет */
export const LEADS_OPERATOR_FILTER = 'operator';

/** Общий поиск: имя, номер, Instagram, комментарий, анкета, статус и имя ответственного */
export const LEADS_SEARCH_COLUMNS = [
  'client_name',
  'phone',
  'instagram',
  'comment',
  'point_name',
  'owner_name',
  'address',
  'status_text',
  'assigned_name',
] as const;

/** Порядок по умолчанию: новые сверху; вкладка «На сегодня» — по сроку шага, самые давние первыми */
export function defaultLeadsSort(tab: string): SortRule[] {
  return tab === 'today' ? [{ field: 'next_step', order: 'asc' }] : [{ field: 'created_at', order: 'desc' }];
}

/**
 * Условие фильтра «Оператор» для `.or()` по коду номера phone_prefix (первые 3 цифры национального
 * номера +996): выбранные операторы — их коды, '' («Не определен») — номер без кода или с кодом,
 * которого нет ни у одного оператора. null — ни одного допустимого значения.
 */
export function operatorFilterCondition(
  selected: readonly string[],
  lists: Readonly<Record<string, readonly string[]>>
): string | null {
  const valid = (codes: readonly string[] | undefined) => (codes || []).filter((c) => /^\d{3}$/.test(c));
  const codes = new Set<string>();
  for (const id of selected) if (id && lists[id]) for (const code of valid(lists[id])) codes.add(code);
  const parts: string[] = [];
  if (codes.size > 0) parts.push(`phone_prefix.in.(${Array.from(codes).sort().join(',')})`);
  if (selected.includes('')) {
    const all = Array.from(new Set(Object.values(lists).flatMap((l) => valid(l)))).sort();
    parts.push('phone_prefix.is.null');
    if (all.length > 0) parts.push(`phone_prefix.not.in.(${all.join(',')})`);
  }
  return parts.length > 0 ? parts.join(',') : null;
}
