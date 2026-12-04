'use client';

/** Фильтры колонок: активность, счетчик, варианты, всплывающее окно фильтра, задержка поиска (часть DataJournal) */
import * as React from 'react';
import { Search, Filter, RotateCcw, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { ColumnDef, ColumnFilterState } from './types';
import { formatPlainValue } from './values';
import { PIPELINE_STATUS_OPTIONS, SEARCH_DEBOUNCE_MS } from './constants';

export function isColumnFilterActive(f?: ColumnFilterState): boolean {
  if (!f) return false;
  if (f.search && f.search.trim().length > 0) return true;
  if (f.selectedValues && f.selectedValues.length > 0) return true;
  if (f.rangeMin !== undefined && f.rangeMin !== '') return true;
  if (f.rangeMax !== undefined && f.rangeMax !== '') return true;
  return false;
}

export function getColumnFilterBadgeCount(f?: ColumnFilterState): number {
  if (!f) return 0;
  if (f.selectedValues && f.selectedValues.length > 0) {
    return f.selectedValues.length;
  }
  let count = 0;
  if (f.search && f.search.trim().length > 0) count++;
  if ((f.rangeMin !== undefined && f.rangeMin !== '') || (f.rangeMax !== undefined && f.rangeMax !== '')) {
    count++;
  }
  return count;
}

/** Значение с задержкой; очистка (пустая строка) применяется сразу */
export function useDebouncedSearch(value: string, delayMs = SEARCH_DEBOUNCE_MS): string {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    if (value.trim() === '') {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Число строк по каждому значению колонки — один проход по данным вместо прохода на каждый вариант */
function countByValue<T extends Record<string, any>>(data: T[], key: keyof T | string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const d of data) {
    const v = String(d[key as keyof T] ?? '');
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  return counts;
}

/**
 * Варианты фильтра колонки. remote — серверный режим: в data только одна страница, поэтому числа
 * по вариантам не показываются, а варианты из данных не извлекаются (только заданные колонкой).
 */
export function getColumnFilterOptions<T extends Record<string, any>>(
  col: ColumnDef<T>,
  data: T[],
  remote = false
): { value: string; label: string; count?: number }[] {
  if (remote) {
    if (col.filterOptions && col.filterOptions.length > 0) return col.filterOptions.map((o) => ({ ...o }));
    const statuses = col.statusOptions && col.statusOptions.length > 0 ? col.statusOptions : col.type === 'status' ? PIPELINE_STATUS_OPTIONS : [];
    return statuses.map((o) => ({ value: o.value, label: o.label }));
  }
  if (col.filterOptions && col.filterOptions.length > 0) {
    const counts = countByValue(data, col.key);
    return col.filterOptions.map((opt) => ({ ...opt, count: counts.get(opt.value) || 0 }));
  }

  if (col.statusOptions && col.statusOptions.length > 0) {
    const counts = countByValue(data, col.key);
    return col.statusOptions.map((opt) => ({ value: opt.value, label: opt.label, count: counts.get(opt.value) || 0 }));
  }

  if (col.type === 'status') {
    const counts = countByValue(data, col.key);
    return PIPELINE_STATUS_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label, count: counts.get(opt.value) || 0 }));
  }

  // Автоматическое извлечение категориальных значений из данных
  const counts = new Map<string, number>();
  for (const item of data) {
    const val = item[col.key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      const strVal = String(val);
      counts.set(strVal, (counts.get(strVal) || 0) + 1);
    }
  }

  // Если уникальных значений <= 35, возвращаем их как чекбоксы
  if (counts.size > 0 && counts.size <= 35) {
    return Array.from(counts.entries()).map(([value, count]) => ({
      value,
      label: formatPlainValue(col, value),
      count,
    }));
  }

  return [];
}

interface ColumnFilterPopoverProps<T extends Record<string, any>> {
  column: ColumnDef<T>;
  filterState: ColumnFilterState;
  onUpdate: (updates: Partial<ColumnFilterState>) => void;
  onReset: () => void;
  onClose: () => void;
  options: { value: string; label: string; count?: number }[];
  isRightAligned?: boolean;
  /** Положение кнопки воронки: окно открывается поверх страницы и не обрезается рамкой таблицы */
  anchor: { top: number; bottom: number; left: number; right: number };
  panelRef: React.RefObject<HTMLDivElement | null>;
}

export function ColumnFilterPopover<T extends Record<string, any>>({
  column,
  filterState,
  onUpdate,
  onReset,
  onClose,
  options,
  isRightAligned,
  anchor,
  panelRef,
}: ColumnFilterPopoverProps<T>) {
  const [optionSearch, setOptionSearch] = React.useState('');
  // Под кнопкой, если помещается, иначе над ней; по горизонтали — в пределах экрана
  const [place, setPlace] = React.useState<React.CSSProperties | null>(null);
  React.useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const left = Math.max(8, Math.min(isRightAligned ? anchor.right - width : anchor.left, vw - width - 8));
    const below = vh - anchor.bottom - 16;
    const above = anchor.top - 16;
    setPlace(
      height <= below || below >= above
        ? { top: anchor.bottom + 8, left, maxHeight: below }
        : { bottom: vh - anchor.top + 8, left, maxHeight: above }
    );
  }, [anchor, isRightAligned, panelRef]);
  const isActive = isColumnFilterActive(filterState);

  const filteredOptions = React.useMemo(() => {
    if (!optionSearch.trim()) return options;
    const q = optionSearch.toLowerCase();
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, optionSearch]);

  const isNumeric =
    column.type === 'number' || column.type === 'currency' || column.filterType === 'range';
  const isDate = column.type === 'date' || column.filterType === 'dateRange';

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={`Фильтр: ${column.label}`}
      onClick={(e) => e.stopPropagation()}
      style={{ position: 'fixed', ...(place || { top: anchor.bottom + 8, left: anchor.left }), visibility: place ? 'visible' : 'hidden' }}
      className="z-50 w-72 sm:w-80 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain p-3.5 rounded-2xl backdrop-blur-2xl bg-white/95 dark:bg-zinc-900/95 border border-zinc-200/80 dark:border-zinc-800 shadow-2xl space-y-3 animate-in fade-in zoom-in-95 duration-100"
    >
      {/* Шапка поповера */}
      <div className="flex items-center justify-between pb-2 border-b border-zinc-200/60 dark:border-zinc-800/60">
        <div className="flex items-center gap-2 min-w-0">
          <Filter className="w-3.5 h-3.5 text-blue-500 flex-shrink-0" strokeWidth={2} />
          <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
            {column.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
          title="Закрыть"
        >
          <X className="w-3.5 h-3.5" strokeWidth={2} />
        </button>
      </div>

      {/* 1. Числовой диапазон (От / До) */}
      {isNumeric && (
        <div className="space-y-1.5">
          <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 block">
            Диапазон чисел:
          </span>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">От</label>
              <input
                type="number"
                placeholder="Мин."
                value={filterState.rangeMin ?? ''}
                onChange={(e) => onUpdate({ rangeMin: e.target.value })}
                className="w-full h-8 px-2.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">До</label>
              <input
                type="number"
                placeholder="Макс."
                value={filterState.rangeMax ?? ''}
                onChange={(e) => onUpdate({ rangeMax: e.target.value })}
                className="w-full h-8 px-2.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>
      )}

      {/* 2. Календарный диапазон дат (С даты / По дату) */}
      {isDate && (
        <div className="space-y-1.5">
          <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 block">
            Период дат:
          </span>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">С даты</label>
              <input
                type="date"
                value={filterState.rangeMin ?? ''}
                onChange={(e) => onUpdate({ rangeMin: e.target.value })}
                className="w-full h-8 px-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">По дату</label>
              <input
                type="date"
                value={filterState.rangeMax ?? ''}
                onChange={(e) => onUpdate({ rangeMax: e.target.value })}
                className="w-full h-8 px-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>
      )}

      {/* 3. Текстовый поиск по подстроке */}
      {!isNumeric && !isDate && (
        <div className="space-y-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Поиск по подстроке..."
              value={filterState.search ?? ''}
              onChange={(e) => onUpdate({ search: e.target.value })}
              className="w-full h-8 pl-8 pr-7 text-xs rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            {filterState.search && (
              <button
                type="button"
                onClick={() => onUpdate({ search: '' })}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4. Чекбоксы уникальных/категориальных значений */}
      {options.length > 0 && (
        <div className="space-y-1.5 pt-1 border-t border-zinc-200/50 dark:border-zinc-800/50">
          <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="font-semibold">Категории:</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdate({
                    selectedValues: options.map((o) => o.value),
                  })
                }
                className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-medium"
              >
                Все
              </button>
              <span>•</span>
              <button
                type="button"
                onClick={() => onUpdate({ selectedValues: [] })}
                className="text-[11px] text-zinc-500 hover:underline font-medium"
              >
                Снять
              </button>
            </div>
          </div>

          {options.length > 6 && (
            <div className="relative">
              <input
                type="text"
                placeholder="Фильтр списка вариантов..."
                value={optionSearch}
                onChange={(e) => setOptionSearch(e.target.value)}
                className="w-full h-7 px-2.5 text-[11px] rounded-md bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
              />
            </div>
          )}

          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
            {filteredOptions.map((opt) => {
              const selected = (filterState.selectedValues || []).includes(opt.value);
              return (
                <label
                  key={opt.value}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/60 cursor-pointer text-xs transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={(e) => {
                        const current = filterState.selectedValues || [];
                        const next = e.target.checked
                          ? [...current, opt.value]
                          : current.filter((v) => v !== opt.value);
                        onUpdate({ selectedValues: next });
                      }}
                      className="rounded border-zinc-300 dark:border-zinc-700 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                    />
                    <span className="truncate text-zinc-800 dark:text-zinc-200">
                      {opt.label}
                    </span>
                  </div>
                  {opt.count !== undefined && (
                    <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 flex-shrink-0">
                      {opt.count}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Подвал поповера */}
      <div className="flex items-center justify-between pt-2 border-t border-zinc-200/60 dark:border-zinc-800/60">
        <button
          type="button"
          disabled={!isActive}
          onClick={onReset}
          className="text-xs text-rose-600 dark:text-rose-400 hover:text-rose-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 font-medium transition-colors"
        >
          <RotateCcw className="w-3 h-3" strokeWidth={2} />
          <span>Сбросить фильтр</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="h-7 px-3 rounded-lg bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 transition-opacity"
        >
          Готово
        </button>
      </div>
    </div>,
    document.body
  );
}
