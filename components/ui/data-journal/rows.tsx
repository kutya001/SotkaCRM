'use client';

/** Строка таблицы журнала (memo) и сравнение свойств (часть DataJournal) */
import * as React from 'react';
import { ChevronDown, Copy, Check, MoreHorizontal } from 'lucide-react';
import { createPortal } from 'react-dom';
import { type ToastType } from '@/components/ui/Toast';
import { formatPhoneDisplay } from '@/lib/utils/phone';
import { OperatorBadge } from '@/components/ui/OperatorBadge';
import type { StatusOption, ColumnDef, RowTone } from './types';
import { formatPlainValue } from './values';
import { PIPELINE_STATUS_OPTIONS, TABLE_ROW_GRID } from './constants';

interface DataJournalTableRowProps<T extends Record<string, any>> {
  row: T;
  rowKey: string;
  orderedColumns: ColumnDef<T>[];
  initialColumns: ColumnDef<T>[];
  enableSelection?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (rowKey: string, checked: boolean) => void;
  onRowClick?: (row: T) => void;
  /** Смена статуса: вернуть false, чтобы не показывать тост (например, открыт диалог причины) */
  onStatusChange?: (row: T, newStatus: string) => void | boolean | Promise<void | boolean>;
  /** Статусы, доступные для этой строки (пусто/null — только бейдж без смены) */
  getStatusOptions?: (row: T) => StatusOption[] | null | undefined;
  onAssignedChange?: (row: T, newAssigned: string | null) => void;
  customRowActions?: (row: T) => React.ReactNode;
  handleCopy: (text: string, rowKey: string) => void;
  copiedKey: string | null;
  activeStatusDropdownRowKey: string | null;
  setActiveStatusDropdownRowKey: (key: string | null) => void;
  statusDropdownRef: React.RefObject<HTMLDivElement | null>;
  showToast: (msg: string, type?: ToastType) => void;
  onRowContextMenu?: (e: React.MouseEvent, row: T) => void;
  /** Индекс строки в виртуализаторе и колбэк измерения реальной высоты (data-index + ref) */
  virtualIndex?: number;
  measureRef?: (el: HTMLTableRowElement | null) => void;
  rowTone?: RowTone | null;
}

const DataJournalTableRowInner = <T extends Record<string, any>>({
  row,
  rowKey,
  orderedColumns,
  initialColumns,
  enableSelection,
  isSelected,
  onToggleSelect,
  onRowClick,
  onStatusChange,
  getStatusOptions,
  onAssignedChange,
  customRowActions,
  handleCopy,
  copiedKey,
  activeStatusDropdownRowKey,
  setActiveStatusDropdownRowKey,
  statusDropdownRef,
  showToast,
  onRowContextMenu,
  virtualIndex,
  measureRef,
  rowTone,
}: DataJournalTableRowProps<T>) => {
  const [dropdownCoords, setDropdownCoords] = React.useState<{ top: number; left: number } | null>(
    null
  );

  // Автозакрытие выпадающего списка статуса при скролле
  const isAnyRowDropdownOpen = Boolean(
    activeStatusDropdownRowKey && activeStatusDropdownRowKey.startsWith(`${rowKey}_`)
  );

  React.useEffect(() => {
    if (!isAnyRowDropdownOpen) return;
    const handleScrollOrResize = () => {
      setActiveStatusDropdownRowKey(null);
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isAnyRowDropdownOpen, setActiveStatusDropdownRowKey]);

  return (
    <tr
      key={rowKey}
      ref={measureRef}
      data-index={virtualIndex}
      data-tour="journal-row"
      onContextMenu={(e) => {
        if (onRowContextMenu) {
          e.preventDefault();
          onRowContextMenu(e, row);
        }
      }}
      title={rowTone?.label}
      className={`group transition-colors ${TABLE_ROW_GRID} ${
        isSelected
          ? 'bg-blue-50 hover:bg-blue-100 dark:bg-[#172036] dark:hover:bg-[#1c2843]'
          : rowTone
          ? 'bg-amber-50 hover:bg-amber-100 dark:bg-[#271f13] dark:hover:bg-[#302616] [&>td:first-child]:shadow-[inset_3px_0_0_0_rgb(245,158,11)]'
          : 'bg-white hover:bg-zinc-50 dark:bg-zinc-900 dark:hover:bg-zinc-800'
      }`}
    >
      {enableSelection && (
        <td
          className="w-10 px-3 py-3 sticky left-0 z-20 bg-inherit text-center"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={Boolean(isSelected)}
            onChange={(e) => onToggleSelect && onToggleSelect(rowKey, e.target.checked)}
            className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
          />
        </td>
      )}
      {orderedColumns.map((col, colIndex) => {
        const val = row[col.key];
        const isFirstCol = colIndex === 0;
        // Первая колонка закреплена и берет фон строки — выделение и подсветка идут через всю строку
        const stickyFirstColClass = isFirstCol
          ? `sticky z-10 bg-inherit ${enableSelection ? 'left-10' : 'left-0'}`
          : '';

        if (col.renderCell) {
          return (
            <td
              key={col.key}
              onClick={() => onRowClick && onRowClick(row)}
              className={`px-4 py-3 truncate cursor-pointer ${stickyFirstColClass}`}
            >
              {col.renderCell(row, val)}
            </td>
          );
        }

        if (col.type === 'status') {
          const currentOption =
            (col.statusOptions || PIPELINE_STATUS_OPTIONS).find(
              (o) => o.value === val
            ) || {
              value: String(val),
              label: String(val),
              colorClass: 'bg-zinc-500/15 text-zinc-600 border-zinc-500/30',
            };

          // Доступные переходы для этой строки (по ролям); без них — только бейдж
          const rowStatusOptions: StatusOption[] = getStatusOptions
            ? getStatusOptions(row) || []
            : col.statusOptions || PIPELINE_STATUS_OPTIONS;

          if (!onStatusChange || rowStatusOptions.length === 0) {
            return (
              <td key={col.key} className={`px-4 py-3 ${stickyFirstColClass}`}>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${currentOption.colorClass}`}
                >
                  {currentOption.icon && <currentOption.icon className="w-3.5 h-3.5" strokeWidth={2} />}
                  {currentOption.label}
                </span>
              </td>
            );
          }

          const applyStatusChange = async (value: string, label: string) => {
            try {
              const result = await onStatusChange(row, value);
              if (result !== false) showToast(`Статус изменен на «${label}»`, 'success');
            } catch (err: any) {
              showToast(err?.message || 'Не удалось изменить статус', 'error');
            }
          };

          const isDropdownOpen =
            activeStatusDropdownRowKey === `${rowKey}_${col.key}`;

          return (
            <td key={col.key} className={`px-4 py-3 relative ${stickyFirstColClass}`}>
              <div className="inline-block relative">
                <button
                  type="button"
                  data-status-trigger
                  aria-haspopup="listbox"
                  aria-expanded={isDropdownOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isDropdownOpen) {
                      setActiveStatusDropdownRowKey(null);
                    } else {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const popoverH = rowStatusOptions.length * 36 + 20;
                      const fitsBelow = rect.bottom + popoverH <= window.innerHeight;
                      const top = fitsBelow
                        ? rect.bottom + 4
                        : Math.max(8, rect.top - popoverH - 4);
                      const left = Math.min(rect.left, Math.max(8, window.innerWidth - 180));
                      setDropdownCoords({ top, left });
                      setActiveStatusDropdownRowKey(`${rowKey}_${col.key}`);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${currentOption.colorClass} hover:opacity-90 transition-all`}
                >
                  {currentOption.icon ? (
                    <currentOption.icon className="w-3.5 h-3.5" strokeWidth={2} />
                  ) : (
                    <span className={`w-1.5 h-1.5 rounded-full ${currentOption.dotColor || 'bg-current'}`} />
                  )}
                  <span>{currentOption.label}</span>
                  <ChevronDown className="w-3 h-3" strokeWidth={2} />
                </button>

                {isDropdownOpen &&
                  dropdownCoords &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      ref={statusDropdownRef}
                      style={{
                        position: 'fixed',
                        top: `${dropdownCoords.top}px`,
                        left: `${dropdownCoords.left}px`,
                        zIndex: 1200,
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="min-w-[150px] p-1.5 rounded-2xl backdrop-blur-2xl bg-white/95 dark:bg-zinc-900/95 border border-zinc-200/80 dark:border-zinc-800 shadow-2xl space-y-1 animate-in fade-in zoom-in-95 duration-100"
                    >
                      {rowStatusOptions.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveStatusDropdownRowKey(null);
                            void applyStatusChange(opt.value, opt.label);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between transition-colors ${
                            opt.value === val
                              ? 'bg-zinc-100 dark:bg-zinc-800 font-bold'
                              : 'hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            {opt.icon ? (
                              <opt.icon className="w-3.5 h-3.5" strokeWidth={2} />
                            ) : (
                              <span className={`w-2 h-2 rounded-full ${opt.dotColor || 'bg-zinc-400'}`} />
                            )}
                            <span>{opt.label}</span>
                          </span>
                          {opt.value === val && (
                            <Check
                              className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0"
                              strokeWidth={2}
                            />
                          )}
                        </button>
                      ))}
                    </div>,
                    document.body
                  )}
              </div>
            </td>
          );
        }

        if (col.type === 'phone') {
          const phoneStr = String(val || '');
          return (
            <td key={col.key} className={`px-4 py-3 truncate ${stickyFirstColClass}`}>
              <span
                onClick={() => handleCopy(phoneStr, `${rowKey}_${col.key}`)}
                className="inline-flex items-center gap-1.5 cursor-pointer tabular-nums hover:text-zinc-900 dark:hover:text-white"
                title="Нажмите для копирования"
              >
                <span>{phoneStr.replace(/\D/g, '') ? formatPhoneDisplay(phoneStr) : '—'}</span>
                <OperatorBadge phone={phoneStr} />
                {copiedKey === `${rowKey}_${col.key}` ? (
                  <Check className="w-3 h-3 text-emerald-500" strokeWidth={2} />
                ) : (
                  <Copy
                    className="w-3 h-3 text-zinc-500 dark:text-zinc-400 group-hover:opacity-100 opacity-0 transition-opacity"
                    strokeWidth={1.75}
                  />
                )}
              </span>
            </td>
          );
        }

        if (col.type === 'currency') {
          const num = Number(val) || 0;
          return (
            <td
              key={col.key}
              onClick={() => onRowClick && onRowClick(row)}
              className={`px-4 py-3 font-semibold truncate cursor-pointer ${stickyFirstColClass}`}
            >
              {num.toLocaleString('ru-RU')} сом
            </td>
          );
        }

        return (
          <td
            key={col.key}
            onClick={() => onRowClick && onRowClick(row)}
            className={`px-4 py-3 truncate cursor-pointer max-w-xs ${stickyFirstColClass}`}
          >
            {formatPlainValue(col, val)}
          </td>
        );
      })}
      {/* Действия строки: кнопка «⋯» открывает то же контекстное меню, что и ПКМ */}
      <td className="w-10 px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
        {onRowContextMenu && (
          <button
            type="button"
            title="Действия"
            aria-label="Действия"
            aria-haspopup="menu"
            data-row-menu-trigger
            onClick={(e) => {
              e.stopPropagation();
              onRowContextMenu(e, row);
            }}
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-700/60 transition-colors opacity-60 group-hover:opacity-100"
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={2} />
          </button>
        )}
      </td>
    </tr>
  );
};

/**
 * Компаратор свойств строки таблицы для React.memo
 * Предотвращает каскадный ре-рендер всей таблицы при обновлении отдельной строки
 */
/**
 * Те же колонки в том же порядке. Перестановка не меняет число колонок, поэтому сравнения длины мало:
 * мемоизированные строки и карточки оставались со старым порядком ячеек под новым заголовком.
 * Новые объекты колонок (страница пересобрала колонки) тоже перерисовывают строку — у ячеек свежие renderCell.
 */
export function sameColumns<T extends Record<string, any>>(prev: ColumnDef<T>[], next: ColumnDef<T>[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  return prev.every((col, index) => col === next[index]);
}

function areRowPropsEqual<T extends Record<string, any>>(
  prevProps: DataJournalTableRowProps<T>,
  nextProps: DataJournalTableRowProps<T>
): boolean {
  if (prevProps.rowKey !== nextProps.rowKey) return false;
  if (prevProps.isSelected !== nextProps.isSelected) return false;
  if (prevProps.enableSelection !== nextProps.enableSelection) return false;
  if (prevProps.getStatusOptions !== nextProps.getStatusOptions) return false;
  if (prevProps.virtualIndex !== nextProps.virtualIndex) return false;
  if (prevProps.rowTone?.label !== nextProps.rowTone?.label) return false;
  if (prevProps.measureRef !== nextProps.measureRef) return false;

  const prev = prevProps.row;
  const next = nextProps.row;

  // 1. Идентификатор сущности
  const prevId =
    prev.id ??
    prev.lead_id ??
    prev.seller_phone ??
    prev.user_id ??
    prev.payment_id ??
    prev.connection_id;
  const nextId =
    next.id ??
    next.lead_id ??
    next.seller_phone ??
    next.user_id ??
    next.payment_id ??
    next.connection_id;
  if (prevId !== nextId) return false;

  // 2. Ключевые изменяемые поля (status, assigned_to, updated_at, manager_id, is_active, moderation)
  if (prev.status !== next.status) return false;
  if (prev.assigned_to !== next.assigned_to) return false;
  if (prev.updated_at !== next.updated_at) return false;
  if (prev.manager_id !== next.manager_id) return false;
  if (prev.is_active !== next.is_active) return false;
  if (prev.moderation !== next.moderation) return false;

  // 3. Локальное состояние выпадающего списка статуса именно для этой строки
  const wasDropdownOpen = Boolean(
    prevProps.activeStatusDropdownRowKey &&
      prevProps.activeStatusDropdownRowKey.startsWith(`${prevProps.rowKey}_`)
  );
  const isDropdownOpen = Boolean(
    nextProps.activeStatusDropdownRowKey &&
      nextProps.activeStatusDropdownRowKey.startsWith(`${nextProps.rowKey}_`)
  );
  if (wasDropdownOpen !== isDropdownOpen) return false;

  // 4. Локальный индикатор скопированного ключа
  const wasCopied = Boolean(
    prevProps.copiedKey && prevProps.copiedKey.startsWith(`${prevProps.rowKey}_`)
  );
  const isCopied = Boolean(
    nextProps.copiedKey && nextProps.copiedKey.startsWith(`${nextProps.rowKey}_`)
  );
  if (wasCopied !== isCopied) return false;

  // 5. Те же видимые колонки в том же порядке (перестановка, показ и скрытие, новые колонки страницы)
  if (!sameColumns(prevProps.orderedColumns, nextProps.orderedColumns)) return false;

  return true;
}

export const DataJournalRow = React.memo(
  DataJournalTableRowInner,
  areRowPropsEqual
) as typeof DataJournalTableRowInner;

export const DataJournalTableRow = DataJournalRow;
