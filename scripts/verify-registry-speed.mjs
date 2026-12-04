// Проверка ускорения реестров: параллельная загрузка страниц (lib/api/load-pages.ts),
// ключ лимита запросов по сотруднику (lib/api/rate-limit-key.ts), общий сравниватель строк
// (lib/utils/sort-rules.ts) и показ карточек колонки канбана порциями (lib/utils/kanban-order.ts).
// Запуск: node --experimental-strip-types scripts/verify-registry-speed.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadAllPages } from '../lib/api/load-pages.ts';
import { API_IP_GUARD_POLICY, apiRateLimitKey, sessionSubjectFromCookies } from '../lib/api/rate-limit-key.ts';
import { RU_COLLATOR, compareSortValues, sortRows } from '../lib/utils/sort-rules.ts';
import { KANBAN_COLUMN_PAGE, nextKanbanLimit } from '../lib/utils/kanban-order.ts';

// ---------- loadAllPages ----------

/** Сервер-заглушка: `total` строк, страница не больше `serverCap`, задержка обратная номеру страницы */
function fakeServer(total, serverCap, { delay = true } = {}) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: `r${i + 1}` }));
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchPage = (pageSize) => async (page) => {
    calls.push(page);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    // Поздние страницы отвечают быстрее — порядок сборки не должен зависеть от порядка ответов
    if (delay) await new Promise((r) => setTimeout(r, Math.max(0, 20 - page)));
    inFlight--;
    const size = Math.min(pageSize, serverCap);
    const from = (page - 1) * size;
    return { items: rows.slice(from, from + size), total };
  };
  return { rows, calls, fetchPage, maxInFlight: () => maxInFlight };
}

{
  // Весь реестр в исходном порядке, первая страница отдается сразу
  const server = fakeServer(1234, 1000);
  let firstSeen = null;
  const res = await loadAllPages({
    pageSize: 100,
    fetchPage: server.fetchPage(100),
    onFirstPage: (items, total) => {
      firstSeen = { count: items.length, total };
    },
    keyOf: (r) => r.id,
  });
  assert.deepEqual(firstSeen, { count: 100, total: 1234 });
  assert.equal(res.total, 1234);
  assert.equal(res.pages, 13);
  assert.equal(res.items.length, 1234);
  assert.deepEqual(res.items.map((r) => r.id), server.rows.map((r) => r.id));
  // Не больше 4 запросов одновременно по умолчанию, каждая страница — один раз
  assert.ok(server.maxInFlight() <= 4, `одновременно ${server.maxInFlight()} запросов`);
  assert.deepEqual([...server.calls].sort((a, b) => a - b), Array.from({ length: 13 }, (_, i) => i + 1));
}

{
  // Больше 50 страниц — без старого потолка, параллельность задается
  const server = fakeServer(6000, 1000, { delay: false });
  const res = await loadAllPages({ pageSize: 100, fetchPage: server.fetchPage(100), concurrency: 6 });
  assert.equal(res.pages, 60);
  assert.equal(res.items.length, 6000);
  assert.ok(server.maxInFlight() <= 6);
}

{
  // Сервер урезал страницу (просили 1000, отдает 500): страниц по фактическому размеру
  const server = fakeServer(1700, 500, { delay: false });
  const res = await loadAllPages({ pageSize: 1000, fetchPage: server.fetchPage(1000) });
  assert.equal(res.pages, 4);
  assert.equal(res.items.length, 1700);
  assert.deepEqual(res.items.map((r) => r.id), server.rows.map((r) => r.id));
}

{
  // Готовая первая страница не запрашивается повторно; одна страница — один вызов
  const server = fakeServer(80, 1000, { delay: false });
  const first = await server.fetchPage(100)(1);
  server.calls.length = 0;
  const res = await loadAllPages({ pageSize: 100, fetchPage: server.fetchPage(100), first });
  assert.equal(res.pages, 1);
  assert.equal(res.items.length, 80);
  assert.deepEqual(server.calls, []);
}

{
  // Строка, сдвинувшаяся на следующую страницу во время загрузки, не дублируется
  const pagesData = {
    1: [{ id: 'a' }, { id: 'b' }],
    2: [{ id: 'b' }, { id: 'c' }],
    3: [{ id: 'd' }],
  };
  const res = await loadAllPages({
    pageSize: 2,
    fetchPage: async (page) => ({ items: pagesData[page], total: 5 }),
    keyOf: (r) => r.id,
  });
  assert.deepEqual(res.items.map((r) => r.id), ['a', 'b', 'c', 'd']);
}

{
  // Пустой реестр и защитный предел страниц
  const empty = await loadAllPages({ pageSize: 50, fetchPage: async () => ({ items: [], total: 0 }) });
  assert.deepEqual(empty, { items: [], total: 0, pages: 1 });
  const server = fakeServer(1000, 1000, { delay: false });
  const capped = await loadAllPages({ pageSize: 10, fetchPage: server.fetchPage(10), maxPages: 3 });
  assert.equal(capped.pages, 3);
  assert.equal(capped.items.length, 30);
}

{
  // Ошибка страницы не теряется молча
  await assert.rejects(
    loadAllPages({
      pageSize: 1,
      fetchPage: async (page) => {
        if (page === 2) throw new Error('сбой');
        return { items: [{ id: page }], total: 3 };
      },
    }),
    /сбой/
  );
}

// ---------- Лимит запросов по сотруднику ----------

const b64url = (text) => Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const SUB = '0B5A5F2E-1C2D-4E3F-8A9B-0C1D2E3F4A5B';
const jwt = `${b64url('{"alg":"HS256"}')}.${b64url(JSON.stringify({ sub: SUB, role: 'authenticated' }))}.signature`;
const session = JSON.stringify({ access_token: jwt, refresh_token: 'r', user: { id: SUB } });

// Формат @supabase/ssr: base64-префикс
assert.equal(
  sessionSubjectFromCookies([{ name: 'sb-qfsfgthlbjacxyxuvrnr-auth-token', value: `base64-${b64url(session)}` }]),
  SUB.toLowerCase()
);
// Старый формат: JSON, закодированный для URL
assert.equal(
  sessionSubjectFromCookies([{ name: 'sb-proj-auth-token', value: encodeURIComponent(session) }]),
  SUB.toLowerCase()
);
// Массив [access_token, refresh_token]
assert.equal(
  sessionSubjectFromCookies([{ name: 'sb-proj-auth-token', value: encodeURIComponent(JSON.stringify([jwt, 'r'])) }]),
  SUB.toLowerCase()
);
// Cookie разбита на части .0/.1/.2 и пришла не по порядку
{
  const value = `base64-${b64url(session)}`;
  const third = Math.ceil(value.length / 3);
  const parts = [value.slice(0, third), value.slice(third, 2 * third), value.slice(2 * third)];
  assert.equal(
    sessionSubjectFromCookies([
      { name: 'crm_role', value: 'admin' },
      { name: 'sb-proj-auth-token.2', value: parts[2] },
      { name: 'sb-proj-auth-token.0', value: parts[0] },
      { name: 'sb-proj-auth-token.1', value: parts[1] },
    ]),
    SUB.toLowerCase()
  );
}
// Нет cookie, мусор, токен без sub или с sub не-UUID — null
assert.equal(sessionSubjectFromCookies([]), null);
assert.equal(sessionSubjectFromCookies([{ name: 'sb-proj-auth-token', value: 'base64-@@@' }]), null);
assert.equal(sessionSubjectFromCookies([{ name: 'sb-proj-auth-token', value: '{"access_token":"abc"}' }]), null);
{
  const badSub = `${b64url('{}')}.${b64url(JSON.stringify({ sub: 'admin' }))}.x`;
  assert.equal(
    sessionSubjectFromCookies([{ name: 'sb-proj-auth-token', value: encodeURIComponent(JSON.stringify({ access_token: badSub })) }]),
    null
  );
}
// Поврежденная cookie одного проекта не мешает рабочей другого
assert.equal(
  sessionSubjectFromCookies([
    { name: 'sb-old-auth-token', value: 'broken' },
    { name: 'sb-proj-auth-token', value: `base64-${b64url(session)}` },
  ]),
  SUB.toLowerCase()
);

// Ключ: вошедший сотрудник — по себе, вход и маршруты вне /api/v1 — по адресу
assert.equal(apiRateLimitKey('/api/v1/leads', '1.2.3.4', 'u1'), '/api/v1/leads:user:u1');
assert.equal(apiRateLimitKey('/api/v1/leads', '1.2.3.4', null), '/api/v1/leads:1.2.3.4');
assert.equal(apiRateLimitKey('/api/v1/auth/login', '1.2.3.4', 'u1'), '/api/v1/auth/login:1.2.3.4');
assert.equal(apiRateLimitKey('/api/sync/sotka', '1.2.3.4', 'u1'), '/api/sync/sotka:1.2.3.4');
assert.equal(apiRateLimitKey('/api/telegram/confirm/x', '1.2.3.4', 'u1'), '/api/telegram/confirm/x:1.2.3.4');
assert.ok(API_IP_GUARD_POLICY.limit >= 1000 && API_IP_GUARD_POLICY.windowSeconds === 60);

// middleware: общий лимит на адрес проверяется вместе с личным
{
  const mw = readFileSync(new URL('../middleware.ts', import.meta.url), 'utf8');
  assert.match(mw, /sessionSubjectFromCookies\(/);
  assert.match(mw, /apiRateLimitKey\(/);
  assert.match(mw, /API_IP_GUARD_POLICY/);
}

// ---------- Общий сравниватель строк ----------

assert.ok(RU_COLLATOR instanceof Intl.Collator);
assert.ok(compareSortValues('Лид 2', 'Лид 10') < 0, 'числа внутри строк — по значению');
assert.equal(compareSortValues('ёлка', 'Ёлка'), 0, 'регистр не важен');
assert.ok(compareSortValues('Алия', 'Бакыт') < 0);
assert.ok(compareSortValues(2, 10) < 0);
assert.deepEqual(
  sortRows([{ n: 'в' }, { n: 'А' }, { n: '' }, { n: 'б' }], [{ field: 'n', order: 'asc' }]).map((r) => r.n),
  ['А', 'б', 'в', '']
);

// ---------- Канбан: карточки колонки порциями ----------

assert.equal(KANBAN_COLUMN_PAGE, 50);
assert.equal(nextKanbanLimit(50, 180), 100);
assert.equal(nextKanbanLimit(100, 180), 150);
assert.equal(nextKanbanLimit(150, 180), 180);
assert.equal(nextKanbanLimit(0, 30), 30);
assert.equal(nextKanbanLimit(50, 400, 100), 200);

// ---------- Реестры используют параллельную загрузку и точечное обновление ----------

{
  const src = readFileSync(new URL('../app/connections/page.tsx', import.meta.url), 'utf8');
  assert.match(src, /loadAllPages[<(]/, 'подключения: загрузка через loadAllPages');
  assert.doesNotMatch(src, /page\s*<=\s*50\b/, 'подключения: старый потолок 50 страниц');
}
// Лиды и продавцы — серверный режим таблицы (пакет 10): одна страница по запросу, без загрузки всего реестра
for (const [page, remote] of [
  ['app/leads/page.tsx', 'leadsRemote'],
  ['app/sellers/page.tsx', 'sellersRemote'],
]) {
  const src = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
  assert.match(src, new RegExp(`remote=\\{${remote}\\}`), `${page}: DataJournal в серверном режиме`);
  assert.match(src, /registryQueryParams\(/, `${page}: запрос таблицы уходит на сервер`);
  assert.doesNotMatch(src, /loadAllPages/, `${page}: весь реестр больше не грузится`);
}
assert.match(readFileSync(new URL('../app/leads/page.tsx', import.meta.url), 'utf8'), /refreshLeads\(/);
assert.match(readFileSync(new URL('../app/sellers/page.tsx', import.meta.url), 'utf8'), /refreshSellers\(/);

// Главная и аналитика берут имя из сессии, без отдельного запроса профиля
for (const page of ['app/page.tsx', 'app/analytics/page.tsx']) {
  const src = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
  assert.doesNotMatch(src, /getUserProfileAndKpi/, `${page}: лишний запрос профиля`);
}

// Канбан, тур и «Что нового» грузятся отдельными файлами
assert.match(readFileSync(new URL('../components/ui/DataJournal.tsx', import.meta.url), 'utf8'), /dynamic\(\(\) => import\('@\/components\/ui\/KanbanBoard'\)/);
{
  const guide = readFileSync(new URL('../components/onboarding/GuideProvider.tsx', import.meta.url), 'utf8');
  assert.match(guide, /dynamic\(\(\) => import\('\.\/TourOverlay'\)/);
  assert.match(guide, /dynamic\(\(\) => import\('\.\/WhatsNewModal'\)/);
}

console.log('verify-registry-speed: OK');
