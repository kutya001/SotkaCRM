import { memoryCache, invalidateCache } from '../http';

/** Кэш клиента в памяти */
export const cacheApi = {
  invalidate: (pattern?: string | RegExp) => invalidateCache(pattern),
  clear: () => memoryCache.clear(),
  get: (key: string) => memoryCache.get(key),
  get size() {
    return memoryCache.size;
  },
};
