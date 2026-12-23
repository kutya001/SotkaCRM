import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  checkRateLimit,
  LOGIN_ATTEMPTS_POLICY,
  loginRateLimitKey,
  type RateLimitResult,
} from '@/lib/api/rate-limit';

/** База не ответила за это время — считаем в памяти, чтобы вход не зависал */
const DB_TIMEOUT_MS = 2000;

/**
 * Лимит попыток входа и ввода кода сброса на один логин. Счетчик общий для всех экземпляров сервера —
 * в базе (crm_take_login_attempt, 076). При сбое базы — прежний счетчик checkRateLimit, вход не блокируется.
 * Только для сервера: middleware (edge) использует checkRateLimit напрямую.
 */
export async function takeLoginAttempt(scope: 'login' | 'reset', rawLogin: string): Promise<RateLimitResult> {
  const { limit, windowSeconds } = LOGIN_ATTEMPTS_POLICY;
  const key = loginRateLimitKey(scope, rawLogin);

  try {
    const { data, error } = await createAdminClient()
      .rpc('crm_take_login_attempt', {
        p_key: createHash('sha256').update(key).digest('hex'),
        p_limit: limit,
        p_window_seconds: windowSeconds,
      })
      .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
    if (error) throw new Error(error.message);

    const row = data as { allowed: boolean; remaining: number; retry_after: number } | null;
    if (typeof row?.allowed !== 'boolean') throw new Error('Неожиданный ответ crm_take_login_attempt');
    return {
      success: row.allowed,
      limit,
      remaining: row.remaining,
      reset: Math.ceil(Date.now() / 1000) + (row.allowed ? windowSeconds : row.retry_after),
      retryAfter: row.retry_after,
    };
  } catch (err) {
    console.error('Лимит попыток входа: база недоступна, счет в памяти процесса:', err);
    return checkRateLimit(key, LOGIN_ATTEMPTS_POLICY);
  }
}
