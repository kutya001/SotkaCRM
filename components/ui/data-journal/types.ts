/** Типы журнала: колонки, фильтры, вкладки, свойства DataJournal (часть DataJournal) */
import * as React from 'react';
import type { KanbanConfig } from '@/components/ui/KanbanBoard';
import type { RegistryQuery } from '@/lib/registry/query';

export type FilterOperator = 'equals' | 'contains' | 'gt' | 'lt' | 'neq';

export interface FilterRule {
  id: string;
  field: string;
  operator: FilterOperator;
  value: string;
}

export interface StatusOption {
  value: string;
  label: string;
  colorClass: string;
  dotColor?: string;
  /** Значок статуса (бейджи, выпадающие списки, вкладки) */
  icon?: React.ElementType;
}

export interface ColumnFilterOption {
  value: string;
  label: string;
}

export interface ColumnDef<T> {
  key: string;
  label: string;
  width?: number;
  minWidth?: number;
  sortable?: boolean;
  filterable?: boolean;
  groupable?: boolean;
  /** date — «ДД.ММ.ГГГГ», datetime — «ДД.ММ.ГГГГ - чч:мм:сс», month — «ММ.ГГГГ» (без renderCell форматируются автоматически) */
  type?: 'text' | 'number' | 'date' | 'datetime' | 'month' | 'status' | 'phone' | 'currency';
  filterType?: 'text' | 'select' | 'range' | 'dateRange';
  filterOptions?: ColumnFilterOption[];
  statusOptions?: StatusOption[];
  phoneAccessor?: (row: T) => string;
  renderCell?: (row: T, value: any) => React.ReactNode;
  /** Служебное поле (ID и т.п.): скрыто в таблице и карточках по умолчанию, доступно в настройке колонок */
  technical?: boolean;
  /** Колонка — заголовок карточки в карточном режиме */
  cardTitle?: boolean;
  /** Текстовое представление значения для заголовка карточки и поиска (если значение — объект или вычисляется) */
  textValue?: (row: T) => string;
  /** Значение для сортировки, если колонка вычисляемая (например, срок шага в миллисекундах); null — в конце */
  sortValue?: (row: T) => unknown;
}

export interface ColumnFilterState {
  search?: string;
  selectedValues?: string[];
  rangeMin?: number | string;
  rangeMax?: number | string;
}

export type ColumnFilters = Record<string, ColumnFilterState>;

export interface DataJournalTab {
  id: string;
  label: string;
  count?: number;
  color?: string;
  icon?: React.ElementType;
}

/**
 * Фильтр страницы вне колонок журнала (статус-вкладка, ответственный из ссылки): показывается чипом
 * в строке «Активные фильтры», входит в счетчик кнопки «Фильтры» и снимается «Сбросить все»
 */
export interface JournalExternalFilter {
  key: string;
  label: string;
  value: string;
  /** Цветная точка перед значением: класс Tailwind (статус) или цвет (сотрудник) */
  dotClassName?: string;
  dotColor?: string;
  onRemove: () => void;
}

/** Подсветка строки: предупреждение (например, дубль номера) — янтарный акцент и метка в карточке */
export interface RowTone {
  tone: 'warning';
  label: string;
}

export interface JournalListItemConfig<T> {
  /** Первая строка (крупно), например номер телефона */
  primary?: (row: T) => React.ReactNode;
  /** Вторая строка (мелко), например «28.11 14:50 · Айбек» */
  secondary?: (row: T) => React.ReactNode;
}

export interface DataJournalProps<T extends Record<string, any>> {
  data: T[];
  columns: ColumnDef<T>[];
  keyField: keyof T;
  storageKey?: string;
  title?: string;
  subtitle?: string;
  searchPlaceholder?: string;
  externalSearchQuery?: string;
  onSearchChange?: (query: string) => void;
  customActions?: React.ReactNode;
  customRowActions?: (row: T) => React.ReactNode;
  /** Нажатие «WhatsApp» в карточке и меню строки: вместо прямой ссылки wa.me (например, выбор скрипта) */
  onWhatsApp?: (row: T) => void;
  /** Подсветка строки и карточки (янтарный акцент с подписью) */
  getRowTone?: (row: T) => RowTone | null;
  createTooltip?: string;
  onRowClick?: (row: T) => void;
  /** Смена статуса: вернуть false, чтобы не показывать тост (например, открыт диалог причины) */
  onStatusChange?: (row: T, newStatus: string) => void | boolean | Promise<void | boolean>;
  /** Статусы, доступные для этой строки (пусто/null — только бейдж без смены) */
  getStatusOptions?: (row: T) => StatusOption[] | null | undefined;
  onAssignedChange?: (row: T, newAssigned: string | null) => void;
  onContextMenuOpen?: (row: T) => void;
  onCreateClick?: () => void;
  renderCard?: (row: T) => React.ReactNode;
  /**
   * Строка компактного списка на телефоне (карточный вид на экранах < 768px): первая строка крупно,
   * вторая мелко; справа — статус-кнопка и «⋯». По умолчанию — заголовок карточки и телефон.
   */
  listItem?: JournalListItemConfig<T>;
  emptyMessage?: string;
  totalCount?: number;
  defaultGroupBy?: string;
  onResetAllFilters?: () => void;
  /** Фильтры страницы вне колонок — чипы, счетчик «Фильтры» и «Сбросить все» */
  externalFilters?: JournalExternalFilter[];
  /** Поля фильтров страницы — верх окна «Фильтры реестра» (изменить или дополнить отбор) */
  externalFiltersPanel?: React.ReactNode;
  tabs?: DataJournalTab[];
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  /** Блок статистики модуля: показывается над тулбаром, сворачивается кнопкой тулбара (состояние в localStorage) */
  stats?: React.ReactNode;
  /** Обновление списка (стандартная кнопка тулбара) */
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  enableSelection?: boolean;
  selectedIds?: string[];
  onSelectionChange?: (selectedIds: string[]) => void;
  renderBulkActions?: (selectedIds: string[], clearSelection: () => void) => React.ReactNode;
  /** Вид «Канбан»: колонки по значениям группировки, карточки переносятся перетаскиванием */
  kanban?: KanbanConfig<T>;
  /**
   * Серверный режим: в data — одна страница, которую уже отобрал и отсортировал сервер. Журнал не фильтрует
   * и не режет строки сам, а сообщает запрос (страница, размер, поиск, сортировка, фильтры колонок)
   * через onQueryChange; итог и число страниц — по total.
   */
  remote?: DataJournalRemote;
}

export interface DataJournalRemote {
  /** Всего записей по текущему запросу (вкладка, фильтры страницы и колонок, поиск) */
  total: number;
  /** Запрос изменился (вызывается с задержкой, повторы одного запроса не передаются) */
  onQueryChange: (query: RegistryQuery) => void;
  /**
   * Отбор страницы вне таблицы (вкладка, ответственный из ссылки): его смена тоже вызывает onQueryChange,
   * даже если страница, поиск, сортировка и фильтры колонок не изменились
   */
  scopeKey?: string;
}

export type { RegistryQuery };

export type JournalViewMode = 'table' | 'cards' | 'kanban';
