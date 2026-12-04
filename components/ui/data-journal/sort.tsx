'use client';

/** Редактор уровней сортировки (часть DataJournal) */
import { ArrowUpDown, ArrowUp, ArrowDown, Plus, X } from 'lucide-react';
import { SORT_LEVELS_MAX, type SortRule } from '@/lib/utils/sort-rules';
import { cn } from '@/lib/utils/cn';
import type { ColumnDef } from './types';

/** Подписи направления сортировки по типу колонки */
function sortOrderLabels<T>(col: ColumnDef<T> | undefined): { asc: string; desc: string } {
  if (col?.type === 'date' || col?.type === 'datetime' || col?.type === 'month' || col?.filterType === 'dateRange') {
    return { asc: 'Сначала старые', desc: 'Сначала новые' };
  }
  if (col?.type === 'number' || col?.type === 'currency' || col?.filterType === 'range') {
    return { asc: 'По возрастанию', desc: 'По убыванию' };
  }
  return { asc: 'А → Я', desc: 'Я → А' };
}

/**
 * Раздел «Сортировка» окна «Фильтры и сортировка»: уровни «поле + направление» (до SORT_LEVELS_MAX),
 * быстрые варианты «Сначала новые» / «Сначала старые» по дате записи.
 */
export function SortRulesEditor<T extends Record<string, any>>({
  columns,
  rules,
  onChange,
}: {
  columns: ColumnDef<T>[];
  rules: SortRule[];
  onChange: (rules: SortRule[]) => void;
}) {
  const sortable = columns.filter((c) => c.sortable !== false && c.key !== 'actions');
  if (sortable.length === 0) return null;
  // Дата записи для быстрых вариантов: «Поступил» / created_at или первая колонка-дата
  const dateCol =
    sortable.find((c) => c.key === 'created_at') ||
    sortable.find((c) => c.type === 'datetime' || c.type === 'date');
  const isPreset = (order: 'asc' | 'desc') =>
    Boolean(dateCol) && rules.length === 1 && rules[0].field === dateCol!.key && rules[0].order === order;
  const unused = sortable.filter((c) => !rules.some((r) => r.field === c.key));
  const chip = (active: boolean) =>
    cn(
      'h-8 px-3 rounded-xl text-xs font-semibold border transition-colors',
      active
        ? 'bg-zinc-900 text-white border-transparent dark:bg-white dark:text-zinc-900'
        : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
    );

  return (
    <div className="rounded-xl border border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/30 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
          <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
          Сортировка
        </span>
        {rules.length > 0 ? (
          <button type="button" onClick={() => onChange([])} className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline">
            Сбросить сортировку
          </button>
        ) : (
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Порядок по умолчанию</span>
        )}
      </div>

      {dateCol && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={chip(isPreset('desc'))} onClick={() => onChange([{ field: dateCol.key, order: 'desc' }])}>
            Сначала новые
          </button>
          <button type="button" className={chip(isPreset('asc'))} onClick={() => onChange([{ field: dateCol.key, order: 'asc' }])}>
            Сначала старые
          </button>
        </div>
      )}

      {rules.map((rule, index) => {
        const col = sortable.find((c) => c.key === rule.field);
        const labels = sortOrderLabels(col);
        const choices = sortable.filter((c) => c.key === rule.field || !rules.some((r) => r.field === c.key));
        const update = (patch: Partial<SortRule>) => onChange(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
        return (
          // Уровень — две строки: номер, поле и «убрать»; ниже — направление на всю ширину
          <div key={`${rule.field}-${index}`} className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-zinc-200 dark:bg-zinc-700 text-[10px] font-bold text-zinc-700 dark:text-zinc-200 flex items-center justify-center flex-shrink-0">
                {index + 1}
              </span>
              <select
                value={rule.field}
                onChange={(e) => update({ field: e.target.value })}
                className="h-8 min-w-0 flex-1 px-2 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
                aria-label={`Уровень ${index + 1}: поле`}
              >
                {choices.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onChange(rules.filter((_, i) => i !== index))}
                className="h-8 w-8 rounded-xl flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-rose-500 dark:hover:text-rose-500 hover:bg-rose-500/10 flex-shrink-0"
                title="Убрать уровень"
                aria-label={`Убрать уровень ${index + 1}`}
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            </div>
            <div className="ml-[26px] grid grid-cols-2 rounded-xl bg-zinc-200/60 dark:bg-zinc-800/60 p-0.5">
              {(['asc', 'desc'] as const).map((order) => (
                <button
                  key={order}
                  type="button"
                  onClick={() => update({ order })}
                  aria-pressed={rule.order === order}
                  className={cn(
                    'h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors',
                    rule.order === order
                      ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                  )}
                >
                  {order === 'asc' ? <ArrowUp className="w-3 h-3" strokeWidth={2} /> : <ArrowDown className="w-3 h-3" strokeWidth={2} />}
                  {labels[order]}
                </button>
              ))}
            </div>
          </div>
        );
      })}

      {rules.length < SORT_LEVELS_MAX && unused.length > 0 && (
        <button
          type="button"
          onClick={() => onChange([...rules, { field: unused[0].key, order: 'asc' }])}
          className="h-8 px-3 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          {rules.length === 0 ? 'Сортировать по полю' : 'Добавить уровень'}
        </button>
      )}
    </div>
  );
}
