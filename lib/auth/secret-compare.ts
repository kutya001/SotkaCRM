import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Сравнение секретов за время, не зависящее от совпадения символов: обычное `===` останавливается
 * на первом отличии, и по времени ответа можно подбирать секрет посимвольно.
 * Обе строки сначала хешируются, поэтому длина секрета тоже не раскрывается.
 */
export function secretsEqual(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Запрос фоновой задачи Vercel Cron: заголовок `Authorization: Bearer <CRON_SECRET>`
 * (или сам секрет без префикса). Без CRON_SECRET в окружении фоновые вызовы отклоняются.
 */
export function isCronRequestAuthorized(authorizationHeader: string | null): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || !authorizationHeader) return false;
  const token = authorizationHeader.startsWith('Bearer ') ? authorizationHeader.slice('Bearer '.length) : authorizationHeader;
  return secretsEqual(token, cronSecret);
}
