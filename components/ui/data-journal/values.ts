/** Текст и значения ячеек для показа, поиска и сортировки (часть DataJournal) */
import { formatDate, formatDateTime, formatMonth } from '@/lib/utils/format';
import type { ColumnDef } from './types';

/** Значение ячейки без renderCell: даты и месяцы форматируются по типу колонки */
export function formatPlainValue<T extends Record<string, any>>(col: ColumnDef<T>, val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  switch (col.type) {
    case 'date':
      return formatDate(val as string);
    case 'datetime':
      return formatDateTime(val as string);
    case 'month':
      return formatMonth(val as string);
    default:
      return String(val);
  }
}

/** Текст для заголовка карточки: примитив как есть, объект — по имени/названию */
export function columnTextValue<T extends Record<string, any>>(col: ColumnDef<T>, row: T): string | null {
  if (col.textValue) return col.textValue(row) || null;
  const val = row[col.key];
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'object') {
    const named = val.full_name ?? val.name ?? val.label ?? val.title ?? val.client_name;
    return named ? String(named) : null;
  }
  return String(val);
}
