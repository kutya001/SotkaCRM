'use client';

/** Контекстное меню строки и пункты меню JournalMenuItem (часть DataJournal) */
import * as React from 'react';
import { Eye, MessageCircle, Phone } from 'lucide-react';
import { createPortal } from 'react-dom';
import { formatPhoneDisplay, telHref, waHref } from '@/lib/utils/phone';
import type { ColumnDef } from './types';
import { PHONE_MAX_WIDTH } from './constants';
import { columnTextValue } from './values';

interface ContextMenuPayload<T> {
  x: number;
  y: number;
  row: T;
  /** Телефон: меню — шторка снизу с крупными пунктами */
  sheet: boolean;
}

/**
 * Изолированный контроллер контекстного меню ПКМ.
 * Позволяет открывать/закрывать контекстное меню без повторного рендера всей таблицы DataJournal.
 */
export function useContextMenuController<T>(onContextMenuOpen?: (row: T) => void) {
  const listenersRef = React.useRef<Set<(data: ContextMenuPayload<T> | null) => void>>(new Set());
  // Строка, для которой меню сейчас открыто: повторное нажатие «⋯» той же строки закрывает меню
  const openRowRef = React.useRef<T | null>(null);

  const close = React.useCallback(() => {
    openRowRef.current = null;
    listenersRef.current.forEach((cb) => cb(null));
  }, []);

  const open = React.useCallback(
    (e: React.MouseEvent, row: T) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'click' && openRowRef.current === row) {
        close();
        return;
      }
      // Нажатие с клавиатуры (Enter/пробел на «⋯») приходит без координат — берем угол кнопки
      let x = e.clientX;
      let y = e.clientY;
      if (e.detail === 0 && x === 0 && y === 0) {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        x = rect.left;
        y = rect.bottom + 4;
      }
      // Точное положение внутри экрана меню уточняет само после отрисовки (по своему размеру)
      const sheet = window.innerWidth < PHONE_MAX_WIDTH;
      openRowRef.current = row;
      listenersRef.current.forEach((cb) => cb({ x, y, row, sheet }));
      if (onContextMenuOpen) {
        onContextMenuOpen(row);
      }
    },
    [onContextMenuOpen, close]
  );

  const subscribe = React.useCallback((cb: (data: ContextMenuPayload<T> | null) => void) => {
    listenersRef.current.add(cb);
    return () => {
      listenersRef.current.delete(cb);
    };
  }, []);

  return { open, close, subscribe };
}

interface DataJournalContextMenuProps<T extends Record<string, any>> {
  subscribe: (cb: (data: ContextMenuPayload<T> | null) => void) => () => void;
  /** Закрытие через контроллер: он помнит открытую строку для повторного нажатия «⋯» */
  onClose: () => void;
  onRowClick?: (row: T) => void;
  initialColumns: ColumnDef<T>[];
  customRowActions?: (row: T) => React.ReactNode;
  onWhatsApp?: (row: T) => void;
}

function DataJournalContextMenuInner<T extends Record<string, any>>({
  subscribe,
  onClose,
  onRowClick,
  initialColumns,
  customRowActions,
  onWhatsApp,
}: DataJournalContextMenuProps<T>) {
  const [menu, setMenu] = React.useState<ContextMenuPayload<T> | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  // Положение меню после замера: не выходит за края экрана при любом числе пунктов
  const [placed, setPlaced] = React.useState<{ top: number; left: number } | null>(null);

  React.useEffect(() => {
    return subscribe(setMenu);
  }, [subscribe]);

  React.useLayoutEffect(() => {
    if (!menu || menu.sheet || !menuRef.current) {
      setPlaced(null);
      return;
    }
    // offset*, а не getBoundingClientRect: размер без масштаба анимации появления
    const { offsetWidth: width, offsetHeight: height } = menuRef.current;
    setPlaced({
      top: Math.max(8, Math.min(menu.y, window.innerHeight - height - 12)),
      left: Math.max(8, Math.min(menu.x, window.innerWidth - width - 12)),
    });
  }, [menu]);

  React.useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    // Нажатие вне меню закрывает его, даже если элемент под курсором гасит всплытие клика.
    // Кнопку «⋯» не трогаем: она сама закрывает меню своей строки или открывает меню другой.
    // Шторку на телефоне закрывает только ее подложка — иначе касание «проваливается» в строку под ней.
    const handlePointerDown = (e: PointerEvent) => {
      if (menu.sheet) return;
      const target = e.target as Element | null;
      if (menuRef.current?.contains(target as Node)) return;
      if (target?.closest?.('[data-row-menu-trigger]')) return;
      close();
    };
    // Прокрутка внутри самого меню (длинный список, альбомная ориентация) его не закрывает
    const handleScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      close();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menu, onClose]);

  if (!menu || typeof document === 'undefined') return null;

  const phoneCol = initialColumns.find((c) => c.type === 'phone');
  const rawPhone = phoneCol?.phoneAccessor
    ? phoneCol.phoneAccessor(menu.row)
    : phoneCol
    ? String(menu.row[phoneCol.key] || '')
    : '';
  const cleanDigits = rawPhone.replace(/\D/g, '');
  const titleCol = initialColumns.find((c) => c.cardTitle);
  const sheetTitle = (titleCol && columnTextValue(titleCol, menu.row)) || (cleanDigits ? formatPhoneDisplay(rawPhone) : 'Действия');
  const close = onClose;

  const waClass =
    'w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 flex items-center gap-2.5 transition-colors';
  const items = (
    <>
      {onRowClick && (
        <button
          type="button"
          onClick={() => {
            const r = menu.row;
            close();
            onRowClick(r);
          }}
          className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2.5 transition-colors"
        >
          <Eye className="w-4 h-4 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
          <span>Просмотр / Изменить</span>
        </button>
      )}

      {cleanDigits && (
        <a
          href={telHref(rawPhone)}
          onClick={close}
          className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 flex items-center gap-2.5 transition-colors"
        >
          <Phone className="w-4 h-4 text-blue-500" strokeWidth={1.75} />
          <span>Позвонить</span>
        </a>
      )}

      {cleanDigits &&
        (onWhatsApp ? (
          <button
            type="button"
            onClick={() => {
              const r = menu.row;
              close();
              onWhatsApp(r);
            }}
            className={waClass}
          >
            <MessageCircle className="w-4 h-4 text-emerald-500" strokeWidth={1.75} />
            <span>Написать в WhatsApp</span>
          </button>
        ) : (
          <a href={waHref(rawPhone)} target="_blank" rel="noreferrer" onClick={close} className={waClass}>
            <MessageCircle className="w-4 h-4 text-emerald-500" strokeWidth={1.75} />
            <span>Написать в WhatsApp</span>
          </a>
        ))}

      {customRowActions && (
        <div
          className="pt-1 border-t border-zinc-200/50 dark:border-zinc-800/50 space-y-0.5"
          // Любое действие закрывает меню: обработчик кнопки выполняется первым (всплытие), затем меню закрывается
          onClick={close}
        >
          {customRowActions(menu.row)}
        </div>
      )}
    </>
  );

  // Телефон: шторка снизу — заголовок записи и крупные пункты под палец
  if (menu.sheet) {
    return createPortal(
      <div className="fixed inset-0 z-[1200] flex items-end" onClick={close}>
        <div className="absolute inset-0 bg-black/30 animate-in fade-in duration-150" />
        <div
          ref={menuRef}
          role="menu"
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-h-[80vh] overflow-y-auto rounded-t-3xl bg-white dark:bg-zinc-900 border-t border-zinc-200/80 dark:border-zinc-800 shadow-2xl px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] animate-in slide-in-from-bottom-6 duration-200 [&_a]:py-3 [&_a]:text-sm [&_button]:py-3 [&_button]:text-sm"
        >
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
          <p className="px-3 pb-2 text-xs font-semibold text-zinc-500 dark:text-zinc-400 truncate">{sheetTitle}</p>
          <div className="space-y-0.5">{items}</div>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      style={{
        position: 'fixed',
        top: `${placed?.top ?? menu.y}px`,
        left: `${placed?.left ?? menu.x}px`,
        zIndex: 1200,
        // До замера меню невидимо: не мелькает в исходной точке у края экрана
        visibility: placed ? 'visible' : 'hidden',
      }}
      onClick={(e) => e.stopPropagation()}
      className="min-w-[190px] max-h-[calc(100vh-24px)] overflow-y-auto p-1.5 rounded-2xl backdrop-blur-2xl bg-white/95 dark:bg-zinc-900/95 border border-zinc-200/80 dark:border-zinc-800 shadow-2xl space-y-1 animate-in fade-in zoom-in-95 duration-100"
    >
      {items}
    </div>,
    document.body
  );
}

export type JournalMenuTone = 'default' | 'info' | 'success' | 'warning' | 'danger' | 'purple';

const MENU_TONE_CLASS: Record<JournalMenuTone, string> = {
  default: 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 [&_svg]:text-zinc-400',
  info: 'text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 [&_svg]:text-blue-500',
  success: 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 [&_svg]:text-emerald-500',
  warning: 'text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 [&_svg]:text-amber-500',
  danger: 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 [&_svg]:text-rose-500',
  purple: 'text-purple-600 dark:text-purple-400 hover:bg-purple-500/10 [&_svg]:text-purple-500',
};

/** Тон значка действия в карточке */
const ICON_TONE_CLASS: Record<JournalMenuTone, string> = {
  default: 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700',
  info: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20',
  success: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20',
  warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20',
  danger: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20',
  purple: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 hover:bg-purple-500/20',
};

/** Вид пункта действия: строка меню (ПКМ) или значок в карточке */
export const JournalMenuVariantContext = React.createContext<'menu' | 'icon'>('menu');

export interface JournalMenuItemProps {
  icon?: React.ElementType;
  label: React.ReactNode;
  onClick?: () => void;
  /** Ссылка вместо кнопки (открывается в новой вкладке) */
  href?: string;
  tone?: JournalMenuTone;
  disabled?: boolean;
  title?: string;
}

/**
 * Единый пункт действия строки: в контекстном меню (ПКМ / «⋯») — строка с подписью,
 * в карточке — значок (подпись во всплывающей подсказке). Используется в customRowActions всех модулей.
 */
export function JournalMenuItem({ icon: Icon, label, onClick, href, tone = 'default', disabled, title }: JournalMenuItemProps) {
  const variant = React.useContext(JournalMenuVariantContext);
  const labelText = typeof label === 'string' ? label : undefined;

  if (variant === 'icon') {
    const iconCls = `p-2 rounded-xl transition-colors inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed ${ICON_TONE_CLASS[tone]}`;
    const content = Icon ? (
      <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
    ) : (
      <span className="text-[11px] font-semibold leading-none">{label}</span>
    );
    if (href) {
      return (
        <a href={href} target="_blank" rel="noreferrer" className={iconCls} title={title || labelText} aria-label={labelText}>
          {content}
        </a>
      );
    }
    return (
      <button
        type="button"
        disabled={disabled}
        title={title || labelText}
        aria-label={labelText}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.();
        }}
        className={iconCls}
      >
        {content}
      </button>
    );
  }

  const cls = `w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${MENU_TONE_CLASS[tone]}`;
  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cls} title={title}>
        {Icon && <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />}
        <span className="truncate">{label}</span>
      </a>
    );
  }
  return (
    <button type="button" disabled={disabled} title={title} onClick={() => onClick?.()} className={cls}>
      {Icon && <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />}
      <span className="truncate">{label}</span>
    </button>
  );
}

export const DataJournalContextMenu = React.memo(
  DataJournalContextMenuInner
) as typeof DataJournalContextMenuInner;
