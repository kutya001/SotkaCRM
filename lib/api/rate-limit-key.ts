/**
 * Ключ лимита запросов к API (middleware.ts).
 *
 * Раньше лимит считался по адресу: офис за одним IP делил 120 запросов в минуту на всех сотрудников
 * и получал 429. Теперь для вошедшего сотрудника ключ — его идентификатор из cookie сессии Supabase,
 * для остальных — адрес. Подпись токена здесь не проверяется (маршрут проверит сессию сам), поэтому
 * поверх личного лимита действует общий запасной лимит на адрес — подставные токены его не обходят.
 *
 * Файл чистый (без импортов): работает в Edge-среде middleware и в scripts/verify-registry-speed.mjs.
 */

/** Общий лимит на адрес для всех запросов /api/v1/: офис из 20 сотрудников укладывается с запасом */
export const API_IP_GUARD_POLICY = { limit: 1500, windowSeconds: 60 } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTH_COOKIE_RE = /^sb-.+-auth-token(?:\.(\d+))?$/;

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return atob(padded);
}

/**
 * Идентификатор сотрудника (`sub` токена) из cookie сессии Supabase: `sb-<проект>-auth-token`,
 * возможно разбитой на части `.0`, `.1`…, со значением JSON или `base64-<base64url JSON>`.
 * Без подписи и проверки срока — только для выбора «корзины» лимита. Нет cookie или не разобрать — null.
 */
export function sessionSubjectFromCookies(cookies: readonly { name: string; value: string }[]): string | null {
  const groups = new Map<string, { index: number; value: string }[]>();
  for (const cookie of cookies) {
    const match = AUTH_COOKIE_RE.exec(cookie.name);
    if (!match) continue;
    const base = match[1] !== undefined ? cookie.name.slice(0, cookie.name.lastIndexOf('.')) : cookie.name;
    const list = groups.get(base) || [];
    list.push({ index: match[1] !== undefined ? Number(match[1]) : -1, value: cookie.value });
    groups.set(base, list);
  }

  for (const parts of groups.values()) {
    try {
      let raw = parts
        .sort((a, b) => a.index - b.index)
        .map((p) => p.value)
        .join('');
      try {
        raw = decodeURIComponent(raw);
      } catch {
        /* значение без URL-кодирования */
      }
      if (raw.startsWith('base64-')) raw = decodeBase64Url(raw.slice('base64-'.length));
      const session = JSON.parse(raw);
      const accessToken: unknown = Array.isArray(session) ? session[0] : session?.access_token;
      if (typeof accessToken !== 'string') continue;
      const payloadPart = accessToken.split('.')[1];
      if (!payloadPart) continue;
      const sub = JSON.parse(decodeBase64Url(payloadPart))?.sub;
      if (typeof sub === 'string' && UUID_RE.test(sub)) return sub.toLowerCase();
    } catch {
      /* поврежденная cookie — пробуем следующую */
    }
  }
  return null;
}

/**
 * Ключ лимита для пути: вошедший сотрудник — по своему идентификатору, иначе — по адресу.
 * Вход, синхронизация Sotka и одноразовые ссылки Telegram всегда считаются по адресу.
 */
export function apiRateLimitKey(pathname: string, clientIp: string, subject: string | null): string {
  const byUser = subject && pathname.startsWith('/api/v1/') && pathname !== '/api/v1/auth/login';
  return byUser ? `${pathname}:user:${subject}` : `${pathname}:${clientIp}`;
}
