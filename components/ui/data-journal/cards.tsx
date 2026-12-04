'use client';

/** Карточки и компактный список на телефоне, шторка смены статуса (часть DataJournal) */
import * as React from 'react';
import { ChevronDown, MessageCircle, Phone, MoreHorizontal } from 'lucide-react';
import { useModalBehavior } from '@/components/ui/Modal';
import { createPortal } from 'react-dom';
import { type ToastType } from '@/components/ui/Toast';
import { formatPhoneDisplay, telHref, waHref } from '@/lib/utils/phone';
import { OperatorBadge } from '@/components/ui/OperatorBadge';
import { cn } from '@/lib/utils/cn';
import type { StatusOption, ColumnDef, RowTone, JournalListItemConfig } from './types';
import { formatPlainValue, columnTextValue } from './values';
import { PIPELINE_STATUS_OPTIONS } from './constants';
import { sameColumns } from './rows';
import { JournalMenuVariantContext } from './menu';

interface DataJournalCardProps<T extends Record<string, any>> {
  row: T;
  rowKey: string;
  orderedColumns: ColumnDef<T>[];
  initialColumns: ColumnDef<T>[];
  onRowClick?: (row: T) => void;
  /** Смена статуса: вернуть false, чтобы не показывать тост (например, открыт диалог причины) */
  onStatusChange?: (row: T, newStatus: string) => void | boolean | Promise<void | boolean>;
  /** Статусы, доступные для этой строки (пусто/null — только бейдж без смены) */
  getStatusOptions?: (row: T) => StatusOption[] | null | undefined;
  onAssignedChange?: (row: T, newAssigned: string | null) => void;
  customRowActions?: (row: T) => React.ReactNode;
  /** Кнопка WhatsApp вызывает обработчик вместо прямой ссылки wa.me */
  onWhatsApp?: (row: T) => void;
  rowTone?: RowTone | null;
  handleCopy: (text: string, rowKey: string) => void;
  copiedKey: string | null;
  showToast: (msg: string, type?: ToastType) => void;
  onRowContextMenu?: (e: React.MouseEvent, row: T) => void;
}

const DataJournalCardInner = <T extends Record<string, any>>({
  row,
  rowKey,
  orderedColumns,
  initialColumns,
  onRowClick,
  onStatusChange,
  getStatusOptions,
  onAssignedChange,
  customRowActions,
  onWhatsApp,
  rowTone,
  showToast,
  onRowContextMenu,
}: DataJournalCardProps<T>) => {
  const applyStatusChange = async (value: string, label: string) => {
    try {
      const result = await onStatusChange?.(row, value);
      if (result !== false) showToast(`Статус изменен на «${label}»`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Не удалось изменить статус', 'error');
    }
  };
  const phoneCol = initialColumns.find((c) => c.type === 'phone');
  const rawPhone = phoneCol?.phoneAccessor
    ? phoneCol.phoneAccessor(row)
    : phoneCol
    ? String(row[phoneCol.key] || '')
    : '';
  const cleanDigits = rawPhone.replace(/\D/g, '');

  const statusCol = initialColumns.find((c) => c.type === 'status');
  const statusVal = statusCol ? row[statusCol.key] : null;
  const currentStatusOpt =
    statusCol &&
    ((statusCol.statusOptions || PIPELINE_STATUS_OPTIONS).find(
      (o) => o.value === statusVal
    ) || {
      value: String(statusVal),
      label: String(statusVal),
      colorClass: 'bg-zinc-500/15 text-zinc-600 border-zinc-500/30',
    });

  const titleCol =
    initialColumns.find((c) => c.cardTitle) ||
    orderedColumns.find(
      (c) =>
        c.type !== 'status' &&
        c.type !== 'phone' &&
        !c.technical &&
        c.key !== 'id' &&
        columnTextValue(c, row) !== null
    );
  const titleText = titleCol ? columnTextValue(titleCol, row) : null;
  // Телефон — под заголовком карточки; если названия нет, заголовком становится телефон
  const phoneText = phoneCol && cleanDigits ? formatPhoneDisplay(rawPhone) : null;
  const cardTitle = titleText || phoneText || 'Без названия';
  const cardSubtitle = titleText && phoneText ? phoneText : null;
  const bodyColumns = orderedColumns
    .filter((c) => c !== titleCol && c !== phoneCol && c.type !== 'status' && !c.technical)
    .slice(0, 4);

  return (
    <div
      key={rowKey}
      data-tour="journal-row"
      onClick={() => onRowClick && onRowClick(row)}
      onContextMenu={(e) => {
        if (onRowContextMenu) {
          e.preventDefault();
          onRowContextMenu(e, row);
        }
      }}
      className={`min-w-0 rounded-3xl backdrop-blur-xl bg-white/80 dark:bg-zinc-900/80 border shadow-sm p-4 space-y-3 cursor-pointer transition-all flex flex-col justify-between ${
        rowTone
          ? 'border-amber-400/70 dark:border-amber-500/50 ring-1 ring-amber-400/30'
          : 'border-white/20 dark:border-zinc-800/40 hover:border-zinc-300 dark:hover:border-zinc-700'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate" title={cardTitle}>
            {cardTitle}
          </h3>
          {cardSubtitle && (
            <p className="mt-0.5 flex items-center gap-1.5 min-w-0 text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              <span className="truncate">{cardSubtitle}</span>
              <OperatorBadge phone={rawPhone} />
            </p>
          )}
          {!cardSubtitle && phoneText && <OperatorBadge phone={rawPhone} className="mt-1" />}
          {rowTone && (
            <span className="mt-1 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
              {rowTone.label}
            </span>
          )}
        </div>

        {currentStatusOpt && (
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border flex-shrink-0 max-w-[50%] ${currentStatusOpt.colorClass}`}
            title={currentStatusOpt.label}
          >
            {currentStatusOpt.icon && <currentStatusOpt.icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} />}
            <span className="truncate">{currentStatusOpt.label}</span>
          </span>
        )}
      </div>

      {bodyColumns.length > 0 && (
        <div className="space-y-1.5 text-xs text-zinc-600 dark:text-zinc-300 border-t border-b border-zinc-100 dark:border-zinc-800/60 py-2.5">
          {bodyColumns.map((col) => {
            const val = row[col.key];
            return (
              <div key={col.key} className="flex items-center justify-between gap-3 text-xs min-w-0">
                <span className="text-zinc-500 dark:text-zinc-400 text-[11px] flex-shrink-0">{col.label}:</span>
                <span className="min-w-0 flex justify-end overflow-hidden text-right font-medium text-zinc-900 dark:text-zinc-100 [&>*]:max-w-full">
                  {col.renderCell ? (
                    col.renderCell(row, val)
                  ) : (
                    <span className="truncate">
                      {col.type === 'currency'
                        ? `${Number(val || 0).toLocaleString('ru-RU')} сом`
                        : formatPlainValue(col, val)}
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div
        className="flex items-center justify-between gap-1.5 pt-1"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {cleanDigits && (
            <>
              <a
                href={telHref(rawPhone)}
                className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 transition-colors"
                title="Позвонить"
              >
                <Phone className="w-3.5 h-3.5" strokeWidth={1.75} />
              </a>

              {onWhatsApp ? (
                <button
                  type="button"
                  onClick={() => onWhatsApp(row)}
                  data-tour="row-whatsapp"
                  className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                  title="WhatsApp"
                  aria-label="WhatsApp"
                >
                  <MessageCircle className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              ) : (
                <a
                  href={waHref(rawPhone)}
                  target="_blank"
                  rel="noreferrer"
                  data-tour="row-whatsapp"
                  className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                  title="WhatsApp"
                >
                  <MessageCircle className="w-3.5 h-3.5" strokeWidth={1.75} />
                </a>
              )}
            </>
          )}

          {/* Действия строки — значками прямо в карточке (просмотр — нажатием на карточку) */}
          {customRowActions && (
            <JournalMenuVariantContext.Provider value="icon">{customRowActions(row)}</JournalMenuVariantContext.Provider>
          )}
        </div>

        {statusCol &&
          onStatusChange &&
          (() => {
            const options: StatusOption[] = getStatusOptions
              ? getStatusOptions(row) || []
              : statusCol.statusOptions || PIPELINE_STATUS_OPTIONS;
            if (options.length === 0) return null;
            const currentValue = String(statusVal || '');
            const hasCurrent = options.some((o) => o.value === currentValue);
            return (
              <select
                value={currentValue}
                onChange={(e) => {
                  const opt = options.find((o) => o.value === e.target.value);
                  if (opt) void applyStatusChange(opt.value, opt.label);
                }}
                className="h-8 px-2 min-w-0 max-w-[50%] flex-shrink-0 truncate text-[11px] font-medium bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-xl text-zinc-800 dark:text-zinc-200 focus:outline-none"
              >
                {!hasCurrent && (
                  <option value={currentValue} disabled>
                    {currentStatusOpt?.label || currentValue}
                  </option>
                )}
                {options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            );
          })()}
      </div>
    </div>
  );
};

export function areCardPropsEqual<T extends Record<string, any>>(
  prevProps: DataJournalCardProps<T>,
  nextProps: DataJournalCardProps<T>
): boolean {
  if (prevProps.rowKey !== nextProps.rowKey) return false;
  if (prevProps.getStatusOptions !== nextProps.getStatusOptions) return false;
  if (Boolean(prevProps.onWhatsApp) !== Boolean(nextProps.onWhatsApp)) return false;
  if (prevProps.rowTone?.label !== nextProps.rowTone?.label) return false;

  const prev = prevProps.row;
  const next = nextProps.row;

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

  if (prev.status !== next.status) return false;
  if (prev.assigned_to !== next.assigned_to) return false;
  if (prev.updated_at !== next.updated_at) return false;
  if (prev.manager_id !== next.manager_id) return false;
  if (prev.is_active !== next.is_active) return false;
  if (prev.moderation !== next.moderation) return false;

  const wasCopied = Boolean(
    prevProps.copiedKey && prevProps.copiedKey.startsWith(`${prevProps.rowKey}_`)
  );
  const isCopied = Boolean(
    nextProps.copiedKey && nextProps.copiedKey.startsWith(`${nextProps.rowKey}_`)
  );
  if (wasCopied !== isCopied) return false;

  if (!sameColumns(prevProps.orderedColumns, nextProps.orderedColumns)) return false;

  return true;
}

export const DataJournalCard = React.memo(
  DataJournalCardInner,
  areCardPropsEqual
) as typeof DataJournalCardInner;

interface DataJournalListItemProps<T extends Record<string, any>> {
  row: T;
  rowKey: string;
  orderedColumns: ColumnDef<T>[];
  initialColumns: ColumnDef<T>[];
  listItem?: JournalListItemConfig<T>;
  rowTone?: RowTone | null;
  /** Статусы для смены (null — статус только меткой) */
  statusOptions: StatusOption[] | null;
  onRowClick?: (row: T) => void;
  onOpenStatus?: (row: T, options: StatusOption[]) => void;
  onRowContextMenu?: (e: React.MouseEvent, row: T) => void;
}

/**
 * Строка компактного списка (карточный вид на телефоне): первая строка крупно, вторая мелко,
 * справа — кнопка статуса (открывает выбор статуса) и «⋯» (меню действий шторкой). Высота ~50 px —
 * на экране телефона помещается 8–9 записей.
 */
const DataJournalListItemInner = <T extends Record<string, any>>({
  row,
  rowKey,
  orderedColumns,
  initialColumns,
  listItem,
  rowTone,
  statusOptions,
  onRowClick,
  onOpenStatus,
  onRowContextMenu,
}: DataJournalListItemProps<T>) => {
  const phoneCol = initialColumns.find((c) => c.type === 'phone');
  const rawPhone = phoneCol?.phoneAccessor ? phoneCol.phoneAccessor(row) : phoneCol ? String(row[phoneCol.key] || '') : '';
  const phoneText = rawPhone.replace(/\D/g, '') ? formatPhoneDisplay(rawPhone) : null;
  const titleCol =
    initialColumns.find((c) => c.cardTitle) ||
    orderedColumns.find((c) => c.type !== 'status' && c.type !== 'phone' && !c.technical && columnTextValue(c, row) !== null);
  const titleText = titleCol ? columnTextValue(titleCol, row) : null;

  const statusCol = initialColumns.find((c) => c.type === 'status');
  const statusVal = statusCol ? row[statusCol.key] : null;
  const statusOpt =
    statusCol && statusVal
      ? (statusCol.statusOptions || PIPELINE_STATUS_OPTIONS).find((o) => o.value === statusVal) || {
          value: String(statusVal),
          label: String(statusVal),
          colorClass: 'bg-zinc-500/15 text-zinc-600 border-zinc-500/30',
        }
      : null;
  const canChange = Boolean(onOpenStatus && statusOptions && statusOptions.some((o) => o.value !== statusVal));

  const primary = listItem?.primary ? listItem.primary(row) : titleText || phoneText || 'Без названия';
  const secondary = listItem?.secondary ? listItem.secondary(row) : titleText && phoneText ? phoneText : null;
  const StatusIcon = statusOpt?.icon;

  return (
    <div
      data-tour="journal-row"
      onClick={() => onRowClick?.(row)}
      onContextMenu={(e) => {
        if (onRowContextMenu) {
          e.preventDefault();
          onRowContextMenu(e, row);
        }
      }}
      title={rowTone?.label}
      className={cn(
        'flex items-center gap-2 pl-3 pr-1 py-1.5 min-h-[50px] cursor-pointer transition-colors active:bg-zinc-100 dark:active:bg-zinc-800',
        rowTone && 'bg-amber-50/80 dark:bg-amber-950/20 shadow-[inset_3px_0_0_0_rgb(245,158,11)]'
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate flex items-center gap-1.5 min-w-0">{primary}</div>
        {secondary && <div className="mt-0.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400 truncate">{secondary}</div>}
      </div>

      {statusOpt &&
        (canChange ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStatus?.(row, statusOptions || []);
            }}
            className={cn(
              'tap-target relative h-7 max-w-[42%] pl-2 pr-1.5 rounded-full border text-[11px] font-semibold flex items-center gap-1 flex-shrink-0 active:scale-95 transition-transform',
              statusOpt.colorClass
            )}
            title="Сменить статус"
            aria-label={`Статус «${statusOpt.label}» — сменить`}
            data-tour="row-status"
          >
            {StatusIcon && <StatusIcon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} />}
            <span className="truncate">{statusOpt.label}</span>
            <ChevronDown className="w-3 h-3 flex-shrink-0 opacity-70" strokeWidth={2} />
          </button>
        ) : (
          <span
            className={cn(
              'h-7 max-w-[42%] px-2 rounded-full border text-[11px] font-semibold flex items-center gap-1 flex-shrink-0',
              statusOpt.colorClass
            )}
          >
            {StatusIcon && <StatusIcon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} />}
            <span className="truncate">{statusOpt.label}</span>
          </span>
        ))}

      <button
        type="button"
        onClick={(e) => onRowContextMenu?.(e, row)}
        className="h-10 w-9 rounded-xl flex items-center justify-center text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex-shrink-0"
        title="Действия"
        aria-label="Действия"
        aria-haspopup="menu"
        data-row-menu-trigger
        data-tour="row-menu"
      >
        <MoreHorizontal className="w-5 h-5" strokeWidth={1.75} />
      </button>
    </div>
  );
};

export const DataJournalListItem = React.memo(DataJournalListItemInner, (prev, next) => {
  if (prev.rowKey !== next.rowKey || prev.row !== next.row) return false;
  if (prev.statusOptions !== next.statusOptions || prev.listItem !== next.listItem) return false;
  if (prev.rowTone?.label !== next.rowTone?.label) return false;
  return sameColumns(prev.orderedColumns, next.orderedColumns);
}) as typeof DataJournalListItemInner;

/** Выбор нового статуса шторкой снизу (телефон, кнопка статуса в строке списка) */
export function StatusSheet({
  title,
  current,
  options,
  onPick,
  onClose,
}: {
  title: string;
  current: string;
  options: StatusOption[];
  onPick: (opt: StatusOption) => void;
  onClose: () => void;
}) {
  // Escape и стек окон — как у остальных окон; прокрутка страницы под шторкой заблокирована
  useModalBehavior(true, onClose);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[1200] flex items-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30 animate-in fade-in duration-150" />
      <div
        role="dialog"
        aria-label="Сменить статус"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-h-[80vh] overflow-y-auto rounded-t-3xl bg-white dark:bg-zinc-900 border-t border-zinc-200/80 dark:border-zinc-800 shadow-2xl px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] animate-in slide-in-from-bottom-6 duration-200"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
        <p className="px-1 text-sm font-bold text-zinc-900 dark:text-zinc-100">Сменить статус</p>
        <p className="px-1 pb-3 text-xs text-zinc-500 dark:text-zinc-400 truncate">{title}</p>
        <div className="grid grid-cols-2 gap-2">
          {options
            .filter((o) => o.value !== current)
            .map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onPick(opt)}
                  className={cn(
                    'h-12 px-3 rounded-2xl border text-sm font-semibold flex items-center gap-2 min-w-0 active:scale-[0.98] transition-transform',
                    opt.colorClass
                  )}
                >
                  {Icon ? (
                    <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                  ) : (
                    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${opt.dotColor || 'bg-current'}`} />
                  )}
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
        </div>
      </div>
    </div>,
    document.body
  );
}
