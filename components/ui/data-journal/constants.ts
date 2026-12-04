/** Константы журнала: ключи localStorage, сетки строк, статусы воронки (часть DataJournal) */
import * as React from 'react';
import {
  Table2,
  LayoutGrid,
  SquareKanban,
  Inbox,
  CheckCircle2,
  UserCheck,
  BadgeCheck,
  XCircle,
  PhoneOff,
  CalendarClock,
  PhoneCall,
  Hourglass,
  PauseCircle,
} from 'lucide-react';
import type { StatusOption, JournalViewMode } from './types';

/** Версия сохраненной видимости колонок: с ней служебные колонки учитываются как явный выбор */
export const VISIBILITY_VERSION_KEY = '__v';

export const VISIBILITY_VERSION = 2;

/** Сетка карточек: на телефоне одна колонка, шире — столько колонок, сколько помещается карточек от 19rem */
export const CARD_GRID_CLASS = 'grid grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4';

/** Телефон: карточный вид — компактный список, меню строки и смена статуса — шторки снизу */
export const PHONE_MAX_WIDTH = 768;

/** Размер страницы — общая настройка всех модулей */
export const PAGE_SIZE_STORAGE_KEY = 'datajournal_page_size';

/** Компактные строки таблиц — общая настройка всех модулей */
export const COMPACT_ROWS_STORAGE_KEY = 'datajournal_compact_rows';

export const VIEW_MODE_META: Record<JournalViewMode, { label: string; icon: React.ElementType }> = {
  table: { label: 'Табличный вид', icon: Table2 },
  cards: { label: 'Карточный вид', icon: LayoutGrid },
  kanban: { label: 'Канбан', icon: SquareKanban },
};

export const PIPELINE_STATUS_OPTIONS: StatusOption[] = [
  {
    value: 'Открыт',
    label: 'Открыт',
    colorClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
    dotColor: 'bg-blue-500',
    icon: Inbox,
  },
  {
    value: 'Нет ответа',
    label: 'Нет ответа',
    colorClass: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300 border-zinc-500/30',
    dotColor: 'bg-zinc-500',
    icon: PhoneOff,
  },
  {
    value: 'Обработан',
    label: 'Обработан',
    colorClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30',
    dotColor: 'bg-purple-500',
    icon: CheckCircle2,
  },
  {
    value: 'Назначен',
    label: 'Назначен',
    colorClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
    dotColor: 'bg-amber-500',
    icon: UserCheck,
  },
  {
    value: 'Встреча',
    label: 'Встреча',
    colorClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
    dotColor: 'bg-sky-500',
    icon: CalendarClock,
  },
  {
    value: 'Перезвонить',
    label: 'Перезвонить',
    colorClass: 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30',
    dotColor: 'bg-orange-500',
    icon: PhoneCall,
  },
  {
    value: 'Отложен',
    label: 'Отложен',
    colorClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30',
    dotColor: 'bg-teal-500',
    icon: PauseCircle,
  },
  {
    value: 'Пробный период',
    label: 'Пробный период',
    colorClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30',
    dotColor: 'bg-indigo-500',
    icon: Hourglass,
  },
  {
    value: 'Подписан',
    label: 'Подписан',
    colorClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    dotColor: 'bg-emerald-500',
    icon: BadgeCheck,
  },
  {
    value: 'Отмена',
    label: 'Отмена',
    colorClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
    dotColor: 'bg-rose-500',
    icon: XCircle,
  },
];

/** Задержка поиска по таблице: фильтрация тысяч строк не идет на каждый введенный символ */
export const SEARCH_DEBOUNCE_MS = 200;

/** Пустой список вариантов для закрытых фильтров (одна ссылка — без лишних отрисовок) */
export const EMPTY_FILTER_OPTIONS: { value: string; label: string; count?: number }[] = [];

/** Сетка таблицы: границы у каждой ячейки (снизу и справа), у последней колонки — только снизу */
export const TABLE_ROW_GRID =
  '[&>td]:border-b [&>td]:border-r [&>td:last-child]:border-r-0 [&>td]:border-zinc-200/80 dark:[&>td]:border-zinc-800';

/** Шапка: сплошной светло-серый фон, та же сетка, чуть заметнее нижняя граница */
export const TABLE_HEAD_GRID =
  '[&>th]:bg-zinc-50 dark:[&>th]:bg-zinc-800 [&>th]:border-b [&>th]:border-r [&>th:last-child]:border-r-0 [&>th]:border-zinc-200 dark:[&>th]:border-zinc-700/80';
