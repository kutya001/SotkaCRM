/**
 * Все строки выборки порциями: PostgREST отдает не больше 1000 строк на запрос и молча обрезает остальное.
 * `page(from, to)` — запрос с `.range(from, to)` и однозначной сортировкой (последний уровень — ключ строки),
 * иначе на границе порций строки повторятся или пропадут.
 * Файл чистый (без импортов): используется на сервере и в scripts/verify-fresh-data.mjs.
 */
export const FETCH_ALL_PAGE_SIZE = 1000;

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += FETCH_ALL_PAGE_SIZE) {
    const { data, error } = await page(from, from + FETCH_ALL_PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < FETCH_ALL_PAGE_SIZE) return rows;
  }
}
