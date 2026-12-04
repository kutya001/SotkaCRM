'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Search,
  Filter,
  RotateCcw,
  Layers,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Check,
  Plus,
  X,
  GripVertical,
  SlidersHorizontal,
  Tags,
  BarChart3,
  RefreshCw,
  Rows4,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { createPortal } from 'react-dom';
import { useToast } from '@/components/ui/Toast';
import { formatPhoneDisplay } from '@/lib/utils/phone';
import { useVirtualizer } from '@tanstack/react-virtual';
import dynamic from 'next/dynamic';
import type { KanbanBoard as KanbanBoardComponent } from '@/components/ui/KanbanBoard';
import { mergeColumnOrder } from '@/lib/utils/column-order';
import {
  phoneSearchForms,
  rowMatchesSearch,
  searchableText,
  type RowSearchEntry,
} from '@/lib/utils/table-search';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  cycleHeaderSort,
  parsePageSize,
  parseSortRules,
  sortRows,
  type SortRule,
} from '@/lib/utils/sort-rules';
import type {
  StatusOption,
  ColumnFilterState,
  ColumnFilters,
  DataJournalProps,
  JournalViewMode,
} from './data-journal/types';
import { REGISTRY_KANBAN_LIMIT, compactFilters, type RegistryQuery } from '@/lib/registry/query';
import {
  VISIBILITY_VERSION_KEY,
  VISIBILITY_VERSION,
  CARD_GRID_CLASS,
  PHONE_MAX_WIDTH,
  PAGE_SIZE_STORAGE_KEY,
  COMPACT_ROWS_STORAGE_KEY,
  VIEW_MODE_META,
  PIPELINE_STATUS_OPTIONS,
  EMPTY_FILTER_OPTIONS,
  TABLE_HEAD_GRID,
} from './data-journal/constants';
import { formatPlainValue, columnTextValue } from './data-journal/values';
import {
  isColumnFilterActive,
  getColumnFilterBadgeCount,
  useDebouncedSearch,
  getColumnFilterOptions,
  ColumnFilterPopover,
} from './data-journal/filters';
import { DataJournalRow } from './data-journal/rows';
import { DataJournalCard, DataJournalListItem, StatusSheet } from './data-journal/cards';
import { SortRulesEditor } from './data-journal/sort';
import { useContextMenuController, DataJournalContextMenu } from './data-journal/menu';

export type {
  FilterOperator,
  FilterRule,
  StatusOption,
  ColumnFilterOption,
  ColumnDef,
  ColumnFilterState,
  ColumnFilters,
  DataJournalTab,
  JournalExternalFilter,
  RowTone,
  JournalListItemConfig,
  DataJournalProps,
  DataJournalRemote,
  RegistryQuery,
} from './data-journal/types';
export { PIPELINE_STATUS_OPTIONS, SEARCH_DEBOUNCE_MS } from './data-journal/constants';

/** Задержка передачи запроса в серверном режиме: подряд идущие изменения дают один запрос */
const REMOTE_QUERY_DELAY_MS = 150;
export {
  isColumnFilterActive,
  getColumnFilterBadgeCount,
  getColumnFilterOptions,
} from './data-journal/filters';
export { DataJournalRow, DataJournalTableRow } from './data-journal/rows';
export { areCardPropsEqual, DataJournalCard } from './data-journal/cards';
export { JournalMenuItem } from './data-journal/menu';
export type { JournalMenuTone, JournalMenuItemProps } from './data-journal/menu';

/**
 * Канбан (и @dnd-kit) грузится отдельным файлом только при выборе этого вида:
 * таблицам и карточкам он не нужен. Тип компонента — из исходного модуля, чтобы сохранить обобщение <T>.
 */
const KanbanBoard = dynamic(() => import('@/components/ui/KanbanBoard').then((m) => m.KanbanBoard), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-[360px] items-center justify-center rounded-3xl border border-zinc-200/80 bg-white/70 text-sm text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400">
      Загрузка канбана…
    </div>
  ),
}) as unknown as typeof KanbanBoardComponent;

function UrlSearchParamsSync({ onQuery }: { onQuery: (q: string) => void }) {
  const searchParams = useSearchParams();
  React.useEffect(() => {
    if (!searchParams) return;
    const q = searchParams.get('q') || searchParams.get('search') || '';
    if (q) {
      onQuery(q);
    }
  }, [searchParams, onQuery]);
  return null;
}

export function DataJournal<T extends Record<string, any>>({
  data,
  columns: initialColumns,
  keyField,
  storageKey = 'crm_journal',
  title,
  subtitle,
  searchPlaceholder = 'Поиск по всем полям...',
  externalSearchQuery,
  onSearchChange,
  customActions,
  customRowActions,
  onWhatsApp,
  getRowTone,
  createTooltip,
  onRowClick,
  onStatusChange,
  getStatusOptions,
  onAssignedChange,
  onContextMenuOpen,
  onCreateClick,
  renderCard,
  listItem,
  emptyMessage = 'Записи не найдены',
  totalCount,
  defaultGroupBy,
  onResetAllFilters,
  externalFilters,
  externalFiltersPanel,
  tabs,
  activeTab,
  onTabChange,
  stats,
  onRefresh,
  refreshing = false,
  enableSelection = false,
  selectedIds = [],
  onSelectionChange,
  renderBulkActions,
  kanban,
  remote,
}: DataJournalProps<T>) {
  const { showToast } = useToast();
  // Серверный режим: data — одна страница, отобранная и отсортированная сервером
  const isRemote = Boolean(remote);

  // Мемоизированные строки (areRowPropsEqual) не получают новый onToggleSelect при смене выбора,
  // поэтому колбэк читает актуальные selectedIds/onSelectionChange через ref — иначе каждая
  // следующая отметка затирала предыдущие и массовые действия применялись к одной строке
  const selectionRef = React.useRef({ selectedIds, onSelectionChange });
  selectionRef.current = { selectedIds, onSelectionChange };

  const handleToggleSelectRow = React.useCallback((rowKey: string, checked: boolean) => {
    const { selectedIds: current = [], onSelectionChange: onChange } = selectionRef.current;
    if (!onChange) return;
    if (checked) {
      if (!current.includes(rowKey)) onChange([...current, rowKey]);
    } else {
      onChange(current.filter((id) => id !== rowKey));
    }
  }, []);

  // Стабилизация коллбэков через useCallback для исключения ре-рендеров строк и карточек
  const onRowClickStable = React.useCallback(
    (row: T) => {
      onRowClick?.(row);
    },
    [onRowClick]
  );

  const onStatusChangeCallback = React.useCallback(
    (row: T, newStatus: string) => onStatusChange?.(row, newStatus),
    [onStatusChange]
  );
  // Без обработчика на странице статус показывается бейджем, а не выпадающим списком
  const onStatusChangeStable = onStatusChange ? onStatusChangeCallback : undefined;

  const onAssignedChangeStable = React.useCallback(
    (row: T, newAssigned: string | null) => {
      onAssignedChange?.(row, newAssigned);
    },
    [onAssignedChange]
  );

  // Карточки мемоизированы без сравнения обработчиков — вызываем актуальный onWhatsApp через ref
  const onWhatsAppRef = React.useRef(onWhatsApp);
  onWhatsAppRef.current = onWhatsApp;
  const onWhatsAppStable = React.useCallback((row: T) => onWhatsAppRef.current?.(row), []);

  const onContextMenuOpenStable = React.useCallback(
    (row: T) => {
      onContextMenuOpen?.(row);
    },
    [onContextMenuOpen]
  );

  // Изолированный контроллер контекстного меню ПКМ
  const contextMenuCtrl = useContextMenuController<T>(onContextMenuOpenStable);

  // 1. Режим отображения: Таблица / Карточки / Канбан (если модуль передал конфигурацию доски)
  const viewModes: JournalViewMode[] = kanban ? ['table', 'cards', 'kanban'] : ['table', 'cards'];
  const [viewMode, setViewMode] = React.useState<JournalViewMode>('table');
  const [isClient, setIsClient] = React.useState(false);
  // Телефон (< 768px): карточный вид — компактный список строк, смена статуса — шторкой
  const [isPhone, setIsPhone] = React.useState(false);
  React.useEffect(() => {
    const media = window.matchMedia(`(max-width: ${PHONE_MAX_WIDTH - 1}px)`);
    const update = () => setIsPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [statusSheet, setStatusSheet] = React.useState<{ row: T; options: StatusOption[] } | null>(null);
  const openStatusSheet = React.useCallback((row: T, options: StatusOption[]) => setStatusSheet({ row, options }), []);

  // Компактные строки таблицы: одна настройка для всех таблиц (localStorage), класс dj-compact — app/globals.css
  const [compactRows, setCompactRows] = React.useState(false);
  React.useEffect(() => {
    try {
      setCompactRows(localStorage.getItem(COMPACT_ROWS_STORAGE_KEY) === '1');
    } catch {}
  }, []);
  const toggleCompactRows = () => {
    setCompactRows((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COMPACT_ROWS_STORAGE_KEY, next ? '1' : '0');
      } catch {}
      return next;
    });
  };
  const hasKanban = Boolean(kanban);

  React.useEffect(() => {
    setIsClient(true);
    const isMobile = window.innerWidth < 1024;
    let savedView: string | null = null;
    try {
      savedView = localStorage.getItem(`datajournal_${storageKey}_view`);
    } catch {}
    if (savedView === 'table' || savedView === 'cards' || (savedView === 'kanban' && hasKanban)) {
      setViewMode(savedView);
    } else {
      setViewMode(isMobile ? 'cards' : 'table');
    }
  }, [storageKey, hasKanban]);

  const handleToggleView = (mode: JournalViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(`datajournal_${storageKey}_view`, mode);
    } catch {}
  };
  const nextViewMode = viewModes[(viewModes.indexOf(viewMode) + 1) % viewModes.length];

  // Канбан: ключ строки и текст карточки по умолчанию (заголовок карточки и телефон)
  const getRowKey = React.useCallback((row: T) => String(row[keyField]), [keyField]);
  const kanbanCardText = React.useCallback(
    (row: T) => {
      const phoneCol = initialColumns.find((c) => c.type === 'phone');
      const rawPhone = phoneCol ? (phoneCol.phoneAccessor ? phoneCol.phoneAccessor(row) : String(row[phoneCol.key] || '')) : '';
      const phone = rawPhone.replace(/\D/g, '') ? formatPhoneDisplay(rawPhone) : null;
      const titleCol =
        initialColumns.find((c) => c.cardTitle) ||
        initialColumns.find((c) => c.type !== 'status' && c.type !== 'phone' && !c.technical && columnTextValue(c, row) !== null);
      const titleText = titleCol ? columnTextValue(titleCol, row) : null;
      return { title: titleText || phone || 'Без названия', subtitle: titleText ? phone : null };
    },
    [initialColumns]
  );

  // 2. Очередность и видимость колонок
  const [columnsOrder, setColumnsOrder] = React.useState<string[]>(() =>
    initialColumns.map((c) => c.key)
  );
  const [visibleColumns, setVisibleColumns] = React.useState<Record<string, boolean>>(() =>
    initialColumns.reduce((acc, col) => ({ ...acc, [col.key]: !col.technical }), {})
  );
  const [columnWidths, setColumnWidths] = React.useState<Record<string, number>>(() =>
    initialColumns.reduce(
      (acc, col) => ({ ...acc, [col.key]: col.width || 160 }),
      {}
    )
  );

  React.useEffect(() => {
    try {
      const savedOrder = localStorage.getItem(`datajournal_${storageKey}_order`);
      if (savedOrder) {
        const parsedOrder = JSON.parse(savedOrder) as string[];
        if (Array.isArray(parsedOrder)) {
          // Сохраненный порядок применяется к известным колонкам, новая колонка встает рядом со своей соседкой
          setColumnsOrder(mergeColumnOrder(parsedOrder, initialColumns.map((c) => c.key)));
        }
      }

      const savedVis = localStorage.getItem(`datajournal_${storageKey}_visibility`);
      if (savedVis) {
        const parsedVis = JSON.parse(savedVis) as Record<string, boolean | number>;
        // Служебные колонки показываются только по явному выбору в настройке нового формата:
        // в старых сохранениях (без версии) колонка могла быть видимой до того, как стала служебной
        const explicitTechnical = parsedVis[VISIBILITY_VERSION_KEY] === VISIBILITY_VERSION;
        setVisibleColumns(
          initialColumns.reduce((acc, col) => {
            const saved = parsedVis[col.key];
            const visible =
              col.technical && !explicitTechnical ? false : typeof saved === 'boolean' ? saved : !col.technical;
            return { ...acc, [col.key]: visible };
          }, {} as Record<string, boolean>)
        );
      }

      const savedWidths = localStorage.getItem(`datajournal_${storageKey}_widths`);
      if (savedWidths) {
        setColumnWidths(JSON.parse(savedWidths));
      }
    } catch {
      // Игнорируем ошибки парсинга localStorage
    }
  }, [storageKey, initialColumns]);

  const toggleColumnVisibility = (key: string) => {
    const updated = { ...visibleColumns, [key]: !visibleColumns[key] };
    setVisibleColumns(updated);
    try {
      localStorage.setItem(
        `datajournal_${storageKey}_visibility`,
        JSON.stringify({ ...updated, [VISIBILITY_VERSION_KEY]: VISIBILITY_VERSION })
      );
    } catch {}
  };

  const persistColumnsOrder = (order: string[]) => {
    setColumnsOrder(order);
    try {
      localStorage.setItem(`datajournal_${storageKey}_order`, JSON.stringify(order));
    } catch {}
  };

  /** Перемещение колонки в настройках: на одну позицию вверх/вниз */
  const moveColumn = (key: string, direction: -1 | 1) => {
    const index = columnsOrder.indexOf(key);
    const target = index + direction;
    if (index === -1 || target < 0 || target >= columnsOrder.length) return;
    const next = [...columnsOrder];
    [next[index], next[target]] = [next[target], next[index]];
    persistColumnsOrder(next);
  };

  // 3. Drag-to-resize колонок таблицы
  const resizingRef = React.useRef<{
    columnKey: string;
    startX: number;
    startWidth: number;
  } | null>(null);

  const handleResizeStart = (e: React.MouseEvent, columnKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    const currentWidth = columnWidths[columnKey] || 160;
    resizingRef.current = {
      columnKey,
      startX: e.clientX,
      startWidth: currentWidth,
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!resizingRef.current) return;
      const delta = moveEvent.clientX - resizingRef.current.startX;
      const minW = initialColumns.find((c) => c.key === columnKey)?.minWidth || 80;
      const newWidth = Math.max(minW, resizingRef.current.startWidth + delta);

      setColumnWidths((prev) => {
        const updated = { ...prev, [columnKey]: newWidth };
        return updated;
      });
    };

    const handleMouseUp = () => {
      if (resizingRef.current) {
        localStorage.setItem(
          `datajournal_${storageKey}_widths`,
          JSON.stringify(columnWidths)
        );
      }
      resizingRef.current = null;
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  // 4. Drag-and-drop перестановка колонок
  const [draggedColumnKey, setDraggedColumnKey] = React.useState<string | null>(null);

  const handleDragStart = (e: React.DragEvent, key: string) => {
    e.dataTransfer.setData('text/plain', key);
    setDraggedColumnKey(key);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, targetKey: string) => {
    e.preventDefault();
    const sourceKey = draggedColumnKey || e.dataTransfer.getData('text/plain');
    if (!sourceKey || sourceKey === targetKey) return;

    const newOrder = [...columnsOrder];
    const sourceIndex = newOrder.indexOf(sourceKey);
    const targetIndex = newOrder.indexOf(targetKey);

    if (sourceIndex !== -1 && targetIndex !== -1) {
      newOrder.splice(sourceIndex, 1);
      newOrder.splice(targetIndex, 0, sourceKey);
      persistColumnsOrder(newOrder);
    }
    setDraggedColumnKey(null);
  };

  // 5. Поиск, сортировка и фильтрация в заголовках (th)
  const [searchQuery, setSearchQuery] = React.useState('');
  // Многоуровневая сортировка (lib/utils/sort-rules.ts): заголовок колонки — один уровень, окно
  // «Фильтры и сортировка» — несколько; запоминается для модуля (localStorage)
  const [sortRules, setSortRulesState] = React.useState<SortRule[]>([]);
  React.useEffect(() => {
    try {
      // Только колонки с сортировкой: сохраненный уровень по колонке, которая больше не сортируется, отбрасывается
      setSortRulesState(
        parseSortRules(
          localStorage.getItem(`datajournal_${storageKey}_sort`),
          initialColumns.filter((c) => c.sortable !== false).map((c) => c.key)
        )
      );
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps -- читается один раз для модуля
  }, [storageKey]);
  const setSortRules = React.useCallback(
    (update: SortRule[] | ((prev: SortRule[]) => SortRule[])) => {
      setSortRulesState((prev) => {
        const next = typeof update === 'function' ? update(prev) : update;
        try {
          localStorage.setItem(`datajournal_${storageKey}_sort`, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [storageKey]
  );

  // Фильтры колонок: живут в пределах вкладки браузера (sessionStorage), чтобы при новом
  // входе в модуль не оказаться с незаметно включенным старым фильтром
  const [columnFilters, setColumnFilters] = React.useState<ColumnFilters>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const saved = sessionStorage.getItem(`datajournal_${storageKey}_column_filters`);
      if (saved) return JSON.parse(saved);
    } catch {}
    return {};
  });

  const [activeFilterColumnKey, setActiveFilterColumnKey] = React.useState<string | null>(null);
  const filterPopoverRef = React.useRef<HTMLDivElement | null>(null);
  // Окно фильтра колонки — в портале: его ref и положение кнопки воронки на момент открытия
  const filterPanelRef = React.useRef<HTMLDivElement | null>(null);
  const [filterAnchor, setFilterAnchor] = React.useState<{ top: number; bottom: number; left: number; right: number } | null>(null);

  // Карточный режим: фильтры и группировка
  const [isCardFiltersOpen, setIsCardFiltersOpen] = React.useState(false);
  const [expandedCardFilterCol, setExpandedCardFilterCol] = React.useState<string | null>(null);
  const cardFiltersRef = React.useRef<HTMLDivElement | null>(null);
  const [isMobileGroupByOpen, setIsMobileGroupByOpen] = React.useState(false);
  const mobileGroupByRef = React.useRef<HTMLDivElement | null>(null);

  const [groupByField, setGroupByField] = React.useState<string | null>(() => {
    if (typeof window === 'undefined') return defaultGroupBy || null;
    try {
      const saved = localStorage.getItem(`datajournal_${storageKey}_groupby`);
      if (saved !== null) return saved || null;
    } catch {}
    return defaultGroupBy || null;
  });

  const handleGroupByChange = (field: string | null) => {
    setGroupByField(field);
    try {
      if (field) {
        localStorage.setItem(`datajournal_${storageKey}_groupby`, field);
      } else {
        localStorage.removeItem(`datajournal_${storageKey}_groupby`);
      }
    } catch {}
  };

  type ActiveDropdown = 'columns' | null;
  const [activeDropdown, setActiveDropdown] = React.useState<ActiveDropdown>(null);
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  // Окно «Колонки» с его кнопкой: клик по другим кнопкам панели тоже закрывает окно
  const columnsMenuRef = React.useRef<HTMLDivElement | null>(null);

  // Окно фильтра колонки стоит у кнопки воронки: прокрутка страницы или таблицы и смена размера окна его закрывают
  React.useEffect(() => {
    if (!activeFilterColumnKey) return;
    const close = (e: Event) => {
      const panel = filterPanelRef.current;
      if (e.type === 'scroll' && panel?.contains(e.target as Node)) return;
      // Клавиатура телефона при вводе в поле фильтра меняет размер и прокрутку окна — это не повод закрывать
      if (panel?.contains(document.activeElement)) return;
      setActiveFilterColumnKey(null);
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [activeFilterColumnKey]);

  // Click outside обработчик для всех поповеров и выпадающих меню
  React.useEffect(() => {
    function handleClickOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (columnsMenuRef.current && !columnsMenuRef.current.contains(target)) {
        setActiveDropdown(null);
      }
      if (
        filterPopoverRef.current &&
        !filterPopoverRef.current.contains(target) &&
        !filterPanelRef.current?.contains(target)
      ) {
        setActiveFilterColumnKey(null);
      }
      if (mobileGroupByRef.current && !mobileGroupByRef.current.contains(target)) {
        setIsMobileGroupByOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setActiveDropdown(null);
        setActiveFilterColumnKey(null);
        setIsMobileGroupByOpen(false);
      }
    }

    document.addEventListener('pointerdown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const toggleDropdown = (type: ActiveDropdown) => {
    setActiveDropdown((prev) => (prev === type ? null : type));
  };

  const handleSort = (field: string) => setSortRules((prev) => cycleHeaderSort(prev, field));

  const updateColumnFilter = (key: string, updates: Partial<ColumnFilterState>) => {
    setColumnFilters((prev) => {
      const current = prev[key] || {};
      const nextCol = { ...current, ...updates };
      const updated = { ...prev, [key]: nextCol };
      try {
        sessionStorage.setItem(
          `datajournal_${storageKey}_column_filters`,
          JSON.stringify(updated)
        );
      } catch {}
      return updated;
    });
  };

  const resetColumnFilter = (key: string) => {
    setColumnFilters((prev) => {
      const next = { ...prev };
      delete next[key];
      try {
        sessionStorage.setItem(
          `datajournal_${storageKey}_column_filters`,
          JSON.stringify(next)
        );
      } catch {}
      return next;
    });
  };

  const [urlSearchQuery, setUrlSearchQuery] = React.useState('');

  const handleUrlQueryChange = React.useCallback((q: string) => {
    setUrlSearchQuery(q);
    if (onSearchChange) {
      onSearchChange(q);
    }
  }, [onSearchChange]);

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('q') || params.get('search') || '';
      if (q && !urlSearchQuery) {
        setUrlSearchQuery(q);
        if (onSearchChange) {
          onSearchChange(q);
        }
      }
    }
  }, [onSearchChange, urlSearchQuery]);

  const resetAllFilters = () => {
    externalFilters?.forEach((f) => f.onRemove());
    setColumnFilters({});
    setSearchQuery('');
    setUrlSearchQuery('');
    if (onSearchChange) onSearchChange('');
    if (onResetAllFilters) onResetAllFilters();
    try {
      sessionStorage.removeItem(`datajournal_${storageKey}_column_filters`);
    } catch {}
    showToast('Все фильтры сброшены', 'info');
  };

  const handleSearchInputChange = (val: string) => {
    setSearchQuery(val);
    if (onSearchChange) {
      onSearchChange(val);
    }
  };

  const clearSearch = () => {
    setSearchQuery('');
    setUrlSearchQuery('');
    if (onSearchChange) {
      onSearchChange('');
    }
  };

  // Вычисление отфильтрованных и отсортированных данных
  const effectiveSearch =
    externalSearchQuery !== undefined
      ? externalSearchQuery
      : (searchQuery || urlSearchQuery);
  // Поиск управляется шапкой приложения — своя строка поиска в журнале не нужна
  const hasHeaderSearch = externalSearchQuery !== undefined;

  const totalActiveFilterCount = React.useMemo(() => {
    let count = 0;
    for (const f of Object.values(columnFilters)) {
      if (isColumnFilterActive(f)) {
        count++;
      }
    }
    if (effectiveSearch.trim()) {
      count++;
    }
    return count;
  }, [columnFilters, effectiveSearch]);

  // Фильтрация по поиску — с задержкой 200 мс после ввода (поле ввода обновляется сразу)
  const debouncedSearch = useDebouncedSearch(effectiveSearch);
  /**
   * Текст строки для общего поиска: все значения (объекты — по имени), подписи вариантов колонок
   * (имя сотрудника вместо идентификатора, подпись статуса) и номера телефонов в разных формах.
   * Считается один раз на объект строки; после перезагрузки или правки строка — новый объект.
   */
  const searchEntryOf = React.useMemo(() => {
    const cache = new WeakMap<object, RowSearchEntry>();
    const phoneCols = initialColumns.filter((c) => c.type === 'phone');
    const labelCols = initialColumns
      .map((c) => ({
        col: c,
        labels: new Map<string, string>([
          ...(c.statusOptions || []).map((o) => [o.value, o.label] as [string, string]),
          ...(c.filterOptions || []).map((o) => [o.value, o.label] as [string, string]),
        ]),
      }))
      .filter(({ col, labels }) => col.textValue || labels.size > 0);
    return (item: T): RowSearchEntry => {
      let entry = cache.get(item);
      if (!entry) {
        const parts = Object.values(item).map(searchableText);
        for (const { col, labels } of labelCols) {
          if (col.textValue) parts.push(col.textValue(item) || '');
          const label = labels.get(String(item[col.key] ?? ''));
          if (label) parts.push(label);
        }
        entry = {
          text: parts.join('\u0001').toLowerCase(),
          phones: phoneCols.map((c) => phoneSearchForms(c.phoneAccessor ? c.phoneAccessor(item) : item[c.key])).join(' '),
        };
        cache.set(item, entry);
      }
      return entry;
    };
  }, [initialColumns]);

  const filteredData = React.useMemo(() => {
    // Серверный режим: поиск и фильтры колонок уже применил сервер
    if (isRemote) return data;
    const q = debouncedSearch.trim();
    return data.filter((item) => {
      // 1. Общий поиск: текст строки, имена связанных записей, номер в любой форме
      if (q && !rowMatchesSearch(searchEntryOf(item), q)) return false;

      // 2. Индивидуальные фильтры колонок (th)
      for (const [colKey, f] of Object.entries(columnFilters)) {
        if (!f) continue;
        const col = initialColumns.find((c) => c.key === colKey);
        const itemVal = item[colKey];
        const itemValStr = String(itemVal ?? '');

        // Поиск по подстроке
        if (f.search && f.search.trim()) {
          if (!itemValStr.toLowerCase().includes(f.search.trim().toLowerCase())) {
            return false;
          }
        }

        // Чекбоксы значений
        if (f.selectedValues && f.selectedValues.length > 0) {
          const matches = f.selectedValues.includes(itemValStr);
          if (!matches) return false;
        }

        // Числовой диапазон
        if (
          col?.type === 'number' ||
          col?.type === 'currency' ||
          col?.filterType === 'range'
        ) {
          const num = Number(itemVal);
          if (f.rangeMin !== undefined && f.rangeMin !== '') {
            if (isNaN(num) || num < Number(f.rangeMin)) return false;
          }
          if (f.rangeMax !== undefined && f.rangeMax !== '') {
            if (isNaN(num) || num > Number(f.rangeMax)) return false;
          }
        }

        // Диапазон дат
        if (col?.type === 'date' || col?.filterType === 'dateRange') {
          if (f.rangeMin !== undefined && f.rangeMin !== '') {
            const itemDate = new Date(itemVal);
            const minDate = new Date(String(f.rangeMin));
            if (!isNaN(itemDate.getTime()) && !isNaN(minDate.getTime()) && itemDate < minDate) {
              return false;
            }
          }
          if (f.rangeMax !== undefined && f.rangeMax !== '') {
            const itemDate = new Date(itemVal);
            const maxDate = new Date(`${String(f.rangeMax)}T23:59:59.999`);
            if (!isNaN(itemDate.getTime()) && !isNaN(maxDate.getTime()) && itemDate > maxDate) {
              return false;
            }
          }
        }
      }

      return true;
    });
  }, [isRemote, data, debouncedSearch, columnFilters, initialColumns, searchEntryOf]);

  const sortedData = React.useMemo(() => {
    if (isRemote || sortRules.length === 0) return filteredData;
    // Значение колонки-объекта (сотрудник и т. п.) сортируется по имени
    const byKey = new Map(initialColumns.map((c) => [c.key, c]));
    return sortRows(filteredData, sortRules, (row, field) => {
      const col = byKey.get(field);
      if (col?.sortValue) return col.sortValue(row);
      const val = row[field];
      if (val && typeof val === 'object') return col ? columnTextValue(col, row) : null;
      return val;
    });
  }, [isRemote, filteredData, sortRules, initialColumns]);

  // Колонки, доступные для группировки в карточном режиме
  const groupableColumns = React.useMemo(() => {
    return initialColumns.filter(
      (col) =>
        col.groupable ||
        col.type === 'status' ||
        (col.statusOptions && col.statusOptions.length > 0) ||
        (col.filterOptions && col.filterOptions.length > 0)
    );
  }, [initialColumns]);

  // Группированные данные для карточного режима (Канбан)
  const groupedData = React.useMemo(() => {
    if (!groupByField) return [];
    const col = initialColumns.find((c) => c.key === groupByField);
    const groupsMap = new Map<
      string,
      { groupKey: string; groupLabel: string; statusOpt?: StatusOption; items: T[] }
    >();

    if (col?.statusOptions) {
      for (const opt of col.statusOptions) {
        groupsMap.set(opt.value, {
          groupKey: opt.value,
          groupLabel: opt.label,
          statusOpt: opt,
          items: [],
        });
      }
    } else if (col?.filterOptions) {
      for (const opt of col.filterOptions) {
        groupsMap.set(opt.value, {
          groupKey: opt.value,
          groupLabel: opt.label,
          items: [],
        });
      }
    }

    for (const item of sortedData) {
      const rawVal = item[groupByField];
      const groupKey = String(rawVal ?? '');
      if (!groupsMap.has(groupKey)) {
        let groupLabel = groupKey ? (col ? formatPlainValue(col, groupKey) : groupKey) : '— Не указано —';
        if (col?.filterOptions) {
          const found = col.filterOptions.find((o) => o.value === groupKey);
          if (found) groupLabel = found.label;
        }
        groupsMap.set(groupKey, {
          groupKey,
          groupLabel,
          items: [],
        });
      }
      groupsMap.get(groupKey)!.items.push(item);
    }

    return Array.from(groupsMap.values()).filter(
      (g) => g.items.length > 0 || Boolean(col?.statusOptions)
    );
  }, [sortedData, groupByField, initialColumns]);

  // 6. Пагинация
  const [currentPage, setCurrentPage] = React.useState(1);
  // Размер страницы: 25, 50, 100, 200 — общий для всех таблиц, запоминается
  const [pageSize, setPageSizeState] = React.useState<number>(DEFAULT_PAGE_SIZE);
  React.useEffect(() => {
    try {
      setPageSizeState(parsePageSize(localStorage.getItem(PAGE_SIZE_STORAGE_KEY)));
    } catch {}
  }, []);
  const setPageSize = (size: number) => {
    setPageSizeState(size);
    try {
      localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
    } catch {}
  };

  // Фильтры страницы (ответственный из ссылки и т. п.): смена значения — тоже на первую страницу
  const externalFiltersKey = (externalFilters || []).map((f) => `${f.key}=${f.value}`).join('|');
  // В серверном режиме порядок строк задает сервер: другая сортировка — снова с первой страницы
  const remoteSortKey = isRemote ? JSON.stringify(sortRules) : '';
  React.useEffect(() => {
    setCurrentPage(1);
  }, [effectiveSearch, columnFilters, pageSize, groupByField, activeTab, externalFiltersKey, remoteSortKey]);

  const hasActiveFilters = totalActiveFilterCount > 0;
  // Загрузка: строк еще нет — каркас строк вместо «Записи не найдены» (иначе кажется, что данных нет)
  const showSkeleton = refreshing && data.length === 0;
  // Строки есть, но поиск или фильтры колонок скрыли все — сказать об этом и дать сбросить
  const filteredOut = isRemote
    ? data.length === 0 && (hasActiveFilters || effectiveSearch.trim() !== '' || Boolean(externalFilters?.length))
    : data.length > 0 && (hasActiveFilters || effectiveSearch.trim() !== '');
  const emptyContent = filteredOut ? (
    <span className="inline-flex flex-col items-center gap-2">
      <span>Ничего не найдено по поиску или фильтрам</span>
      <button
        type="button"
        onClick={resetAllFilters}
        className="h-8 px-3 rounded-xl text-xs font-semibold bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 hover:opacity-90 transition-opacity"
      >
        Сбросить фильтры
      </button>
    </span>
  ) : (
    emptyMessage
  );
  // Вместе с фильтрами страницы (статус, ответственный): счетчик кнопки «Фильтры» и строка чипов
  const externalFilterCount = externalFilters?.length || 0;
  const filterBadgeCount = totalActiveFilterCount + externalFilterCount;
  // Вкладки — клиентский фильтр уже загруженного набора, поэтому при них итог считается по данным
  const totalRows = remote
    ? remote.total
    : hasActiveFilters || (tabs && tabs.length > 0)
    ? sortedData.length
    : (totalCount ?? sortedData.length);
  const totalPages = Math.ceil(totalRows / pageSize) || 1;
  const paginatedData = React.useMemo(() => {
    if (isRemote) return sortedData;
    const start = (currentPage - 1) * pageSize;
    return sortedData.slice(start, start + pageSize);
  }, [isRemote, sortedData, currentPage, pageSize]);
  // «Показано X–Y из N» в подвале страниц
  const rangeStart = paginatedData.length > 0 ? (currentPage - 1) * pageSize + 1 : 0;
  const rangeEnd = isRemote
    ? rangeStart > 0
      ? rangeStart + paginatedData.length - 1
      : 0
    : Math.min(currentPage * pageSize, sortedData.length);

  // Серверный режим: после удаления записей текущая страница может оказаться за концом списка
  React.useEffect(() => {
    if (isRemote && currentPage > totalPages) setCurrentPage(totalPages);
  }, [isRemote, currentPage, totalPages]);

  // Серверный режим: запрос (страница, размер, поиск, сортировка, фильтры колонок) уходит странице с задержкой —
  // подряд идущие изменения (загрузка сохраненных настроек, сброс страницы, ввод в фильтр) дают один запрос.
  // Канбан берет первую страницу крупного размера: доска показывает все карточки сразу
  const onQueryChangeRef = React.useRef(remote?.onQueryChange);
  onQueryChangeRef.current = remote?.onQueryChange;
  const remoteQuery = React.useMemo<RegistryQuery | null>(() => {
    if (!isRemote || !isClient) return null;
    const kanbanView = viewMode === 'kanban' && Boolean(kanban);
    return {
      page: kanbanView ? 1 : currentPage,
      pageSize: kanbanView ? REGISTRY_KANBAN_LIMIT : pageSize,
      search: debouncedSearch.trim(),
      sort: sortRules,
      filters: compactFilters(columnFilters),
    };
  }, [isRemote, isClient, viewMode, kanban, currentPage, pageSize, debouncedSearch, sortRules, columnFilters]);
  // Смена вкладки или фильтра страницы на той же странице таблицы — тоже новый запрос
  const remoteQueryKey = remoteQuery ? JSON.stringify([remoteQuery, remote?.scopeKey ?? '']) : '';
  const lastRemoteKeyRef = React.useRef('');
  React.useEffect(() => {
    if (!remoteQuery || remoteQueryKey === lastRemoteKeyRef.current) return;
    const timer = setTimeout(() => {
      lastRemoteKeyRef.current = remoteQueryKey;
      onQueryChangeRef.current?.(remoteQuery);
    }, REMOTE_QUERY_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- запрос сравнивается по ключу
  }, [remoteQueryKey]);

  const orderedColumns = React.useMemo(() => {
    return columnsOrder
      .map((key) => initialColumns.find((c) => c.key === key)!)
      .filter((col) => col && visibleColumns[col.key] !== false);
  }, [columnsOrder, initialColumns, visibleColumns]);

  const tableContainerRef = React.useRef<HTMLDivElement | null>(null);

  // Высота строк измеряется по факту (data-index + measureElement): при оценке «на глаз»
  // позиции строк расходились с реальными и таблица дрожала при прокрутке к концу страницы
  const rowVirtualizer = useVirtualizer({
    count: paginatedData.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => (compactRows ? 33 : 57),
    overscan: 8,
    getItemKey: (index) => String(paginatedData[index]?.[keyField] ?? index),
  });
  const measureRowElement = React.useCallback(
    (el: HTMLTableRowElement | null) => {
      if (el) rowVirtualizer.measureElement(el);
    },
    [rowVirtualizer]
  );

  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalVirtualSize = rowVirtualizer.getTotalSize();

  // Копирование в буфер
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const handleCopy = React.useCallback(
    (text: string, rowKey: string) => {
      navigator.clipboard.writeText(text);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(30);
      }
      setCopiedKey(rowKey);
      showToast('Скопировано в буфер', 'success');
      setTimeout(() => {
        setCopiedKey(null);
      }, 1500);
    },
    [showToast]
  );

  // In-cell смена статуса
  const [activeStatusDropdownRowKey, setActiveStatusDropdownRowKey] = React.useState<
    string | null
  >(null);
  const statusDropdownRef = React.useRef<HTMLDivElement | null>(null);

  // Список статусов строки закрывается кликом вне него и Escape. Клик по кнопке статуса не трогаем:
  // она сама закрывает свой список или открывает список другой строки (без закрытия и повторного открытия)
  React.useEffect(() => {
    if (!activeStatusDropdownRowKey) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (statusDropdownRef.current?.contains(target as Node)) return;
      if (target?.closest?.('[data-status-trigger]')) return;
      setActiveStatusDropdownRowKey(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveStatusDropdownRowKey(null);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeStatusDropdownRowKey]);

  // Вкладки: компактный режим (только значки) — общая настройка для всех модулей;
  // на экранах < md подписи вкладок скрыты всегда
  const [tabsCompact, setTabsCompact] = React.useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = React.useState(false);
  React.useEffect(() => {
    try {
      setTabsCompact(localStorage.getItem('datajournal_tabs_compact') === '1');
    } catch {}
    const mq = window.matchMedia('(max-width: 767px)');
    const apply = () => setIsNarrowViewport(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  const tabsIconsOnly = tabsCompact || isNarrowViewport;

  // Статистика модуля: свернута/развернута, состояние хранится отдельно для каждого реестра
  const [statsOpen, setStatsOpen] = React.useState(true);
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem(`sotka_stats_collapsed_${storageKey}`);
      if (saved === '1') setStatsOpen(false);
      else if (saved === '0') setStatsOpen(true);
    } catch {}
  }, [storageKey]);
  const toggleStats = () => {
    setStatsOpen((prev) => {
      try {
        localStorage.setItem(`sotka_stats_collapsed_${storageKey}`, prev ? '1' : '0');
      } catch {}
      return !prev;
    });
  };
  const toggleTabsCompact = () => {
    setTabsCompact((prev) => {
      try {
        localStorage.setItem('datajournal_tabs_compact', prev ? '0' : '1');
      } catch {}
      return !prev;
    });
  };

  // Свайп влево/вправо по карточкам переключает вкладки (на сенсорных экранах)
  const swipeRef = React.useRef<{ x: number; y: number; at: number } | null>(null);
  const handleSwipeStart = (e: React.TouchEvent) => {
    if (!tabs || tabs.length < 2 || viewMode !== 'cards') return;
    // Касания в шторках и меню (порталы) всплывают сюда по дереву React — их не считаем свайпом
    if (!e.currentTarget.contains(e.target as Node)) {
      swipeRef.current = null;
      return;
    }
    // Горизонтальная прокрутка (строка вкладок, таблица) и модальные окна не переключают вкладки
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('[data-no-swipe], .overflow-x-auto, [role="dialog"]')) {
      swipeRef.current = null;
      return;
    }
    const t = e.touches[0];
    swipeRef.current = { x: t.clientX, y: t.clientY, at: Date.now() };
  };
  const handleSwipeEnd = (e: React.TouchEvent) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start || !tabs || tabs.length < 2 || !onTabChange) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 50 || Date.now() - start.at > 700) return;
    const idx = Math.max(0, tabs.findIndex((tab) => tab.id === (activeTab ?? 'all')));
    const next = dx < 0 ? Math.min(tabs.length - 1, idx + 1) : Math.max(0, idx - 1);
    if (next !== idx) onTabChange(tabs[next].id);
  };

  // Строка вкладок статусов/категорий: на md+ встроена в тулбар, на мобильных — отдельной строкой
  const tabsRow =
    tabs && tabs.length > 0 ? (
      <div
        data-no-swipe=""
        data-tour="journal-tabs"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 w-full min-w-0 whitespace-nowrap"
      >
        <button
          type="button"
          onClick={toggleTabsCompact}
          className={`hidden md:flex h-9 w-9 rounded-xl items-center justify-center flex-shrink-0 border transition-all island-interactive ${
            tabsCompact
              ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-400'
              : 'bg-white/75 dark:bg-zinc-900/75 border-zinc-200/60 dark:border-zinc-800/60 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
          }`}
          title={tabsCompact ? 'Показать названия вкладок' : 'Скрыть названия вкладок (только значки)'}
          aria-label={tabsCompact ? 'Показать названия вкладок' : 'Скрыть названия вкладок'}
          aria-pressed={tabsCompact}
        >
          <Tags className="w-4 h-4" strokeWidth={1.75} />
        </button>
        {tabs.map((tab) => {
          const isActive = (activeTab ?? 'all') === tab.id;
          const TabIcon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange && onTabChange(tab.id)}
              title={tab.count !== undefined ? `${tab.label} (${tab.count})` : tab.label}
              aria-label={tab.label}
              aria-pressed={isActive}
              className={`h-9 ${tabsIconsOnly ? 'px-2.5' : 'px-3.5'} rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all flex-shrink-0 island-interactive border ${
                isActive
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 border-transparent shadow-sm'
                  : 'bg-white/75 dark:bg-zinc-900/75 border-zinc-200/60 dark:border-zinc-800/60 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-white dark:hover:bg-zinc-800'
              }`}
            >
              {TabIcon ? (
                <TabIcon className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
              ) : tabsIconsOnly ? (
                <span
                  className={`w-4 h-4 rounded-md text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${
                    isActive ? 'bg-white/20 dark:bg-zinc-900/15' : 'bg-zinc-200/80 dark:bg-zinc-800'
                  }`}
                >
                  {tab.label.trim().charAt(0).toUpperCase()}
                </span>
              ) : null}
              {!tabsIconsOnly && <span>{tab.label}</span>}
              {tab.count !== undefined && (
                <span
                  className={`min-w-[18px] h-4.5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center ${
                    isActive
                      ? 'bg-white/20 text-white dark:bg-zinc-900/20 dark:text-zinc-900'
                      : 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    ) : null;

  // Чипы активных фильтров (страницы и колонок): строка над таблицей и окно «Фильтры и сортировка»
  const activeFilterChips = (
    <>
          {externalFilters?.map((f) => (
            <span
              key={`external-${f.key}`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs border border-blue-500/20"
            >
              <span className="font-semibold">{f.label}:</span>
              {(f.dotClassName || f.dotColor) && (
                <span
                  className={`w-2 h-2 rounded-full flex-shrink-0 ${f.dotClassName || ''}`}
                  style={f.dotColor ? { backgroundColor: f.dotColor } : undefined}
                />
              )}
              <span className="truncate max-w-[160px]">{f.value}</span>
              <button
                type="button"
                onClick={f.onRemove}
                className="hover:text-rose-500 ml-0.5"
                title="Снять фильтр"
                aria-label={`Снять фильтр «${f.label}»`}
              >
                <X className="w-3 h-3" strokeWidth={2} />
              </button>
            </span>
          ))}
          {Object.entries(columnFilters).map(([colKey, f]) => {
            const col = initialColumns.find((c) => c.key === colKey);
            if (!isColumnFilterActive(f)) return null;
            const label = col?.label || colKey;
            let desc = '';
            if (f.search) desc += `"${f.search}" `;
            if (f.selectedValues && f.selectedValues.length > 0) {
              if (col?.statusOptions) {
                const names = f.selectedValues
                  .map((v) => col.statusOptions?.find((o) => o.value === v)?.label || v)
                  .join(', ');
                desc += names + ' ';
              } else if (col?.filterOptions) {
                const names = f.selectedValues
                  .map((v) => col.filterOptions?.find((o) => o.value === v)?.label || v)
                  .join(', ');
                desc += names + ' ';
              } else {
                desc += f.selectedValues.join(', ') + ' ';
              }
            }
            if (f.rangeMin !== undefined && f.rangeMin !== '') desc += `от ${f.rangeMin} `;
            if (f.rangeMax !== undefined && f.rangeMax !== '') desc += `до ${f.rangeMax} `;

            return (
              <span
                key={colKey}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs border border-blue-500/20"
              >
                <span className="font-semibold">{label}:</span>
                <span className="truncate max-w-[160px]">{desc.trim()}</span>
                <button
                  type="button"
                  onClick={() => resetColumnFilter(colKey)}
                  className="hover:text-rose-500 ml-0.5"
                  title="Снять фильтр"
                >
                  <X className="w-3 h-3" strokeWidth={2} />
                </button>
              </span>
            );
          })}

    </>
  );

  // Компактный список для телефона: одна запись — одна строка, общий «островок» с разделителями
  const listStatusCol = initialColumns.find((c) => c.type === 'status');
  const renderPhoneList = (rows: T[]) => (
    <div className="relative z-10 rounded-2xl backdrop-blur-xl bg-white/85 dark:bg-zinc-900/85 border border-white/20 dark:border-zinc-800/40 shadow-sm divide-y divide-zinc-100 dark:divide-zinc-800/70 overflow-hidden">
      {rows.map((row) => {
        const rowKey = String(row[keyField]);
        const statusOptionsForRow =
          listStatusCol && onStatusChange
            ? getStatusOptions
              ? getStatusOptions(row) || null
              : listStatusCol.statusOptions || PIPELINE_STATUS_OPTIONS
            : null;
        return (
          <DataJournalListItem
            key={rowKey}
            row={row}
            rowKey={rowKey}
            orderedColumns={orderedColumns}
            initialColumns={initialColumns}
            listItem={listItem}
            rowTone={getRowTone?.(row) ?? null}
            statusOptions={statusOptionsForRow}
            onRowClick={onRowClickStable}
            onOpenStatus={openStatusSheet}
            onRowContextMenu={contextMenuCtrl.open}
          />
        );
      })}
    </div>
  );

  return (
    // dj-root (app/globals.css): журнал на всю высоту экрана — подвал страниц у низа, свайп по всему экрану
    <div className="dj-root w-full space-y-4 flex flex-col" onTouchStart={handleSwipeStart} onTouchEnd={handleSwipeEnd}>
      <React.Suspense fallback={null}>
        <UrlSearchParamsSync onQuery={handleUrlQueryChange} />
      </React.Suspense>

      {/* 0. Статистика модуля (сворачивается кнопкой тулбара) */}
      {stats && statsOpen && <div data-journal-stats="">{stats}</div>}

      {/* Панель, активные фильтры и вкладки закреплены под шапкой: при прокрутке остаются на месте */}
      <div className="dj-sticky sticky z-[35] top-[4.25rem] lg:top-20 -mx-1 px-1 -mt-2 pt-2 pb-1 space-y-2 bg-zinc-100/95 dark:bg-zinc-950/95 backdrop-blur-md">
      {/* 1. Верхний управляющий тулбар реестра (ЯРУС 3) */}
      <div
        ref={toolbarRef}
        className="relative z-30 flex items-center justify-between gap-1.5 sm:gap-2.5 p-2 sm:p-3 rounded-2xl sm:rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm min-h-[48px] sm:min-h-[56px] w-full"
      >
        {/* ТАБЛИЧНЫЙ ВИД: Действия + Поиск + Сброс */}
        {viewMode === 'table' ? (
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-shrink-0 md:max-w-[50%]">
            {onCreateClick && (
              <button
                type="button"
                onClick={onCreateClick}
                data-tour="create"
                className="h-9 w-9 md:w-11 md:h-11 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center shadow-md transition-all active:scale-95 island-interactive flex-shrink-0"
                title={createTooltip || 'Добавить запись'}
                aria-label={createTooltip || 'Добавить запись'}
              >
                <Plus className="w-4 h-4 md:w-5 md:h-5" strokeWidth={2} />
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={() => void onRefresh()}
                disabled={refreshing}
                data-tour="journal-refresh"
                className="h-9 w-9 md:h-11 md:w-11 rounded-xl border bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80 flex items-center justify-center transition-all island-interactive flex-shrink-0 disabled:opacity-60 disabled:cursor-wait"
                title="Обновить список"
                aria-label="Обновить список"
              >
                <RefreshCw className={`w-4 h-4 text-blue-500 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              </button>
            )}
            {customActions}

            {/* Строка поиска: только если поиск не вынесен в шапку приложения
                (на экранах < md поиск всегда в MobileHeader) */}
            {!hasHeaderSearch && (
              <div className="relative hidden md:flex w-48 lg:w-64 flex-shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                <input
                  type="text"
                  placeholder={searchPlaceholder}
                  value={effectiveSearch}
                  onChange={(e) => handleSearchInputChange(e.target.value)}
                  className="w-full h-11 pl-9 pr-8 text-xs rounded-xl bg-white/60 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
                {effectiveSearch && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                    title="Очистить поиск"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          /* КАРТОЧНЫЙ ВИД: [ Группировка ] [ Фильтры ] [ Поиск ] */
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-shrink-0 md:max-w-[55%]">
            {onCreateClick && (
              <button
                type="button"
                onClick={onCreateClick}
                data-tour="create"
                className="h-9 w-9 md:w-11 md:h-11 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center shadow-md transition-all active:scale-95 island-interactive flex-shrink-0"
                title={createTooltip || 'Добавить запись'}
                aria-label={createTooltip || 'Добавить запись'}
              >
                <Plus className="w-4 h-4 md:w-5 md:h-5" strokeWidth={2} />
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={() => void onRefresh()}
                disabled={refreshing}
                data-tour="journal-refresh"
                className="h-9 w-9 md:h-11 md:w-11 rounded-xl border bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80 flex items-center justify-center transition-all island-interactive flex-shrink-0 disabled:opacity-60 disabled:cursor-wait"
                title="Обновить список"
                aria-label="Обновить список"
              >
                <RefreshCw className={`w-4 h-4 text-blue-500 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              </button>
            )}
            {customActions}

            {/* [ Поиск ]: только если поиск не вынесен в шапку приложения (на экранах < md — MobileHeader) */}
            {!hasHeaderSearch && (
              <div className="relative hidden md:flex w-44 lg:w-56 flex-shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                <input
                  type="text"
                  placeholder={searchPlaceholder}
                  value={effectiveSearch}
                  onChange={(e) => handleSearchInputChange(e.target.value)}
                  className="w-full h-11 pl-9 pr-8 text-xs rounded-xl bg-white/60 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
                {effectiveSearch && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* По центру (md+): вкладки-фильтры в той же строке, что и действия */}
        {tabsRow ? <div className="hidden md:flex flex-1 min-w-0 px-1">{tabsRow}</div> : <div className="flex-1" />}

        {/* Справа (стандартный порядок): [Статистика] [Группировка — карточки] [Фильтры] [Колонки] [Таблица / Карточки] */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          {stats && (
            <button
              type="button"
              onClick={toggleStats}
              aria-pressed={statsOpen}
              data-tour="journal-stats"
              className={`h-9 md:h-11 w-9 md:w-11 rounded-xl border flex items-center justify-center transition-all island-interactive flex-shrink-0 ${
                statsOpen
                  ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-400'
                  : 'bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'
              }`}
              title={statsOpen ? 'Скрыть статистику' : 'Показать статистику'}
              aria-label={statsOpen ? 'Скрыть статистику' : 'Показать статистику'}
            >
              <BarChart3 className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}
          {viewMode === 'cards' && (
            <>
            {/* [ Группировка: мобильная кнопка Icon-Only с точкой активности и поповером ] */}
            <div className="relative md:hidden flex-shrink-0" ref={mobileGroupByRef}>
              <button
                type="button"
                onClick={() => setIsMobileGroupByOpen((prev) => !prev)}
                aria-haspopup="dialog"
                aria-expanded={isMobileGroupByOpen}
                className={`h-9 w-9 p-0 rounded-xl border flex items-center justify-center relative transition-all island-interactive ${
                  groupByField
                    ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'
                }`}
                title={
                  groupByField
                    ? `Группировка: ${initialColumns.find((c) => c.key === groupByField)?.label || groupByField}`
                    : 'Группировка колонок'
                }
                aria-label="Группировка"
              >
                <Layers className="w-4 h-4" strokeWidth={groupByField ? 2.25 : 1.75} />
                {groupByField && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-blue-600 ring-2 ring-white dark:ring-zinc-900" />
                )}
              </button>

              {isMobileGroupByOpen && (
                <div className="absolute right-0 top-11 z-50 w-52 p-2 rounded-2xl backdrop-blur-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-2xl space-y-1 animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-2 py-1 text-[11px] font-bold text-zinc-500 dark:text-zinc-400 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
                    <span>Группировка</span>
                    <button
                      type="button"
                      onClick={() => setIsMobileGroupByOpen(false)}
                      className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                      aria-label="Закрыть"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleGroupByChange(null);
                      setIsMobileGroupByOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                      !groupByField
                        ? 'bg-zinc-100 dark:bg-zinc-800 font-semibold text-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                    }`}
                  >
                    <span>Без группировки</span>
                    {!groupByField && <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />}
                  </button>
                  {groupableColumns.map((col) => {
                    const isSelected = groupByField === col.key;
                    return (
                      <button
                        key={col.key}
                        type="button"
                        onClick={() => {
                          handleGroupByChange(col.key);
                          setIsMobileGroupByOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                          isSelected
                            ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 font-semibold'
                            : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                        }`}
                      >
                        <span className="truncate">{col.label}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* [ Группировка: десктопный селектор ] */}
            <div className="hidden md:flex items-center gap-1.5 bg-white/60 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-2.5 h-11 flex-shrink-0">
              <Layers className="w-4 h-4 text-zinc-500 dark:text-zinc-400 flex-shrink-0" strokeWidth={1.75} />
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                Группировка:
              </span>
              <select
                value={groupByField || ''}
                onChange={(e) => handleGroupByChange(e.target.value || null)}
                className="bg-transparent text-xs font-semibold text-zinc-800 dark:text-zinc-200 focus:outline-none cursor-pointer"
              >
                <option value="">Без группировки</option>
                {groupableColumns.map((col) => (
                  <option key={col.key} value={col.key}>
                    {col.label}
                  </option>
                ))}
              </select>
            </div>

            </>
          )}
            {/* [ Фильтры {Icon + Badge} ] */}
            <div className="relative flex-shrink-0">
              <button
                type="button"
                onClick={() => setIsCardFiltersOpen(!isCardFiltersOpen)}
                className={`h-9 md:h-11 w-9 md:w-auto p-0 md:px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center md:gap-2 transition-all island-interactive relative ${
                  filterBadgeCount > 0
                    ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'
                }`}
                title="Фильтры и сортировка"
                aria-label="Фильтры и сортировка"
              >
                <Filter
                  className="w-4 h-4"
                  strokeWidth={filterBadgeCount > 0 ? 2.25 : 1.75}
                />
                <span className="hidden md:inline">Фильтры</span>
                {filterBadgeCount > 0 && (
                  <span className="min-w-[18px] h-4.5 px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center md:static absolute -top-1.5 -right-1.5 md:top-auto md:right-auto ring-2 md:ring-0 ring-white dark:ring-zinc-900">
                    {filterBadgeCount}
                  </span>
                )}
                <ChevronDown className="w-3.5 h-3.5 opacity-60 hidden md:inline" strokeWidth={1.75} />
              </button>

              {/* Окно фильтров карточного режима: любое поле записи */}
              <Modal
                open={isCardFiltersOpen}
                onClose={() => setIsCardFiltersOpen(false)}
                title="Фильтры и сортировка"
                subtitle={
                  [
                    filterBadgeCount > 0 ? `Активных фильтров: ${filterBadgeCount}` : null,
                    sortRules.length > 0 ? `Сортировка: ${sortRules.length === 1 ? 'одно поле' : `${sortRules.length} уровня`}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Отбор и порядок записей'
                }
                icon={Filter}
                tone="info"
                size="md"
                footerClassName="justify-between"
                footer={
                  <>
                    <button
                      type="button"
                      disabled={filterBadgeCount === 0}
                      onClick={resetAllFilters}
                      className="text-xs text-rose-600 dark:text-rose-400 hover:text-rose-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 font-medium"
                    >
                      <RotateCcw className="w-3 h-3" strokeWidth={2} />
                      <span>Сбросить все</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCardFiltersOpen(false)}
                      className="h-9 px-4 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-xs font-semibold"
                    >
                      Применить
                    </button>
                  </>
                }
              >
                <div ref={cardFiltersRef} className="space-y-2">
                    {/* Активные фильтры: снять — крестиком, все сразу — «Сбросить все» внизу */}
                    {filterBadgeCount > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pb-1">
                        <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Активные фильтры:</span>
                        {activeFilterChips}
                      </div>
                    )}
                    <SortRulesEditor columns={initialColumns} rules={sortRules} onChange={setSortRules} />
                    {externalFiltersPanel && (
                      <div className="rounded-xl border border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/30 p-3">
                        {externalFiltersPanel}
                      </div>
                    )}
                    {initialColumns
                      .filter(
                        (col) =>
                          col.key !== 'actions' &&
                          (col.filterable !== false || data.some((d) => d[col.key] !== undefined && d[col.key] !== null))
                      )
                      .map((col) => {
                        const f = columnFilters[col.key] || {};
                        const isColFiltered = isColumnFilterActive(f);
                        const isExpanded = expandedCardFilterCol === col.key;
                        const opts = isExpanded ? getColumnFilterOptions(col, data, isRemote) : EMPTY_FILTER_OPTIONS;

                        return (
                          <div
                            key={col.key}
                            className={`rounded-xl border transition-all ${
                              isColFiltered
                                ? 'border-blue-500/40 bg-blue-500/5'
                                : 'border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/30'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedCardFilterCol(isExpanded ? null : col.key)
                              }
                              className="w-full px-3 py-2 text-left flex items-center justify-between text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                            >
                              <span className="flex items-center gap-1.5 truncate">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    isColFiltered ? 'bg-blue-500' : 'bg-transparent'
                                  }`}
                                />
                                <span className="truncate">{col.label}</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                {isColFiltered && (
                                  <span className="text-[11px] text-blue-600 dark:text-blue-400 font-bold">
                                    Активен
                                  </span>
                                )}
                                <ChevronDown
                                  className={`w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 transition-transform ${
                                    isExpanded ? 'rotate-180' : ''
                                  }`}
                                />
                              </div>
                            </button>

                            {isExpanded && (
                              <div className="p-3 pt-0 space-y-2.5 border-t border-zinc-200/50 dark:border-zinc-800/50">
                                {col.type === 'number' ||
                                col.type === 'currency' ||
                                col.filterType === 'range' ? (
                                  <div className="grid grid-cols-2 gap-2 pt-2">
                                    <div>
                                      <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">
                                        От
                                      </label>
                                      <input
                                        type="number"
                                        placeholder="Мин."
                                        value={f.rangeMin ?? ''}
                                        onChange={(e) =>
                                          updateColumnFilter(col.key, {
                                            rangeMin: e.target.value,
                                          })
                                        }
                                        className="w-full h-8 px-2 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs font-mono"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">
                                        До
                                      </label>
                                      <input
                                        type="number"
                                        placeholder="Макс."
                                        value={f.rangeMax ?? ''}
                                        onChange={(e) =>
                                          updateColumnFilter(col.key, {
                                            rangeMax: e.target.value,
                                          })
                                        }
                                        className="w-full h-8 px-2 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs font-mono"
                                      />
                                    </div>
                                  </div>
                                ) : col.type === 'date' || col.filterType === 'dateRange' ? (
                                  <div className="grid grid-cols-2 gap-2 pt-2">
                                    <div>
                                      <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">
                                        С даты
                                      </label>
                                      <input
                                        type="date"
                                        value={f.rangeMin ?? ''}
                                        onChange={(e) =>
                                          updateColumnFilter(col.key, {
                                            rangeMin: e.target.value,
                                          })
                                        }
                                        className="w-full h-8 px-2 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[11px] text-zinc-500 dark:text-zinc-400 block mb-0.5">
                                        По дату
                                      </label>
                                      <input
                                        type="date"
                                        value={f.rangeMax ?? ''}
                                        onChange={(e) =>
                                          updateColumnFilter(col.key, {
                                            rangeMax: e.target.value,
                                          })
                                        }
                                        className="w-full h-8 px-2 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs"
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <div className="pt-2 space-y-2">
                                    <input
                                      type="text"
                                      placeholder="Поиск по значению..."
                                      value={f.search ?? ''}
                                      onChange={(e) =>
                                        updateColumnFilter(col.key, {
                                          search: e.target.value,
                                        })
                                      }
                                      className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs"
                                    />
                                    {opts.length > 0 && (
                                      <div className="max-h-32 overflow-y-auto space-y-1">
                                        {opts.map((opt) => {
                                          const selected = (
                                            f.selectedValues || []
                                          ).includes(opt.value);
                                          return (
                                            <label
                                              key={opt.value}
                                              className="flex items-center justify-between text-xs cursor-pointer py-0.5"
                                            >
                                              <span className="flex items-center gap-2 truncate">
                                                <input
                                                  type="checkbox"
                                                  checked={selected}
                                                  onChange={(e) => {
                                                    const cur = f.selectedValues || [];
                                                    const nxt = e.target.checked
                                                      ? [...cur, opt.value]
                                                      : cur.filter((v) => v !== opt.value);
                                                    updateColumnFilter(col.key, {
                                                      selectedValues: nxt,
                                                    });
                                                  }}
                                                  className="rounded border-zinc-300 text-blue-600"
                                                />
                                                <span className="truncate">{opt.label}</span>
                                              </span>
                                              {opt.count !== undefined && (
                                                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                                                  {opt.count}
                                                </span>
                                              )}
                                            </label>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {isColFiltered && (
                                  <button
                                    type="button"
                                    onClick={() => resetColumnFilter(col.key)}
                                    className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-1 font-medium pt-1"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Сбросить колонку</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                </div>
              </Modal>
            </div>

          {/* Меню настройки видимости колонок (в списке на телефоне колонки не показываются — кнопки нет) */}
          {/* На телефоне окно растягивается по ширине панели (иначе обрезается слева), с md — под кнопкой */}
          <div ref={columnsMenuRef} className={isPhone && viewMode === 'cards' ? 'hidden' : 'md:relative flex-shrink-0'}>
            <button
              type="button"
              onClick={() => toggleDropdown('columns')}
              aria-haspopup="dialog"
              aria-expanded={activeDropdown === 'columns'}
              data-tour="journal-columns"
              className={`h-9 md:h-11 w-9 md:w-auto p-0 md:px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center md:gap-1.5 transition-all island-interactive flex-shrink-0 ${
                activeDropdown === 'columns'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 border-transparent shadow-sm'
                  : 'bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'
              }`}
              title="Настройка отображаемых колонок"
              aria-label="Колонки"
            >
              <SlidersHorizontal className="w-4 h-4" strokeWidth={1.75} />
              <span className="hidden md:inline">Колонки</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-60 hidden md:inline" strokeWidth={1.75} />
            </button>

            {activeDropdown === 'columns' && (
              <div className="absolute inset-x-0 md:inset-x-auto md:right-0 top-12 md:top-[52px] z-50 md:w-72 max-h-[70vh] overflow-y-auto p-3.5 rounded-2xl backdrop-blur-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-2xl space-y-2.5 animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-zinc-800/60 pb-2">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 block">
                      Колонки
                    </span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Видимость и порядок</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveDropdown(null)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
                <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
                  {columnsOrder.map((key, index) => {
                    const col = initialColumns.find((c) => c.key === key);
                    if (!col) return null;
                    return (
                      <div
                        key={col.key}
                        draggable
                        onDragStart={(e) => handleDragStart(e, col.key)}
                        onDragOver={handleDragOver}
                        onDrop={(e) => handleDrop(e, col.key)}
                        className={`flex items-center gap-1.5 pl-1 pr-0.5 py-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/60 text-xs text-zinc-800 dark:text-zinc-200 ${
                          draggedColumnKey === col.key ? 'opacity-40' : ''
                        }`}
                      >
                        <GripVertical className="w-3.5 h-3.5 text-zinc-300 dark:text-zinc-600 cursor-grab flex-shrink-0" strokeWidth={1.75} />
                        <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={visibleColumns[col.key] !== false}
                            onChange={() => toggleColumnVisibility(col.key)}
                            className="rounded border-zinc-300 dark:border-zinc-700 text-zinc-900 focus:ring-0"
                          />
                          <span className={`truncate ${col.technical ? 'text-zinc-500 dark:text-zinc-400' : ''}`}>{col.label}</span>
                        </label>
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => moveColumn(col.key, -1)}
                          className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 disabled:opacity-25 disabled:cursor-not-allowed"
                          title="Переместить выше"
                          aria-label="Переместить выше"
                        >
                          <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
                        </button>
                        <button
                          type="button"
                          disabled={index === columnsOrder.length - 1}
                          onClick={() => moveColumn(col.key, 1)}
                          className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 disabled:opacity-25 disabled:cursor-not-allowed"
                          title="Переместить ниже"
                          aria-label="Переместить ниже"
                        >
                          <ArrowDown className="w-3.5 h-3.5" strokeWidth={2} />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug pt-1 border-t border-zinc-200/60 dark:border-zinc-800/60">
                  Порядок меняется стрелками или перетаскиванием; служебные поля (ID) по умолчанию скрыты.
                </p>
              </div>
            )}
          </div>

          {/* Переключатель вида на телефоне: одна кнопка, значок — текущий вид, нажатие — следующий вид */}
          {(() => {
            const Current = VIEW_MODE_META[viewMode].icon;
            const hint = `${VIEW_MODE_META[viewMode].label} — переключить: ${VIEW_MODE_META[nextViewMode].label.toLowerCase()}`;
            return (
              <button
                type="button"
                onClick={() => handleToggleView(nextViewMode)}
                data-tour="journal-view"
                className="md:hidden h-9 w-9 rounded-xl border flex items-center justify-center transition-all island-interactive flex-shrink-0 bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80"
                title={hint}
                aria-label={hint}
              >
                <Current className="w-4 h-4" strokeWidth={1.75} />
              </button>
            );
          })()}

          {/* Компактные строки — только для таблицы */}
          {viewMode === 'table' && (
            <button
              type="button"
              onClick={toggleCompactRows}
              aria-pressed={compactRows}
              data-tour="journal-density"
              className={`h-9 md:h-11 w-9 md:w-11 rounded-xl border flex items-center justify-center transition-all island-interactive flex-shrink-0 ${
                compactRows
                  ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-400'
                  : 'bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'
              }`}
              title={compactRows ? 'Компактные строки включены — вернуть обычные' : 'Компактные строки: больше записей на экране'}
              aria-label="Компактные строки"
            >
              <Rows4 className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}

          {/* Переключатель вида на компьютере (Таблица / Карточки / Канбан) */}
          <div data-tour="journal-view" className="hidden md:flex items-center bg-zinc-200/60 dark:bg-zinc-800/60 p-1 rounded-xl border border-zinc-200/40 dark:border-zinc-700/40 h-11 flex-shrink-0">
            {viewModes.map((mode) => {
              const Icon = VIEW_MODE_META[mode].icon;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleToggleView(mode)}
                  aria-pressed={viewMode === mode}
                  className={`w-9 h-9 p-2 rounded-lg transition-all flex items-center justify-center ${
                    viewMode === mode
                      ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300'
                  }`}
                  title={VIEW_MODE_META[mode].label}
                  aria-label={VIEW_MODE_META[mode].label}
                >
                  <Icon className="w-4 h-4" strokeWidth={1.75} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Активные фильтры чипами: на компьютере — над таблицей, на телефоне — только в окне «Фильтры и сортировка» */}
      {filterBadgeCount > 0 && (
        <div className="hidden md:flex flex-wrap items-center gap-2 px-1">
          <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Активные фильтры:</span>
          {activeFilterChips}
          <button
            type="button"
            onClick={resetAllFilters}
            className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-[11px] font-semibold transition-colors"
            title="Сбросить все активные фильтры"
          >
            <RotateCcw className="w-3 h-3" strokeWidth={2} />
            Сбросить все
          </button>
        </div>
      )}

      {/* Вкладки на экранах < md: отдельная прокручиваемая строка только со значками */}
      {tabsRow && <div className="md:hidden">{tabsRow}</div>}
      </div>

      {/* 2. Представление данных: Таблица или Карточки */}
      {isClient && viewMode === 'kanban' && kanban ? (
        /* КАНБАН: колонки по выбранной группировке, перенос карточек перетаскиванием */
        <>
        {remote && remote.total > data.length && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            На доске первые {data.length} из {remote.total}. Уточните поиск или фильтры, чтобы увидеть остальные.
          </div>
        )}
        <KanbanBoard<T>
          rows={sortedData}
          getRowKey={getRowKey}
          config={kanban}
          storageKey={storageKey}
          onRowClick={onRowClick ? onRowClickStable : undefined}
          onRowContextMenu={contextMenuCtrl.open}
          getCardText={kanbanCardText}
          emptyMessage={showSkeleton ? 'Загрузка…' : filteredOut ? 'Ничего не найдено по поиску или фильтрам' : emptyMessage}
        />
        </>
      ) : isClient && viewMode === 'table' ? (
        /* ТАБЛИЧНЫЙ ВИД (TABLE VIEW) */
        <div className="relative z-10 w-full overflow-hidden rounded-3xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-sm flex flex-col min-h-[360px]">
          <div
            ref={tableContainerRef}
            className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-280px)] min-h-[320px] flex-1"
          >
            {/* border-separate: границы ячеек остаются на месте у закрепленных шапки и первой колонки */}
            <table className={`w-full min-w-full text-left border-separate border-spacing-0 ${compactRows ? 'dj-compact' : ''}`}>
              {/* Sticky-шапка */}
              <thead className="sticky top-0 z-30">
                <tr className={TABLE_HEAD_GRID}>
                  {enableSelection && (
                    <th className="w-10 px-3 py-3 sticky left-0 z-30 text-center select-none">
                      <input
                        type="checkbox"
                        checked={
                          paginatedData.length > 0 &&
                          paginatedData.every((r) => selectedIds.includes(String(r[keyField])))
                        }
                        onChange={(e) => {
                          if (!onSelectionChange) return;
                          const pageKeys = paginatedData.map((r) => String(r[keyField]));
                          if (e.target.checked) {
                            const merged = Array.from(new Set([...selectedIds, ...pageKeys]));
                            onSelectionChange(merged);
                          } else {
                            const pageKeySet = new Set(pageKeys);
                            onSelectionChange(selectedIds.filter((id) => !pageKeySet.has(id)));
                          }
                        }}
                        className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        title="Выбрать все на странице"
                      />
                    </th>
                  )}
                  {orderedColumns.map((col, colIndex) => {
                    const width = columnWidths[col.key] || 160;
                    const isFirstCol = colIndex === 0;
                    const sortIndex = sortRules.findIndex((r) => r.field === col.key);
                    const isSorted = sortIndex !== -1;
                    const sortOrder = isSorted ? sortRules[sortIndex].order : null;
                    const colFilter = columnFilters[col.key] || {};
                    const isColFiltered = isColumnFilterActive(colFilter);
                    const filterBadge = getColumnFilterBadgeCount(colFilter);
                    const isFilterOpen = activeFilterColumnKey === col.key;
                    // Варианты фильтра считаются только для открытого фильтра: на тысячах строк
                    // расчет по всем колонкам на каждой отрисовке давал подвисания
                    const options = isFilterOpen ? getColumnFilterOptions(col, data, isRemote) : EMPTY_FILTER_OPTIONS;
                    const isRightAligned = colIndex >= orderedColumns.length - 2;

                    const canSort = col.sortable !== false;
                    return (
                      <th
                        key={col.key}
                        style={{ width: `${width}px`, minWidth: `${col.minWidth || 80}px` }}
                        aria-sort={canSort ? (isSorted ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                        draggable
                        onDragStart={(e) => handleDragStart(e, col.key)}
                        onDragOver={handleDragOver}
                        onDrop={(e) => handleDrop(e, col.key)}
                        className={`relative group px-4 py-3 text-xs font-semibold text-zinc-600 dark:text-zinc-300 select-none ${
                          isFirstCol ? `sticky z-30 ${enableSelection ? 'left-10' : 'left-0'}` : ''
                        } ${
                          draggedColumnKey === col.key ? 'opacity-40' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          {/* Сортировка и заголовок: доступна и с клавиатуры (Tab, Enter или пробел) */}
                          <div
                            onClick={() => canSort && handleSort(col.key)}
                            role={canSort ? 'button' : undefined}
                            tabIndex={canSort ? 0 : undefined}
                            title={canSort ? `Сортировать: ${col.label}` : undefined}
                            onKeyDown={
                              canSort
                                ? (e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      handleSort(col.key);
                                    }
                                  }
                                : undefined
                            }
                            className={`flex items-center gap-1.5 flex-1 min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
                              canSort
                                ? 'cursor-pointer hover:text-zinc-900 dark:hover:text-white'
                                : ''
                            }`}
                          >
                            <GripVertical
                              className="w-3 h-3 text-zinc-500 dark:text-zinc-400 opacity-0 group-hover:opacity-100 cursor-grab transition-opacity flex-shrink-0"
                              strokeWidth={1.75}
                            />
                            <span className="truncate">{col.label}</span>
                            {col.sortable !== false && (
                              <span className="text-zinc-500 dark:text-zinc-400 flex-shrink-0">
                                {isSorted && sortRules.length > 1 && (
                                  <span className="mr-0.5 text-[9px] font-bold text-zinc-900 dark:text-zinc-100">{sortIndex + 1}</span>
                                )}
                                {isSorted ? (
                                  sortOrder === 'asc' ? (
                                    <ArrowUp
                                      className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100"
                                      strokeWidth={2}
                                    />
                                  ) : (
                                    <ArrowDown
                                      className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100"
                                      strokeWidth={2}
                                    />
                                  )
                                ) : (
                                  <ArrowUpDown
                                    className="w-3 h-3 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
                                    strokeWidth={1.75}
                                  />
                                )}
                              </span>
                            )}
                          </div>

                          {/* Кнопка воронки фильтра колонки */}
                          {col.filterable !== false && (
                            // ref на обертке с кнопкой: повторное нажатие воронки закрывает фильтр, а не открывает заново
                            <div className="relative flex-shrink-0" ref={isFilterOpen ? filterPopoverRef : undefined}>
                              <button
                                type="button"
                                aria-haspopup="dialog"
                                aria-expanded={isFilterOpen}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const r = e.currentTarget.getBoundingClientRect();
                                  setFilterAnchor({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
                                  setActiveFilterColumnKey(
                                    isFilterOpen ? null : col.key
                                  );
                                }}
                                className={`p-1.5 rounded-lg transition-all flex items-center gap-1 ${
                                  isColFiltered
                                    ? 'bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/40 shadow-sm'
                                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800'
                                }`}
                                title={`Фильтр: ${col.label}`}
                                aria-label={`Фильтр по колонке ${col.label}`}
                              >
                                <Filter
                                  className="w-3.5 h-3.5"
                                  strokeWidth={isColFiltered ? 2 : 1.75}
                                />
                                {filterBadge > 0 && (
                                  <span className="min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
                                    {filterBadge}
                                  </span>
                                )}
                              </button>

                              {/* Контекстный поповер фильтра колонки */}
                              {isFilterOpen && filterAnchor && (
                                <ColumnFilterPopover
                                  column={col}
                                  filterState={colFilter}
                                  onUpdate={(updates) =>
                                    updateColumnFilter(col.key, updates)
                                  }
                                  onReset={() => resetColumnFilter(col.key)}
                                  onClose={() => setActiveFilterColumnKey(null)}
                                  options={options}
                                  isRightAligned={isRightAligned}
                                  anchor={filterAnchor}
                                  panelRef={filterPanelRef}
                                />
                              )}
                            </div>
                          )}

                          {/* Интерактивный разделитель для ресайза ширины (drag-to-resize) */}
                          <div
                            onMouseDown={(e) => handleResizeStart(e, col.key)}
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-500/50 active:bg-blue-600 transition-colors"
                          />
                        </div>
                      </th>
                    );
                  })}
                  {/* Действия строки: контекстное меню (ПКМ или кнопка «⋯») */}
                  <th className="w-10 px-2 py-3 text-center select-none" aria-label="Действия" />
                </tr>
              </thead>

              {/* Тело таблицы */}
              <tbody className="text-xs text-zinc-800 dark:text-zinc-200">
                {paginatedData.length === 0 && showSkeleton ? (
                  Array.from({ length: 8 }, (_, i) => (
                    <tr key={`skeleton-${i}`} aria-hidden="true" className="border-b border-zinc-100 dark:border-zinc-800/60">
                      {enableSelection && <td className="w-10 px-3 py-3" />}
                      {orderedColumns.map((col, j) => (
                        <td key={col.key} className="px-3 py-3">
                          <div
                            className="h-3 rounded-md bg-zinc-200/80 dark:bg-zinc-800 animate-pulse"
                            style={{ width: `${45 + ((i * 7 + j * 13) % 45)}%` }}
                          />
                        </td>
                      ))}
                      <td className="w-10" />
                    </tr>
                  ))
                ) : paginatedData.length === 0 ? (
                  <tr>
                    <td
                      colSpan={orderedColumns.length + (enableSelection ? 1 : 0) + 1}
                      className="px-4 py-16 text-center text-zinc-500 dark:text-zinc-400"
                    >
                      {emptyContent}
                    </td>
                  </tr>
                ) : (
                  <>
                    {virtualRows.length > 0 && virtualRows[0].start > 0 && (
                      <tr>
                        <td
                          colSpan={orderedColumns.length + (enableSelection ? 1 : 0) + 1}
                          style={{
                            height: `${virtualRows[0].start}px`,
                            padding: 0,
                            border: 0,
                          }}
                        />
                      </tr>
                    )}
                    {virtualRows.map((virtualRow) => {
                      const row = paginatedData[virtualRow.index];
                      if (!row) return null;
                      const rowKey = String(row[keyField]);
                      return (
                        <DataJournalRow
                          key={rowKey}
                          row={row}
                          rowKey={rowKey}
                          orderedColumns={orderedColumns}
                          initialColumns={initialColumns}
                          enableSelection={enableSelection}
                          isSelected={selectedIds?.includes(rowKey)}
                          onToggleSelect={handleToggleSelectRow}
                          onRowClick={onRowClickStable}
                          onStatusChange={onStatusChangeStable}
                          getStatusOptions={getStatusOptions}
                          onAssignedChange={onAssignedChangeStable}
                          customRowActions={customRowActions}
                          rowTone={getRowTone?.(row) ?? null}
                          handleCopy={handleCopy}
                          copiedKey={copiedKey}
                          activeStatusDropdownRowKey={activeStatusDropdownRowKey}
                          setActiveStatusDropdownRowKey={setActiveStatusDropdownRowKey}
                          statusDropdownRef={statusDropdownRef}
                          showToast={showToast}
                          onRowContextMenu={contextMenuCtrl.open}
                          virtualIndex={virtualRow.index}
                          measureRef={measureRowElement}
                        />
                      );
                    })}
                    {virtualRows.length > 0 &&
                      totalVirtualSize - virtualRows[virtualRows.length - 1].end > 0 && (
                        <tr>
                          <td
                            colSpan={orderedColumns.length + (enableSelection ? 1 : 0) + 1}
                            style={{
                              height: `${totalVirtualSize - virtualRows[virtualRows.length - 1].end}px`,
                              padding: 0,
                              border: 0,
                            }}
                          />
                        </tr>
                      )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          {/* Прижатый подвал пагинации внутри карточки таблицы */}
          <div className="sticky bottom-0 z-20 border-t border-zinc-200/60 dark:border-zinc-800/60 backdrop-blur-2xl bg-white/95 dark:bg-zinc-900/95 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-2">
              <span>Строк на странице:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-8 px-2.5 text-xs bg-white/60 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-700 rounded-xl text-zinc-800 dark:text-zinc-200 focus:outline-none"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              <span className="hidden sm:inline">
                (Показано {rangeStart}–{rangeEnd} из {totalRows})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="tap-target relative p-1.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Предыдущая страница"
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
              </button>

              <span className="px-3 py-1 font-semibold text-zinc-800 dark:text-zinc-200">
                {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="tap-target relative p-1.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Следующая страница"
              >
                <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </div>
      ) : isClient && viewMode === 'cards' && groupByField && groupedData.filter((g) => g.items.length > 0).length > 0 ? (
        /* КАРТОЧНЫЙ РЕЖИМ С ГРУППИРОВКОЙ (ТОЛЬКО НЕПУСТЫЕ ГРУППЫ) */
        <div className="flex-1 flex flex-col gap-6">
          <div className="relative z-10 space-y-6">
            {groupedData
              .filter((group) => group.items.length > 0)
              .map((group) => (
                <div key={group.groupKey} className="space-y-3">
                  {/* Компактный заголовок группы */}
                  <div className="flex items-center gap-2 px-1">
                    {group.statusOpt ? (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${group.statusOpt.colorClass}`}
                      >
                        {group.statusOpt.icon && <group.statusOpt.icon className="w-3.5 h-3.5" strokeWidth={2} />}
                        {group.statusOpt.label}
                      </span>
                    ) : (
                      <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        {group.groupLabel}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-[11px] font-mono font-bold">
                      {group.items.length}
                    </span>
                  </div>

                  {/* Карточки группы (на телефоне — компактный список) */}
                  {isPhone && !renderCard ? (
                    renderPhoneList(group.items)
                  ) : (
                  <div className={CARD_GRID_CLASS}>
                    {group.items.map((row) => {
                      const rowKey = String(row[keyField]);
                      if (renderCard) {
                        return (
                          <div
                            key={rowKey}
                            className="contents"
                            onContextMenu={(e) => {
                              e.preventDefault();
                              contextMenuCtrl.open(e, row);
                            }}
                          >
                            {renderCard(row)}
                          </div>
                        );
                      }
                      return (
                        <DataJournalCard
                          key={rowKey}
                          row={row}
                          rowKey={rowKey}
                          orderedColumns={orderedColumns}
                          initialColumns={initialColumns}
                          onRowClick={onRowClickStable}
                          onStatusChange={onStatusChangeStable}
                          getStatusOptions={getStatusOptions}
                          onAssignedChange={onAssignedChangeStable}
                          customRowActions={customRowActions}
                          onWhatsApp={onWhatsApp ? onWhatsAppStable : undefined}
                          rowTone={getRowTone?.(row) ?? null}
                          handleCopy={handleCopy}
                          copiedKey={copiedKey}
                          showToast={showToast}
                          onRowContextMenu={contextMenuCtrl.open}
                        />
                      );
                    })}
                  </div>
                  )}
                </div>
              ))}
          </div>

          {/* Подвал пагинации прижат к низу экрана (на телефоне — над нижней панелью), даже если записей мало */}
          <div className="dj-pager mt-auto sticky z-20 px-3 py-2 sm:p-4 rounded-2xl sm:rounded-3xl backdrop-blur-2xl bg-white/90 dark:bg-zinc-900/90 border border-white/20 dark:border-zinc-800/40 shadow-lg text-xs text-zinc-500 dark:text-zinc-400 flex flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline">Строк на странице:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-8 px-2.5 text-xs bg-white/60 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-700 rounded-xl text-zinc-800 dark:text-zinc-200 focus:outline-none"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              <span className="hidden sm:inline">
                (Показано {rangeStart}–{rangeEnd} из {totalRows})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="tap-target relative p-1.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Предыдущая страница"
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
              </button>

              <span className="px-3 py-1 font-semibold text-zinc-800 dark:text-zinc-200">
                {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="tap-target relative p-1.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Следующая страница"
              >
                <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* СТАНДАРТНЫЙ КАРТОЧНЫЙ ВИД (на телефоне — компактный список: 8–9 записей на экране) */
        <div className="flex-1 flex flex-col gap-3 sm:gap-6">
          {isPhone && !renderCard && paginatedData.length > 0 ? (
            renderPhoneList(paginatedData)
          ) : (
          <div className={`relative z-10 ${CARD_GRID_CLASS}`}>
            {paginatedData.length === 0 && showSkeleton ? (
              Array.from({ length: 6 }, (_, i) => (
                <div
                  key={`skeleton-${i}`}
                  aria-hidden="true"
                  className="h-16 sm:h-28 rounded-2xl sm:rounded-3xl bg-zinc-200/60 dark:bg-zinc-800/60 animate-pulse"
                />
              ))
            ) : paginatedData.length === 0 ? (
              <div className="col-span-full p-8 text-center rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 text-xs text-zinc-500 dark:text-zinc-400">
                {emptyContent}
              </div>
            ) : renderCard ? (
              paginatedData.map((row) => (
                <div
                  key={String(row[keyField])}
                  className="contents"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    contextMenuCtrl.open(e, row);
                  }}
                >
                  {renderCard(row)}
                </div>
              ))
            ) : (
              paginatedData.map((row) => {
                const rowKey = String(row[keyField]);
                return (
                  <DataJournalCard
                    key={rowKey}
                    row={row}
                    rowKey={rowKey}
                    orderedColumns={orderedColumns}
                    initialColumns={initialColumns}
                    onRowClick={onRowClickStable}
                    onStatusChange={onStatusChangeStable}
                    getStatusOptions={getStatusOptions}
                    onAssignedChange={onAssignedChangeStable}
                    customRowActions={customRowActions}
                    onWhatsApp={onWhatsApp ? onWhatsAppStable : undefined}
                    rowTone={getRowTone?.(row) ?? null}
                    handleCopy={handleCopy}
                    copiedKey={copiedKey}
                    showToast={showToast}
                    onRowContextMenu={contextMenuCtrl.open}
                  />
                );
              })
            )}
          </div>
          )}

          {/* Подвал пагинации прижат к низу экрана (на телефоне — над нижней панелью), даже если записей мало */}
          <div className="dj-pager mt-auto sticky z-20 px-3 py-2 sm:p-4 rounded-2xl sm:rounded-3xl backdrop-blur-2xl bg-white/90 dark:bg-zinc-900/90 border border-white/20 dark:border-zinc-800/40 shadow-lg text-xs text-zinc-500 dark:text-zinc-400 flex flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline">Строк на странице:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-8 px-2.5 text-xs bg-white/60 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-700 rounded-xl text-zinc-800 dark:text-zinc-200 focus:outline-none"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              <span className="hidden sm:inline">
                (Показано {rangeStart}–{rangeEnd} из {totalRows})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="tap-target relative p-1.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Предыдущая страница"
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
              </button>

              <span className="px-3 py-1 font-semibold text-zinc-800 dark:text-zinc-200">
                {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="tap-target relative p-1.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Следующая страница"
              >
                <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Смена статуса из строки списка на телефоне */}
      {statusSheet &&
        (() => {
          const statusCol = initialColumns.find((c) => c.type === 'status');
          const current = statusCol ? String(statusSheet.row[statusCol.key] ?? '') : '';
          const titleCol = initialColumns.find((c) => c.cardTitle);
          const phoneCol = initialColumns.find((c) => c.type === 'phone');
          const rawPhone = phoneCol?.phoneAccessor ? phoneCol.phoneAccessor(statusSheet.row) : phoneCol ? String(statusSheet.row[phoneCol.key] || '') : '';
          const title = [titleCol ? columnTextValue(titleCol, statusSheet.row) : null, rawPhone ? formatPhoneDisplay(rawPhone) : null]
            .filter(Boolean)
            .join(' · ');
          return (
            <StatusSheet
              title={title}
              current={current}
              options={statusSheet.options}
              onClose={() => setStatusSheet(null)}
              onPick={async (opt) => {
                const row = statusSheet.row;
                setStatusSheet(null);
                try {
                  const result = await onStatusChangeStable?.(row, opt.value);
                  if (result !== false) showToast(`Статус изменен на «${opt.label}»`, 'success');
                } catch (err: any) {
                  showToast(err?.message || 'Не удалось изменить статус', 'error');
                }
              }}
            />
          );
        })()}

      {/* Контекстное меню ПКМ (Изолированный компонент, исключающий ре-рендер таблицы) */}
      <DataJournalContextMenu
        subscribe={contextMenuCtrl.subscribe}
        onClose={contextMenuCtrl.close}
        onRowClick={onRowClick}
        initialColumns={initialColumns}
        customRowActions={customRowActions}
        onWhatsApp={onWhatsApp ? onWhatsAppStable : undefined}
      />

      {/* Плавающий стеклянный островок массовых действий (Apple Island Glassmorphism) */}
      {enableSelection && selectedIds && selectedIds.length > 0 && typeof document !== 'undefined' &&
        createPortal(
          // До lg — над подвалом страниц и нижней навигацией; не шире экрана (лишнее прокручивается вбок)
          <div className="fixed bottom-[calc(var(--app-pager-bottom)+3.5rem)] lg:bottom-8 left-1/2 -translate-x-1/2 z-bulk max-w-[calc(100vw-1.5rem)] overflow-x-auto no-scrollbar flex items-center gap-3 px-4 sm:px-5 py-3 rounded-2xl backdrop-blur-2xl bg-zinc-900/90 dark:bg-zinc-800/95 text-white border border-white/20 shadow-2xl animate-in slide-in-from-bottom-5 duration-200">
            <div className="flex items-center gap-2 flex-shrink-0">
              <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
              <span className="text-xs font-semibold whitespace-nowrap">
                Выбрано: {selectedIds.length}
              </span>
            </div>
            <div className="h-4 w-px bg-white/20" />
            {renderBulkActions &&
              renderBulkActions(selectedIds, () => onSelectionChange?.([]))}
            <button
              type="button"
              onClick={() => onSelectionChange?.([])}
              className="tap-target relative p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors ml-1"
              title="Снять выделение"
              aria-label="Снять выделение"
            >
              <X className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>,
          document.body
        )}
    </div>
  );
}
