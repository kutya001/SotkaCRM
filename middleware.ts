import { type NextRequest, NextResponse } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import {
  getClientIp,
  getRateLimitPolicy,
  checkRateLimit,
  createRateLimitResponse,
  applyRateLimitHeaders,
} from '@/lib/api/rate-limit';
import { API_IP_GUARD_POLICY, apiRateLimitKey, sessionSubjectFromCookies } from '@/lib/api/rate-limit-key';

export async function middleware(request: NextRequest) {
  const start = performance.now();
  const pathname = request.nextUrl.pathname;

  // 1. Защита от перегрузок и брутфорса (Rate Limiting)
  const policy = getRateLimitPolicy(pathname);
  let rateLimitResult = null;

  if (policy) {
    const clientIp = getClientIp(request);
    // x-api-key присылает сам клиент: учитываем его только для синхронизации Sotka,
    // иначе новое значение в каждом запросе дает новую «корзину» и обходит лимит входа
    const apiKey = pathname === '/api/sync/sotka' ? request.headers.get('x-api-key') || '' : '';
    // Вошедший сотрудник — свой лимит (офис за одним IP не делит его на всех), остальные — по адресу
    const subject = pathname.startsWith('/api/v1/') ? sessionSubjectFromCookies(request.cookies.getAll()) : null;
    const rateLimitIdentifier = `${apiRateLimitKey(pathname, clientIp, subject)}${apiKey ? `:${apiKey}` : ''}`;

    // Личный лимит не проверяет подпись токена — поверх него общий запасной лимит на адрес
    const [own, ipGuard] = await Promise.all([
      checkRateLimit(rateLimitIdentifier, policy),
      subject ? checkRateLimit(`api-ip:${clientIp}`, API_IP_GUARD_POLICY) : Promise.resolve(null),
    ]);
    rateLimitResult = ipGuard && !ipGuard.success ? ipGuard : own;

    if (!rateLimitResult.success) {
      const dur = performance.now() - start;
      const rateLimitResponse = createRateLimitResponse(rateLimitResult);
      rateLimitResponse.headers.set(
        'Server-Timing',
        `app;dur=${dur.toFixed(1)};desc="Rate Limiting", total;dur=${dur.toFixed(1)}`
      );
      return rateLimitResponse;
    }
  }

  // 2. Обработка сессии и ролевой модели Supabase
  const response = await updateSession(request);

  // 3. Сквозное логирование задержек и заголовок Server-Timing для API
  if (pathname.startsWith('/api/')) {
    const totalDur = performance.now() - start;
    const durFormatted = totalDur.toFixed(1);

    // Установка W3C заголовка Server-Timing
    response.headers.set(
      'Server-Timing',
      `app;dur=${durFormatted};desc="Application Processing", total;dur=${durFormatted}`
    );

    // Добавление заголовков X-RateLimit-*
    if (rateLimitResult) {
      applyRateLimitHeaders(response.headers, rateLimitResult);
    }

    // Логирование медленных запросов (> 500ms)
    if (totalDur > 500) {
      const userRole = request.cookies.get('crm_role')?.value || 'anon';
      console.warn(
        `[SLOW API] ${request.method} ${pathname} took ${durFormatted}ms | User: ${userRole}`
      );
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static, _next/image
     * - favicon.ico, icon.svg, sitemap.xml, robots.txt
     * - manifest.webmanifest, manifest.json
     * - static assets (.svg, .png, .jpg, .jpeg, .gif, .webp, .ico, .woff, .woff2, .css, .js)
     */
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|manifest.json|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|css|js)$).*)',
  ],
};
