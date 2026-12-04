// Проверка серверного режима таблиц (пакет 10): формат запроса реестра (страница, поиск, сортировка, фильтры),
// разбор параметров с белым списком колонок, поиск по номеру, фильтр «Оператор», описания реестров лидов
// и продавцов, миграции 069–070, маршруты GET /api/v1/leads и /api/v1/sellers и DataJournal в режиме remote.
// Запуск: node --experimental-strip-types scripts/verify-registry-query.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  REGISTRY_KANBAN_LIMIT,
  REGISTRY_MAX_PAGE_SIZE,
  bishkekDateBound,
  compactFilters,
  encodeSortRules,
  isRegistryFilterActive,
  nationalSearchDigits,
  parseFiltersParam,
  parsePaging,
  parseSortParam,
  registryFilterFields,
  registryQueryParams,
  registrySortFields,
} from '../lib/registry/query.ts';
import {
  LEADS_OPERATOR_FILTER,
  LEADS_REGISTRY_SPEC,
  LEADS_REGISTRY_VIEW,
  LEADS_SEARCH_COLUMNS,
  defaultLeadsSort,
  operatorFilterCondition,
} from '../lib/leads/registry.ts';
import { LEAD_STATUSES } from '../lib/leads/status-rules.ts';
import {
  DEFAULT_SELLERS_SORT,
  SELLERS_REGISTRY_SPEC,
  SELLERS_REGISTRY_VIEW,
  SELLERS_SEARCH_COLUMNS,
  sellerRegistryFacetsFromAggregate,
} from '../lib/sellers/registry.ts';
import { SORT_LEVELS_MAX } from '../lib/utils/sort-rules.ts';
import { readDataJournalSource } from './lib/data-journal-source.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// ---------- Активность фильтра и компактный вид ----------

assert.equal(isRegistryFilterActive(undefined), false);
assert.equal(isRegistryFilterActive({ search: '  ' }), false);
assert.equal(isRegistryFilterActive({ selectedValues: [] }), false);
assert.equal(isRegistryFilterActive({ selectedValues: [''] }), true, '«Не указано» — тоже выбор');
assert.equal(isRegistryFilterActive({ rangeMin: 0 }), true);
assert.deepEqual(
  compactFilters({ a: { search: ' x ' }, b: { search: '' }, c: { rangeMin: '', rangeMax: '2026-12-01' }, d: {} }),
  { a: { search: 'x' }, c: { rangeMax: '2026-12-01' } }
);

// ---------- Сортировка ----------

assert.equal(encodeSortRules([{ field: 'created_at', order: 'desc' }, { field: 'client_name', order: 'asc' }]), 'created_at:desc,client_name:asc');
assert.deepEqual(parseSortParam('created_at:desc,client_name:asc', ['created_at', 'client_name']), [
  { field: 'created_at', order: 'desc' },
  { field: 'client_name', order: 'asc' },
]);
assert.deepEqual(parseSortParam('password:asc,created_at:up,created_at:asc', ['created_at']), [{ field: 'created_at', order: 'asc' }], 'неизвестное поле и направление отброшены');
assert.deepEqual(parseSortParam('a:asc,a:desc', ['a']), [{ field: 'a', order: 'asc' }], 'повтор поля отброшен');
assert.equal(parseSortParam('a:asc,b:asc,c:asc,d:asc,e:asc,f:asc', ['a', 'b', 'c', 'd', 'e', 'f']).length, SORT_LEVELS_MAX);
assert.deepEqual(parseSortParam(null, ['a']), []);

// ---------- Фильтры колонок ----------

assert.deepEqual(parseFiltersParam('not json', ['a']), {});
assert.deepEqual(parseFiltersParam('[1,2]', ['a']), {});
assert.deepEqual(
  parseFiltersParam(JSON.stringify({ status: { selectedValues: ['Встреча', 'Встреча', 5, ''] }, secret: { search: 'x' } }), ['status']),
  { status: { selectedValues: ['Встреча', ''] } },
  'только разрешенные колонки, строки без повторов'
);
{
  const long = 'я'.repeat(500);
  const parsed = parseFiltersParam(JSON.stringify({ a: { search: long, selectedValues: Array.from({ length: 300 }, (_, i) => `v${i}`) } }), ['a']);
  assert.equal(parsed.a.search.length, 200, 'длина текста ограничена');
  assert.equal(parsed.a.selectedValues.length, 200, 'число значений ограничено');
}
assert.deepEqual(parseFiltersParam(JSON.stringify({ a: { rangeMin: 10, rangeMax: ' 2026-12-01 ' } }), ['a']), { a: { rangeMin: '10', rangeMax: '2026-12-01' } });
assert.deepEqual(parseFiltersParam(JSON.stringify({ a: { search: '', selectedValues: [] } }), ['a']), {}, 'пустой фильтр не передается');

// ---------- Страница и параметры запроса ----------

assert.deepEqual(parsePaging(new URLSearchParams('')), { page: 1, limit: 50 });
assert.deepEqual(parsePaging(new URLSearchParams('page=0&limit=100000')), { page: 1, limit: REGISTRY_MAX_PAGE_SIZE });
assert.deepEqual(parsePaging(new URLSearchParams('page=abc&limit=-5')), { page: 1, limit: 1 });
assert.deepEqual(parsePaging(new URLSearchParams('page=3&limit=25'), 50), { page: 3, limit: 25 });
assert.ok(REGISTRY_KANBAN_LIMIT <= REGISTRY_MAX_PAGE_SIZE, 'доска канбана помещается в одну страницу сервера');

assert.deepEqual(registryQueryParams({ page: 2, pageSize: 50, search: '  ', sort: [], filters: { a: { search: '' } } }), { page: 2, limit: 50 });
{
  const params = registryQueryParams({
    page: 1,
    pageSize: 25,
    search: ' Айбек ',
    sort: [{ field: 'created_at', order: 'desc' }],
    filters: { status: { selectedValues: ['Встреча'] } },
  });
  assert.equal(params.search, 'Айбек');
  assert.equal(params.sort, 'created_at:desc');
  assert.deepEqual(JSON.parse(String(params.filters)), { status: { selectedValues: ['Встреча'] } });
}

// ---------- Поиск по номеру и границы дат ----------

assert.equal(nationalSearchDigits('+996 700 12'), '70012');
assert.equal(nationalSearchDigits('0700 123'), '700123');
assert.equal(nationalSearchDigits('996700123456'), '700123456');
assert.equal(nationalSearchDigits('996'), '996', 'короткий запрос «996» — это цифры, а не код страны');
assert.equal(nationalSearchDigits('996123456'), '996123456', 'национальный номер с кодом Beeline 996 не режется');
assert.equal(nationalSearchDigits('+996'), null, 'только код страны — не номер');
assert.equal(nationalSearchDigits('70'), null, 'меньше 3 цифр — не номер');
assert.equal(nationalSearchDigits('Айбек 700'), null, 'текст с буквами — не номер');
assert.equal(bishkekDateBound('2026-12-04', 'start'), '2026-12-04T00:00:00+06:00');
assert.equal(bishkekDateBound('2026-12-04', 'end'), '2026-12-04T23:59:59.999+06:00');
assert.equal(bishkekDateBound('04.12.2026', 'start'), null);

// ---------- Реестр лидов ----------

assert.equal(LEADS_REGISTRY_VIEW, 'crm_leads_registry');
assert.equal(LEADS_REGISTRY_SPEC.tiebreaker, 'lead_id', 'второй ключ — идентификатор: страницы не пересекаются');
{
  const sortFields = registrySortFields(LEADS_REGISTRY_SPEC);
  for (const f of ['client_name', 'phone', 'status', 'next_step', 'assigned_to', 'created_at']) assert.ok(sortFields.includes(f), `сортировка по ${f}`);
  for (const f of ['operator', 'comment', 'preferred_plan_id']) assert.ok(!sortFields.includes(f), `без сортировки по ${f}`);
  assert.ok(registryFilterFields(LEADS_REGISTRY_SPEC, [LEADS_OPERATOR_FILTER]).includes('operator'));
  assert.deepEqual(LEADS_REGISTRY_SPEC.columns.status.values, LEAD_STATUSES, 'статус — только значения воронки');
  assert.equal(LEADS_REGISTRY_SPEC.columns.assigned_to.sortColumn, 'assigned_name', 'ответственный сортируется по имени');
  assert.equal(LEADS_REGISTRY_SPEC.columns.next_step.column, 'next_step_at');
  assert.equal(LEADS_REGISTRY_SPEC.columns.phone.phone, true);
  assert.ok(LEADS_SEARCH_COLUMNS.includes('assigned_name') && LEADS_SEARCH_COLUMNS.includes('point_name'));
}
assert.deepEqual(defaultLeadsSort('today'), [{ field: 'next_step', order: 'asc' }]);
assert.deepEqual(defaultLeadsSort('Встреча'), [{ field: 'created_at', order: 'desc' }]);

// Оператор по коду номера
{
  const lists = { beeline: ['770', '771'], o: ['700'], mega: ['550', 'xx'] };
  assert.equal(operatorFilterCondition(['beeline'], lists), 'phone_prefix.in.(770,771)');
  assert.equal(operatorFilterCondition(['o', 'mega'], lists), 'phone_prefix.in.(550,700)', 'коды не из 3 цифр отброшены');
  assert.equal(
    operatorFilterCondition([''], lists),
    'phone_prefix.is.null,phone_prefix.not.in.(550,700,770,771)',
    '«Не определен» — номер без известного кода'
  );
  assert.equal(operatorFilterCondition(['tele2'], lists), null, 'неизвестный оператор — пустой отбор');
}

// ---------- Миграция 069 и документация ----------

{
  const sql = read('supabase/migrations/069_leads_registry_view.sql');
  for (const token of [
    'CREATE OR REPLACE VIEW public.crm_leads_registry',
    'security_invoker = true',
    'next_step_at',
    'assigned_name',
    'phone_prefix',
    'REVOKE ALL ON public.crm_leads_registry FROM anon, authenticated',
    'GRANT SELECT ON public.crm_leads_registry TO service_role',
    'idx_leads_instagram_trgm',
    'idx_leads_point_name_trgm',
    "NOTIFY pgrst, 'reload schema'",
  ]) {
    assert.ok(sql.includes(token), `миграция 069: ${token}`);
  }
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/, 'миграция 069 без удаляющих операторов');
  assert.ok(read('DB.md').includes('069_leads_registry_view.sql'), 'DB.md описывает миграцию 069');
  assert.ok(read('types/database.types.ts').includes('crm_leads_registry'), 'тип представления в database.types.ts');
}

// ---------- Маршрут и интерфейс ----------

{
  assert.match(read('app/api/v1/leads/route.ts'), /listLeadsRegistryPage\(\{ scopeUserId: canViewAll\('leads'\) \? null : profile\.user_id/, 'область данных сотрудника');
  const route = read('lib/services/leads-registry.ts');
  assert.match(route, /view: LEADS_REGISTRY_VIEW/, 'список читает представление');
  assert.match(route, /parseSortParam\(/);
  assert.match(route, /parseFiltersParam\(/);
  assert.match(route, /applyRegistryFilters\(/);
  assert.match(route, /applyRegistrySort\(/);
  assert.match(route, /applyRegistrySearch\(/);
  assert.match(route, /operatorFilterCondition\(/);
  assert.match(route, /assigned_to\.eq\.\$\{scopeUserId\},created_by\.eq\.\$\{scopeUserId\}/, 'свои лиды: назначенные или созданные');
  assert.match(route, /duplicate_count/, 'дубли номера считает сервер');
  assert.match(route, /fetchRegistryPage</, 'страница и итог — общим помощником');
  assert.doesNotMatch(read('app/api/v1/leads/route.ts'), /missingColumnName/, 'запасной режим до миграций 051–059 убран');

  const server = read('lib/registry/server.ts');
  assert.match(server, /nullsFirst: false/, 'пустые значения в конце в любом направлении');
  assert.match(server, /postgrestListValue/, 'значения списка в кавычках');
  assert.match(server, /PGRST103/, 'страница за концом списка — пустая страница с итогом, а не ошибка');

  const dj = readDataJournalSource();
  assert.match(dj, /remote\?: DataJournalRemote/);
  assert.match(dj, /onQueryChange: \(query: RegistryQuery\) => void/);
  assert.match(dj, /if \(isRemote\) return data;/, 'в серверном режиме журнал не фильтрует строки сам');
  assert.match(dj, /REGISTRY_KANBAN_LIMIT/, 'канбан берет одну крупную страницу');
  assert.match(dj, /getColumnFilterOptions\(col, data, isRemote\)/, 'варианты фильтра без чисел по одной странице');

  const page = read('app/leads/page.tsx');
  assert.match(page, /remote=\{leadsRemote\}/);
  assert.match(page, /tab: status/, 'вкладка уходит на сервер');
  assert.match(page, /scopeKey: `\$\{filterStatus\}\|\$\{filterConsultant\}`/, 'смена вкладки или ответственного перезапрашивает страницу');
  assert.match(dj, /JSON\.stringify\(\[remoteQuery, remote\?\.scopeKey/, 'отбор страницы входит в ключ запроса таблицы');
  assert.doesNotMatch(page, /countPhoneKeys/, 'дубли не считаются по одной странице');
}

// ---------- Реестр продавцов (пакет 10б) ----------

assert.equal(SELLERS_REGISTRY_VIEW, 'crm_sellers_registry');
assert.equal(SELLERS_REGISTRY_SPEC.tiebreaker, 'seller_phone', 'второй ключ — номер-ключ продавца');
{
  const sortFields = registrySortFields(SELLERS_REGISTRY_SPEC);
  for (const f of ['seller_name', 'subscription_state', 'balance', 'registered_at', 'manager_id', 'linked_lead_status', 'connection_confirmation']) {
    assert.ok(sortFields.includes(f), `продавцы: сортировка по ${f}`);
  }
  assert.ok(!sortFields.includes('linked_lead'), 'колонка «Лид» не сортируется сервером');
  assert.equal(SELLERS_REGISTRY_SPEC.columns.manager_id.sortColumn, 'manager_name', 'консультант сортируется по имени');
  assert.equal(SELLERS_REGISTRY_SPEC.columns.seller_phone.phone, true);
  assert.deepEqual(SELLERS_REGISTRY_SPEC.columns.linked_lead_status.values, LEAD_STATUSES, 'статус лида — в порядке воронки');
  assert.ok(SELLERS_SEARCH_COLUMNS.includes('manager_name') && SELLERS_SEARCH_COLUMNS.includes('linked_lead_client_name'));
  assert.deepEqual(DEFAULT_SELLERS_SORT.map((r) => r.field), ['registered_at', 'organization_seq']);
}
assert.equal(SELLERS_REGISTRY_SPEC.columns.is_active.kind, 'boolean');
assert.deepEqual(SELLERS_REGISTRY_SPEC.columns.moderation.values, ['approved', 'pending', 'rejected', 'blocked'], 'модерация — значения enum');
assert.match(read('lib/registry/server.ts'), /kind === 'boolean'[\s\S]{0,200}\['true', 'false'\][\s\S]{0,120}\.is\.\$\{v\}/, 'логическое поле фильтруется is.true / is.false');
assert.equal(sellerRegistryFacetsFromAggregate(null), null, 'сбой счетчиков — «—», а не нули');
assert.equal(sellerRegistryFacetsFromAggregate([1]), null);
{
  const f = sellerRegistryFacetsFromAggregate({ approved: '5', tab_my: 2, hq_tariffs: ['Премиум', 3], hq_stale: true });
  assert.equal(f.approved, 5);
  assert.equal(f.others, 0);
  assert.deepEqual(f.hq_tariffs, ['Премиум']);
  assert.deepEqual(f.plan_names, []);
  assert.equal(f.hq_stale, true);
}
{
  const sql = read('supabase/migrations/070_sellers_registry_view.sql');
  for (const token of [
    'CREATE OR REPLACE VIEW public.crm_sellers_registry',
    'security_invoker = true',
    'manager_name',
    'linked_lead_status',
    'connection_confirmation',
    'ORDER BY c.assigned_at DESC NULLS LAST',
    'REVOKE ALL ON public.crm_sellers_registry FROM anon, authenticated',
    'GRANT SELECT ON public.crm_sellers_registry TO service_role',
    'CREATE OR REPLACE FUNCTION public.crm_seller_registry_facets',
    'GRANT EXECUTE ON FUNCTION public.crm_seller_registry_facets(uuid, uuid, boolean) TO service_role',
    "NOTIFY pgrst, 'reload schema'",
  ]) {
    assert.ok(sql.includes(token), `миграция 070: ${token}`);
  }
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/, 'миграция 070 без удаляющих операторов');
  assert.ok(read('DB.md').includes('070_sellers_registry_view.sql'), 'DB.md описывает миграцию 070');
  const types = read('types/database.types.ts');
  assert.ok(types.includes('crm_sellers_registry') && types.includes('crm_seller_registry_facets'), 'типы представления и функции');
}
{
  const route = read('app/api/v1/sellers/route.ts');
  assert.match(route, /requirePermission\('sellers\.menu'\)/);
  assert.match(route, /listSellersRegistryPage\(\{\s*scopeUserId: ctx\.canViewAll\('sellers'\) \? null : ctx\.profile\.user_id/, 'область данных продавцов');
  assert.match(route, /PG_UUID_REGEX/, 'консультант из запроса проверяется');
  const service = read('lib/services/sellers-registry.ts');
  assert.match(service, /view: SELLERS_REGISTRY_VIEW/);
  assert.match(service, /sellersOwnScopeFilter\(scopeUserId\)/, 'свои и свободные одобренные');
  assert.match(service, /fetchSellerRegistryFacets\(/);
  assert.match(service, /fetchRegistryPage</);
  assert.match(read('lib/services/counters.ts'), /rpc\('crm_seller_registry_facets'/, 'счетчики — только через counters.ts');
  const page = read('app/sellers/page.tsx');
  assert.match(page, /remote=\{sellersRemote\}/);
  assert.match(page, /scopeKey: `\$\{curatorTab\}\|\$\{showOthers\}\|\$\{filterActive\}\|\$\{filterManager\}\|\$\{filterSubscription\}`/, 'вкладка и фильтры страницы перезапрашивают страницу');
  assert.match(page, /facets\?\.hq_stale/, 'устаревшие итоги Sotka — по всей области, а не по странице');
  assert.doesNotMatch(page, /baseSellers|visibleSellers/, 'нет отбора строк на клиенте');
}

console.log('verify-registry-query: OK');
