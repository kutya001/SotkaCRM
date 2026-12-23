// Проверка «данные на экране»: кэш клиента API не отдает устаревшее (lib/api/http.ts), списки не обрезаются
// на 1000 строк (lib/supabase/fetch-all.ts), предупреждение о давней синхронизации с Sotka (lib/sellers/sync-status.ts).
// Запуск: node --experimental-strip-types scripts/verify-fresh-data.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PostgrestClient } from '@supabase/postgrest-js';
import { invalidateCache, memoryCache, request } from '../lib/api/http.ts';
import { fetchAllRows } from '../lib/supabase/fetch-all.ts';
import { SYNC_STALE_MS, sellersSyncWarning } from '../lib/sellers/sync-status.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const json = (body, init) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, ...init });

// ---------- Кэш клиента API ----------
{
  const realNow = Date.now;
  const realFetch = globalThis.fetch;
  let now = 1_000_000;
  let version = 1;
  let calls = 0;
  Date.now = () => now;
  globalThis.fetch = async () => {
    calls++;
    return json({ version });
  };
  try {
    assert.equal((await request('/api/v1/plans')).version, 1);
    version = 2;
    now += 29_000;
    assert.equal((await request('/api/v1/plans')).version, 1, 'моложе 30 с — из памяти');
    assert.equal(calls, 1, 'свежий ответ не вызывает лишнего запроса');
    now += 2_000;
    assert.equal((await request('/api/v1/plans')).version, 2, 'старше 30 с — новый ответ, а не старый');

    // Сервер недоступен: устаревшее не выдается за актуальное
    now += 31_000;
    globalThis.fetch = async () => json({ error: 'Сбой' }, { status: 500 });
    await assert.rejects(request('/api/v1/plans'), /Сбой/);

    // Ответ запроса, начатого до изменения данных, в кэш не попадает
    memoryCache.clear();
    let respond;
    globalThis.fetch = () => new Promise((resolve) => (respond = () => resolve(json({ version: 'до правки' }))));
    const pending = request('/api/v1/leads');
    invalidateCache('leads');
    respond();
    await pending;
    assert.equal(memoryCache.size, 0, 'ответ до правки записан в кэш');
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
  }
}

// ---------- Списки без обрезки: настоящий построитель запросов, сервер отдает не больше 1000 строк ----------
{
  const all = Array.from({ length: 2345 }, (_, i) => ({ task_id: i }));
  const urls = [];
  const db = new PostgrestClient('http://local', {
    fetch: async (url) => {
      const u = new URL(String(url));
      urls.push(u);
      const offset = Number(u.searchParams.get('offset') || 0);
      const limit = Math.min(1000, Number(u.searchParams.get('limit') || 1000));
      return json(all.slice(offset, offset + limit));
    },
  });
  const query = db.from('tasks').select('task_id').eq('status', 'new').order('created_at', { ascending: false }).order('task_id');
  const rows = await fetchAllRows((from, to) => query.range(from, to));
  assert.deepEqual(rows, all);
  assert.equal(urls.length, 3);
  for (const u of urls) {
    assert.equal(u.searchParams.get('order'), 'created_at.desc,task_id.asc');
    assert.deepEqual(u.searchParams.getAll('status'), ['eq.new']);
  }
  await assert.rejects(
    fetchAllRows(async () => ({ data: null, error: new Error('сбой базы') })),
    /сбой базы/
  );
}

// ---------- Свежесть данных Sotka ----------
{
  const now = Date.parse('2026-12-23T10:00:00Z');
  const info = (over) => ({ synced_at: new Date(now - 3_600_000).toISOString(), progress: null, failed: false, ...over });
  assert.equal(sellersSyncWarning(info(), now), null);
  assert.equal(sellersSyncWarning(info({ synced_at: new Date(now - SYNC_STALE_MS).toISOString() }), now), null);
  assert.match(sellersSyncWarning(info({ synced_at: '2026-11-27T02:35:39Z' }), now), /не обновлялись 26 дней/);
  assert.match(sellersSyncWarning(info({ synced_at: new Date(now - 37 * 3_600_000).toISOString() }), now), /1 день:/);
  assert.match(sellersSyncWarning(info({ synced_at: new Date(now - 22 * 86_400_000).toISOString() }), now), /22 дня:/);
  assert.match(sellersSyncWarning(info({ synced_at: null }), now), /еще не загружались/);
  assert.match(sellersSyncWarning(info({ progress: { passed: 400, total: 900 } }), now), /400 из 900/);
  assert.match(sellersSyncWarning(info({ failed: true, progress: { passed: 400, total: 900 } }), now), /ошибкой\.$/);
}

// ---------- Подключение в коде ----------
for (const file of ['app/api/v1/tasks/route.ts', 'app/api/v1/goals/route.ts']) {
  assert.match(read(file), /fetchAllRows/, `${file}: список обрезается на 1000 строк`);
}
for (const file of ['app/payouts/page.tsx', 'app/employees/page.tsx']) {
  assert.match(read(file), /loadAllPages</, `${file}: загружается только первая страница списка`);
}
for (const file of ['lib/services/employees.ts', 'lib/services/plans.ts', 'lib/services/rates.ts']) {
  assert.doesNotMatch(read(file), /unstable_cache/, `${file}: серверный кэш отдает устаревший список`);
}
assert.match(read('app/sellers/page.tsx'), /<SellersSyncStatus /);
assert.match(read('components/analytics/EmployeeStatusDetail.tsx'), /setMoreError\(\(err/);

console.log('verify-fresh-data: ok');
