/**
 * Загрузка всего реестра постранично (лиды, продавцы, подключения): вкладки, фильтры и сортировка
 * работают на клиенте, поэтому нужен весь список.
 *
 * - первая страница отдается сразу (`onFirstPage`) — таблица появляется, не дожидаясь остальных;
 * - остальные страницы грузятся параллельно, не более `concurrency` запросов одновременно,
 *   и складываются в исходном порядке;
 * - потолка «50 страниц» нет: только защитный `maxPages`;
 * - сервер может ограничить размер страницы меньше запрошенного — тогда число страниц считается
 *   по фактическому размеру первой;
 * - строка, сдвинувшаяся между страницами во время загрузки, не дублируется (`keyOf`).
 *
 * Файл чистый (без импортов): используется в браузере и в scripts/verify-registry-speed.mjs.
 */

export interface PageResult<T> {
  items?: T[] | null;
  total?: number | null;
}

export interface LoadAllPagesOptions<T> {
  /** Запрошенный размер страницы */
  pageSize: number;
  /** Загрузка страницы по номеру (с 1) */
  fetchPage: (page: number) => Promise<PageResult<T>>;
  /** Уже загруженная первая страница (например, в Promise.all со справочниками) */
  first?: PageResult<T>;
  /** Вызывается сразу после первой страницы */
  onFirstPage?: (items: T[], total: number) => void;
  /** Одновременных запросов, по умолчанию 4 */
  concurrency?: number;
  /** Защитный предел числа страниц, по умолчанию 400 */
  maxPages?: number;
  /** Ключ строки для защиты от дублей */
  keyOf?: (item: T) => string;
}

export interface LoadAllPagesResult<T> {
  items: T[];
  total: number;
  /** Сколько страниц загружено (вместе с первой) */
  pages: number;
}

export async function loadAllPages<T>(options: LoadAllPagesOptions<T>): Promise<LoadAllPagesResult<T>> {
  const { fetchPage, onFirstPage, keyOf } = options;
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const maxPages = Math.max(1, options.maxPages ?? 400);

  const first = options.first ?? (await fetchPage(1));
  const firstItems = first.items ? [...first.items] : [];
  const total = Math.max(Number(first.total) || 0, firstItems.length);
  onFirstPage?.(firstItems, total);

  // Фактический размер страницы: сервер мог урезать запрошенный
  const effectiveSize =
    firstItems.length > 0 && firstItems.length < options.pageSize && firstItems.length < total
      ? firstItems.length
      : options.pageSize;
  const pageCount = firstItems.length >= total ? 1 : Math.min(maxPages, Math.ceil(total / Math.max(1, effectiveSize)));

  const pages: T[][] = new Array(pageCount);
  pages[0] = firstItems;

  let nextPage = 2;
  const worker = async () => {
    while (nextPage <= pageCount) {
      const page = nextPage++;
      const res = await fetchPage(page);
      pages[page - 1] = res.items ? [...res.items] : [];
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(0, pageCount - 1)) }, worker));

  const items: T[] = [];
  const seen = keyOf ? new Set<string>() : null;
  for (const chunk of pages) {
    for (const item of chunk || []) {
      if (seen) {
        const key = keyOf!(item);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      items.push(item);
    }
  }
  return { items, total, pages: pageCount };
}
