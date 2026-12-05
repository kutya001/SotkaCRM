// Проверка «Динамики статусов» (миграция 071): разбор ответов базы, раскладка по дням / неделям / месяцам
// без пропусков, фильтр по сотрудникам, периоды главной, сводка «сотрудник × статус», шкала графика,
// права маршрутов и миграции, линейный график на аналитике и на главной.
// Запуск: node --experimental-strip-types scripts/verify-status-dynamics.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  DEFAULT_DYNAMICS_PERIOD,
  DYNAMICS_PERIODS,
  MAX_BUCKETS,
  NO_ACTOR_LABEL,
  REMOVED_ACTOR_LABEL,
  availableGranularities,
  bucketCount,
  bucketEnd,
  bucketLabel,
  bucketStart,
  buildEmployeeStatusTable,
  buildTimeline,
  defaultGranularity,
  dynamicsPeriodDates,
  dynamicsStatuses,
  filterCells,
  isDynamicsPeriodId,
  niceTicks,
  parseStatusDynamics,
  parseStatusLeads,
  timelineRange,
} from '../lib/analytics/status-dynamics.ts';
import { LEAD_STATUSES } from '../lib/leads/status-rules.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';
const GONE = '99999999-9999-9999-9999-999999999999';

// --- Разбор ответа crm_lead_status_dynamics -------------------------------------------------------------------
const raw = {
  cells: [
    ['2026-12-01', A, 'Обработан', 3],
    ['2026-12-01', A, 'Назначен', '2'],
    ['2026-12-02', B, 'Встреча', 1],
    ['2026-12-02', null, 'Открыт', 4],
    ['2026-12-03', A, 'Подписан', 1],
    ['2026-12-08', GONE, 'Отмена', 2],
    ['2026-12-03', A, 'Обработан', 0],
    ['2026-13-01', A, 'Обработан', 1],
    ['2026-12-03', A, '', 1],
    'мусор',
  ],
  actors: [
    [A, 5, 1],
    [B, 1, 0],
    [null, 4, 4],
    [GONE, 2, 0],
  ],
  leads: 11,
  journal_start: '2026-11-20T08:00:00+00:00',
};
const dyn = parseStatusDynamics(raw);
assert.ok(dyn);
assert.equal(dyn.cells.length, 6, 'нули, неверные даты, пустой статус и мусор отброшены');
assert.deepEqual(dyn.cells[1], { day: '2026-12-01', actor_id: A, status: 'Назначен', count: 2 });
assert.equal(dyn.cells[3].actor_id, null, 'без сотрудника — null');
assert.equal(dyn.leads, 11);
assert.equal(dyn.journal_start, '2026-11-20T08:00:00+00:00');
assert.equal(parseStatusDynamics(null), null);
assert.equal(parseStatusDynamics([]), null);
assert.equal(parseStatusDynamics({ cells: [] }), null, 'без actors — неожиданный ответ');
assert.deepEqual(parseStatusDynamics({ cells: [], actors: [], leads: null, journal_start: null }), {
  cells: [],
  actors: [],
  leads: 0,
  journal_start: null,
});

// Статусы: порядок воронки, незнакомые — в конце
assert.deepEqual(dynamicsStatuses(dyn.cells), [...LEAD_STATUSES]);
assert.deepEqual(dynamicsStatuses([{ status: 'Старый' }]).slice(-1), ['Старый']);

// --- Столбцы: дни, недели (с понедельника), месяцы --------------------------------------------------------------
assert.equal(bucketStart('2026-12-05', 'day'), '2026-12-05');
assert.equal(bucketStart('2026-12-05', 'week'), '2026-11-30', '5 декабря 2026 — суббота, неделя с понедельника 30.11');
assert.equal(bucketStart('2026-11-30', 'week'), '2026-11-30');
assert.equal(bucketStart('2026-12-06', 'week'), '2026-11-30', 'воскресенье — конец недели');
assert.equal(bucketStart('2026-12-31', 'month'), '2026-12-01');
assert.equal(bucketEnd('2026-11-30', 'week'), '2026-12-06');
assert.equal(bucketEnd('2026-02-01', 'month'), '2026-02-28');
assert.equal(bucketEnd('2028-02-01', 'month'), '2028-02-29', 'високосный год');
assert.equal(bucketCount('2026-12-01', '2026-12-31', 'day'), 31);
assert.equal(bucketCount('2026-12-01', '2026-12-31', 'week'), 5, 'недели 30.11, 07.12, 14.12, 21.12, 28.12');
assert.equal(bucketCount('2026-11-30', '2026-12-06', 'week'), 1);
assert.equal(bucketCount('2026-11-30', '2026-12-07', 'week'), 2);
assert.equal(bucketCount('2026-01-15', '2027-02-01', 'month'), 14);
assert.equal(defaultGranularity('2026-12-01', '2026-12-31'), 'day');
assert.equal(defaultGranularity('2026-01-01', '2026-12-31'), 'week');
assert.equal(defaultGranularity('2023-01-01', '2026-12-31'), 'month');
assert.equal(defaultGranularity('2026-11-06', '2026-12-05', { narrow: true }), 'week', 'телефон: 30 дней — по неделям');
assert.equal(defaultGranularity('2026-11-29', '2026-12-05', { narrow: true }), 'day', 'телефон: неделя — по дням');
assert.deepEqual(availableGranularities('2026-01-01', '2026-12-31'), ['day', 'week', 'month']);
assert.deepEqual(availableGranularities('2024-01-01', '2026-12-31'), ['week', 'month'], `не больше ${MAX_BUCKETS} столбцов`);
assert.equal(bucketLabel('2026-12-05', '2026-12-05', 'day'), 'сб, 05.12.2026');
assert.equal(bucketLabel('2026-12-01', '2026-12-31', 'month'), 'Декабрь 2026');
assert.equal(bucketLabel('2026-12-01', '2026-12-05', 'month'), '01.12 – 05.12.2026', 'неполный месяц — датами');
assert.equal(bucketLabel('2026-12-28', '2027-01-03', 'week'), '28.12.2026 – 03.01.2027');

// --- Ось времени без пропусков --------------------------------------------------------------------------------
{
  const days = buildTimeline(dyn.cells, { from: '2026-12-01', to: '2026-12-04', granularity: 'day' });
  assert.deepEqual(days.map((b) => b.key), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepEqual(days.map((b) => b.total), [5, 5, 1, 0], 'день без смен — ноль, а не пропуск');
  assert.deepEqual(days[0].counts, { Обработан: 3, Назначен: 2 });
  assert.equal(days[3].from, '2026-12-04');

  const weeks = buildTimeline(dyn.cells, { from: '2026-12-01', to: '2026-12-10', granularity: 'week' });
  assert.deepEqual(weeks.map((b) => [b.key, b.from, b.to, b.total]), [
    ['2026-11-30', '2026-12-01', '2026-12-06', 11],
    ['2026-12-07', '2026-12-07', '2026-12-10', 2],
  ], 'неделя обрезается границами периода');

  const months = buildTimeline(dyn.cells, { from: '2026-11-15', to: '2026-12-31', granularity: 'month' });
  assert.deepEqual(months.map((b) => [b.key, b.from, b.total]), [
    ['2026-11-01', '2026-11-15', 0],
    ['2026-12-01', '2026-12-01', 13],
  ]);
  assert.equal(months[1].label, 'Декабрь 2026');

  const own = buildTimeline(filterCells(dyn.cells, { actorId: A }), { from: '2026-12-01', to: '2026-12-03', granularity: 'day' });
  assert.deepEqual(own.map((b) => b.total), [5, 0, 1], 'только смены сотрудника');
  assert.equal(filterCells(dyn.cells, { actorId: null }).length, 1, 'null — «без сотрудника», undefined — все');
  assert.equal(filterCells(dyn.cells, { from: '2026-12-02', to: '2026-12-03' }).length, 3);
  // Фильтр графика по нескольким сотрудникам: пусто — все, null в списке — «Без сотрудника»
  assert.equal(filterCells(dyn.cells, { actorIds: [] }).length, dyn.cells.length, 'пустой выбор — все');
  assert.equal(filterCells(dyn.cells, { actorIds: null }).length, dyn.cells.length);
  assert.deepEqual(
    filterCells(dyn.cells, { actorIds: [A] }).map((c) => c.actor_id),
    filterCells(dyn.cells, { actorId: A }).map((c) => c.actor_id),
    'один сотрудник — как actorId'
  );
  const pair = filterCells(dyn.cells, { actorIds: [A, null] });
  assert.ok(pair.length > 0 && pair.every((c) => c.actor_id === A || c.actor_id === null), 'только выбранные');
  assert.equal(pair.length, filterCells(dyn.cells, { actorId: A }).length + filterCells(dyn.cells, { actorId: null }).length);

  assert.deepEqual(buildTimeline(dyn.cells, { from: '2026-12-05', to: '2026-12-01', granularity: 'day' }), []);
  assert.deepEqual(buildTimeline(dyn.cells, { from: '2020-01-01', to: '2026-12-31', granularity: 'day' }), [], 'слишком много столбцов');

  assert.deepEqual(timelineRange(dyn.cells, { fromDate: null, toDate: null, today: '2026-12-10' }), { from: '2026-12-01', to: '2026-12-10' }, 'все время — с первой смены по сегодня');
  assert.deepEqual(timelineRange([], { fromDate: null, toDate: null, today: '2026-12-10', journalStart: '2026-11-20T08:00:00Z' }), { from: '2026-11-20', to: '2026-12-10' });
  assert.deepEqual(timelineRange([], { fromDate: '2026-12-01', toDate: '2026-12-31', today: '2026-12-10' }), { from: '2026-12-01', to: '2026-12-31' });
}

// --- Сводка «сотрудник × статус» ---------------------------------------------------------------------------------
{
  const employees = [
    { user_id: A, name: 'Айбек', color: '#111', is_active: true },
    { user_id: B, name: 'Бакыт', color: null, is_active: true },
    { user_id: C, name: 'Чына', color: null, is_active: true },
    { user_id: '44444444-4444-4444-4444-444444444444', name: 'Дана', is_active: false },
  ];
  const table = buildEmployeeStatusTable(dyn.cells, employees, dyn.actors);
  assert.deepEqual(table.rows.map((r) => r.name), ['Айбек', REMOVED_ACTOR_LABEL, 'Бакыт', 'Чына', NO_ACTOR_LABEL],
    'действующие с нулями, удаленный с данными, «Без сотрудника» последней; отключенный без смен скрыт');
  assert.deepEqual(table.rows[0].counts, { Обработан: 3, Назначен: 2, Подписан: 1 });
  assert.equal(table.rows[0].total, 6);
  assert.equal(table.rows[0].leads, 5);
  assert.equal(table.rows[0].created, 1);
  assert.equal(table.rows[3].total, 0);
  assert.equal(table.total, 13);
  assert.equal(table.totals.Обработан, 3);
  assert.equal(table.rows.at(-1).created, 4);

  const part = buildEmployeeStatusTable(filterCells(dyn.cells, { from: '2026-12-02', to: '2026-12-02' }), employees, null);
  assert.equal(part.total, 5);
  assert.equal(part.rows[0].name, 'Бакыт', 'за выбранный день — свой порядок');
  assert.equal(part.rows[0].leads, null, 'по части периода число лидов не считается');
}

// --- Шкала --------------------------------------------------------------------------------------------------------
assert.deepEqual(niceTicks(0), [0, 1]);
assert.deepEqual(niceTicks(1), [0, 1]);
assert.deepEqual(niceTicks(3), [0, 1, 2, 3]);
assert.deepEqual(niceTicks(7), [0, 2, 4, 6, 8]);
assert.deepEqual(niceTicks(12), [0, 5, 10, 15]);
assert.deepEqual(niceTicks(100), [0, 50, 100]);
assert.deepEqual(niceTicks(137), [0, 50, 100, 150]);
for (const max of [1, 2, 5, 9, 23, 48, 99, 101, 999, 12345]) {
  const ticks = niceTicks(max);
  assert.ok(ticks.at(-1) >= max, `верх шкалы не ниже ${max}`);
  assert.ok(ticks.length <= 6, `делений не больше 6 (${max})`);
  assert.ok(ticks.every(Number.isInteger), 'деления — целые');
}

// --- Разбор ответа crm_lead_status_leads -----------------------------------------------------------------------------
{
  const leads = parseStatusLeads({
    total: '3',
    items: [
      {
        lead_id: 'l1',
        client_name: '  ',
        phone: '700111222',
        country_code: '996',
        status: 'Встреча',
        assigned_to: A,
        last_at: '2026-12-02T10:00:00+00:00',
        changes: [
          { at: '2026-12-01T10:00:00+00:00', from: null, to: 'Открыт', created: true },
          { at: '2026-12-02T10:00:00+00:00', from: 'Открыт', to: 'Встреча', created: false },
          'мусор',
        ],
      },
      { lead_id: 'l2' },
    ],
  });
  assert.equal(leads.total, 3);
  assert.equal(leads.items.length, 1, 'строка без last_at отброшена');
  assert.equal(leads.items[0].client_name, 'Без имени');
  assert.deepEqual(leads.items[0].changes.map((c) => [c.from, c.to, c.created]), [[null, 'Открыт', true], ['Открыт', 'Встреча', false]]);
  assert.equal(parseStatusLeads({ total: 0 }), null);
}

// --- Миграция 071 --------------------------------------------------------------------------------------------------
{
  const sql = read('supabase/migrations/071_lead_status_dynamics.sql');
  const FUNCTIONS = {
    crm_lead_status_dynamics: 'timestamptz, timestamptz, uuid',
    crm_lead_status_leads: 'uuid, timestamptz, timestamptz, text, uuid, integer, integer',
  };
  for (const [fn, args] of Object.entries(FUNCTIONS)) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`), `${fn}: нет функции`);
    assert.ok(sql.includes(`REVOKE ALL ON FUNCTION public.${fn}(${args}) FROM PUBLIC, anon, authenticated;`), `${fn}: закрыта от сотрудников`);
    assert.ok(sql.includes(`GRANT EXECUTE ON FUNCTION public.${fn}(${args}) TO service_role;`), `${fn}: только сервер`);
  }
  assert.doesNotMatch(sql, /SECURITY DEFINER/i);
  assert.equal((sql.match(/SET search_path = public/g) || []).length, 2);
  assert.ok(sql.includes("AT TIME ZONE 'Asia/Bishkek'"), 'день — по Бишкеку');
  assert.ok(sql.includes("changes ? 'status'"), 'только записи со сменой статуса');
  assert.match(sql, /LEAST\(GREATEST\(COALESCE\(p_limit, 50\), 1\), 200\)/, 'страница не больше 200');
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/, 'без DROP / DELETE / TRUNCATE (MCP ждет подтверждения)');
  assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));
  assert.ok(read('DB.md').includes('071_lead_status_dynamics.sql'), 'DB.md описывает миграцию 071');
  const types = read('types/database.types.ts');
  for (const fn of Object.keys(FUNCTIONS)) assert.ok(types.includes(`${fn}: {`), `${fn} в database.types.ts`);
}

// --- Маршруты и права ----------------------------------------------------------------------------------------------
{
  const route = read('app/api/v1/analytics/status-dynamics/route.ts');
  assert.ok(route.includes("requirePermission('analytics.menu')"));
  assert.match(route, /canViewAll\('analytics'\)[\s\S]{0,400}actorId: all \? null : me/, 'без analytics.view_all — только свои смены');
  assert.ok(route.includes('parsePeriodParams') && route.includes('periodTimestampBounds'), 'период — общими помощниками');

  const leads = read('app/api/v1/analytics/status-dynamics/leads/route.ts');
  assert.ok(leads.includes("requirePermission('analytics.menu')"));
  assert.ok(leads.includes("ctx.can('leads.menu')"), 'список лидов — при доступе к лидам');
  assert.match(leads, /employee !== me && !ctx\.canViewAll\('analytics'\)/, 'чужой сотрудник — только с analytics.view_all');
  assert.ok(leads.includes('PG_UUID_REGEX'), 'идентификатор — PG_UUID_REGEX');
  assert.match(leads, /restricted = !ctx\.canViewAll\('leads'\)[\s\S]{0,400}leadScope: restricted \? me : null/, 'без leads.view_all — только свои лиды');

  const counters = read('lib/services/counters.ts');
  assert.ok(counters.includes("rpc('crm_lead_status_dynamics'") && counters.includes("rpc('crm_lead_status_leads'"), 'вызовы — через counters.ts');
}

// --- Период на главной ------------------------------------------------------------------------------------------------
{
  assert.ok(isDynamicsPeriodId(DEFAULT_DYNAMICS_PERIOD), 'период по умолчанию — из списка');
  assert.deepEqual(DYNAMICS_PERIODS.map((p) => p.id), ['7d', '30d', 'month', 'prev_month', 'quarter']);
  assert.equal(isDynamicsPeriodId('year'), false);
  assert.equal(isDynamicsPeriodId(null), false);
  assert.deepEqual(dynamicsPeriodDates('7d', '2026-12-05'), { fromDate: '2026-11-29', toDate: '2026-12-05' }, '7 дней — включая сегодня');
  assert.deepEqual(dynamicsPeriodDates('30d', '2026-12-05'), { fromDate: '2026-11-06', toDate: '2026-12-05' });
  assert.deepEqual(dynamicsPeriodDates('30d', '2026-03-01'), { fromDate: '2026-01-31', toDate: '2026-03-01' }, 'через границу месяца');
  assert.deepEqual(dynamicsPeriodDates('month', '2026-12-05'), { fromDate: '2026-12-01', toDate: '2026-12-05' });
  assert.deepEqual(dynamicsPeriodDates('prev_month', '2026-01-10'), { fromDate: '2025-12-01', toDate: '2025-12-31' });
  assert.deepEqual(dynamicsPeriodDates('quarter', '2026-12-05'), { fromDate: '2026-10-01', toDate: '2026-12-05' });
  assert.deepEqual(dynamicsPeriodDates('7d', 'вчера'), { fromDate: null, toDate: null });
}

// --- Интерфейс --------------------------------------------------------------------------------------------------------
{
  const page = read('app/analytics/page.tsx');
  assert.ok(page.includes('StatusDynamicsSection'), 'раздел на странице аналитики');
  assert.ok(existsSync(new URL('../components/analytics/StatusDynamicsChart.tsx', import.meta.url)));
  const section = read('components/analytics/StatusDynamicsSection.tsx');
  assert.ok(section.includes('data-tour="analytics-dynamics"'), 'метка тура');
  assert.ok(section.includes('data-tour="dashboard-dynamics"'), 'метка тура на главной');
  assert.ok(section.includes('actorIds'), 'фильтр графика по сотрудникам');
  assert.ok(section.includes('DYNAMICS_PERIODS'), 'свой период на главной');
  const dashboard = read('app/page.tsx');
  const matrixAt = dashboard.indexOf('<LeadStatusMatrix />');
  const dynamicsAt = dashboard.indexOf('<StatusDynamicsSection variant="dashboard"');
  assert.ok(matrixAt > 0 && dynamicsAt > matrixAt, 'на главной — сразу под матрицей лидов');
  assert.match(dashboard, /user\.can\('analytics\.menu'\) && <StatusDynamicsSection/, 'на главной — по праву аналитики');
  const detail = read('components/analytics/EmployeeStatusDetail.tsx');
  assert.ok(detail.includes('getStatusDynamicsLeads'), 'лиды сотрудника — страницами с сервера');
  assert.ok(detail.includes("can('leads.menu')"), 'список лидов — при доступе к лидам');
  const chart = read('components/analytics/StatusDynamicsChart.tsx');
  assert.doesNotMatch(chart, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'без emoji');
  assert.ok(chart.includes('role="tooltip"'), 'подсказка у точки');
  assert.ok(chart.includes('<path') && chart.includes('fill="none"'), 'линейный график, а не столбцы');
  assert.ok(chart.includes('strokeWidth={2}'), 'линии 2px');
  for (const color of ['#257de0', '#338ced', '#f47230', '#e76624', '#00b894', '#00a888', '#f2a600', '#d28e05']) {
    assert.ok(chart.includes(color), `цвет линии ${color} (светлая и темная тема)`);
  }
}

console.log('verify-status-dynamics: OK');
