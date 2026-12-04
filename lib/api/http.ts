/**
 * Ядро клиента API: запрос с кэшем в памяти (GET — 30 с), сброс кэша по разделам и событие
 * `sotka:data-changed` для меню, перевод сбоев сети в русский текст.
 */
import { NETWORK_ERROR_MESSAGE, httpStatusMessage } from '@/lib/api/network-errors';

export interface ApiResponse<T = any> {
  data?: T;
  error?: string;
  code?: string;
  details?: any;
}

export interface RequestOptions extends RequestInit {
  bypassCache?: boolean;
  ttl?: number; // кастомный TTL в миллисекундах (по умолчанию 30 000 мс)
}

interface CacheEntry<T = any> {
  data: T;
  timestamp: number;
}

export const memoryCache = new Map<string, CacheEntry>();
const DEFAULT_TTL = 30_000; // 30 секунд

/**
 * Инвалидация кэша по префиксу или регулярному выражению
 */
export function invalidateCache(pattern?: string | RegExp): void {
  if (!pattern) {
    memoryCache.clear();
    return;
  }
  const regex = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
  for (const key of Array.from(memoryCache.keys())) {
    if (regex.test(key)) {
      memoryCache.delete(key);
    }
  }
}

/** Событие окна после мутации: счетчики меню и «Мои дела на сегодня» перечитываются (TodayCountersProvider) */
export const DATA_CHANGED_EVENT = 'sotka:data-changed';

export function invalidateNamespaces(...namespaces: string[]): void {
  for (const ns of namespaces) {
    invalidateCache(ns);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { namespaces } }));
  }
}

async function executeFetch<T>(
  endpoint: string,
  options: RequestOptions,
  cacheKey?: string
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      ...options,
      headers,
    });
  } catch (fetchErr) {
    // Отмена запроса — не ошибка сети
    if ((fetchErr as { name?: string })?.name === 'AbortError') throw fetchErr;
    // «Failed to fetch» / «Load failed»: запрос не дошел до сервера
    const err = new Error(NETWORK_ERROR_MESSAGE) as Error & { code?: string; status: number };
    err.code = 'NETWORK_ERROR';
    err.status = 0;
    throw err;
  }

  const contentType = (response.headers.get('Content-Type') || '').toLowerCase();
  let data: any = null;

  if (response.status === 204) {
    data = null;
  } else if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  } else if (contentType.includes('text/csv')) {
    data = await response.blob().catch(() => null);
    return data as T;
  } else {
    data = await response.text().catch(() => '');
  }

  const serverTiming = response.headers.get('Server-Timing');
  if (process.env.NODE_ENV !== 'production' && serverTiming) {
    console.debug(
      `[API SDK] ${options.method || 'GET'} ${endpoint} | Server-Timing: ${serverTiming}`
    );
  }

  if (!response.ok) {
    // Сообщение сервера (JSON API) — как есть; HTML-страница ошибки шлюза или пустой ответ — понятный текст по коду
    let errorMsg = httpStatusMessage(response.status);
    if (typeof data === 'object' && data !== null && (data.error || data.message)) {
      errorMsg = String(data.error || data.message);
    }

    const err = new Error(errorMsg) as Error & {
      code?: string;
      details?: any;
      status: number;
      retryAfter?: number;
    };
    err.code = (typeof data === 'object' && data?.code) ? data.code : 'HTTP_ERROR';
    err.details = typeof data === 'object' ? data?.details : data;
    err.status = response.status;
    if (response.status === 429) {
      err.retryAfter = data?.retry_after
        ? Number(data.retry_after)
        : Number(response.headers.get('Retry-After')) || 60;
    }
    throw err;
  }

  // Обновляем кэш при успешном GET
  if (cacheKey && (!options.method || options.method === 'GET')) {
    memoryCache.set(cacheKey, {
      data,
      timestamp: Date.now(),
    });
  }

  return data as T;
}

export async function request<T>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const isGet = !options.method || options.method === 'GET';
  const isBlob = endpoint.includes('/export');
  const cacheKey = `GET:${endpoint}`;

  // SWR Кэш для GET-запросов (0ms cache hit)
  if (isGet && !isBlob && !options.bypassCache) {
    const cached = memoryCache.get(cacheKey);
    if (cached) {
      const age = Date.now() - cached.timestamp;
      const ttl = options.ttl ?? DEFAULT_TTL;

      if (age < ttl) {
        // Фоновая фоновая ревалидация (SWR) если прошло более 5с
        if (age > 5_000) {
          executeFetch<T>(endpoint, options, cacheKey).catch(() => {});
        }
        return cached.data as T;
      } else {
        // Данные устарели: фоновая ревалидация с отдачей stale-данных
        executeFetch<T>(endpoint, options, cacheKey).catch(() => {});
        return cached.data as T;
      }
    }
  }

  return executeFetch<T>(endpoint, options, isGet && !isBlob ? cacheKey : undefined);
}

export function buildQuery(params?: Record<string, any>): string {
  if (!params) return '';
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === 'bypassCache' || key === 'ttl') continue;
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value));
    }
  }
  const str = searchParams.toString();
  return str ? `?${str}` : '';
}
