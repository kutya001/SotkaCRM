// Проверка счетчиков из базы (миграция 063, «Верные цифры»): разбор ответов SQL-функций, сводка
// «сотрудник × статус» по готовым ячейкам, совпадение правил вида операции по ЗП в SQL и в коде,
// права на функции и то, что страницы и маршруты считают через счетчики, а не выборкой с потолком 1000 строк.
// Запуск: node --experimental-strip-types scripts/verify-aggregates.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  connectionCountsFromAggregate,
  matrixCellsFromAggregate,
  monthsFromAggregate,
  planFactsFromAggregate,
  salaryTotalsFromAggregate,
  sellerCountsFromAggregate,
} from '../lib/stats/aggregates.ts';
import {
  EMPTY_LEAD_STATUS_COUNTS,
  cancelReasonsFromAggregate,
  countCancelReasons,
  createdPeriodsFromAggregate,
  leadCountsFromAggregate,
  leadsInStatuses,
} from '../lib/leads/stats.ts';
import { buildLeadStatusMatrix, UNASSIGNED_LABEL } from '../lib/leads/matrix.ts';
import { OPERATION_TYPES_BY_KIND } from '../lib/payroll/classify.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- Лиды: ответ crm_lead_counts ---------------------------------------------------------------
{
  const raw = {
    total: 1506,
    by_status: { Открыт: 1000, Перезвонить: 6, Отмена: 500, 'Неизвестный статус': 3 },
    callback_due: 1,
    meetings_today: '2',
    postponed_due: null,
    trial_due: -1,
    created_today: 5,
    created_week: 40,
    created_month: 1200,
    cancel_reasons: { too_expensive: 2, unknown: 1, legacy_code: 4, other: 0 },
  };
  const counts = leadCountsFromAggregate(raw);
  assert.equal(counts.total, 1506, 'больше 1000 лидов — без потолка');
  assert.equal(counts.open, 1000);
  assert.equal(counts.callback, 6);
  assert.equal(counts.cancelled, 500);
  assert.equal(counts.callbackDue, 1);
  assert.equal(counts.meetingsToday, 2, 'число строкой');
  assert.equal(counts.postponedDue, 0, 'null — ноль');
  assert.equal(counts.trialDue, 0, 'отрицательное — ноль');
  assert.equal(counts.signed, 0);

  // Мусор вместо ответа — пустые счетчики, без исключения
  for (const bad of [null, undefined, 'x', 42, [1, 2]]) assert.deepEqual(leadCountsFromAggregate(bad), EMPTY_LEAD_STATUS_COUNTS);

  assert.equal(leadsInStatuses(raw, ['Открыт', 'Перезвонить', 'Встреча']), 1006);
  assert.equal(leadsInStatuses(null, ['Открыт']), 0);
  assert.deepEqual(createdPeriodsFromAggregate(raw), { today: 5, week: 40, month: 1200 });
  assert.deepEqual(createdPeriodsFromAggregate(null), { today: 0, week: 0, month: 0 });

  // Причины отмены: известные — в порядке списка, неизвестные коды и «без кода» — одной строкой в конце
  const reasons = cancelReasonsFromAggregate(raw);
  assert.deepEqual(reasons, [
    { code: 'too_expensive', label: 'Дорого', count: 2 },
    { code: 'unknown', label: 'Не указана', count: 5 },
  ]);
  // Тот же результат, что и подсчет по строкам
  const rows = [
    ...Array.from({ length: 2 }, () => ({ status: 'Отмена', cancel_reason_code: 'too_expensive' })),
    { status: 'Отмена', cancel_reason_code: null },
    ...Array.from({ length: 4 }, () => ({ status: 'Отмена', cancel_reason_code: 'legacy_code' })),
    { status: 'Открыт', cancel_reason_code: 'too_expensive' },
  ];
  assert.deepEqual(countCancelReasons(rows), reasons, 'SQL и подсчет по строкам дают одинаковые причины');
  assert.deepEqual(cancelReasonsFromAggregate(null), []);
}

// --- Продавцы, подключения, операции по ЗП, месяцы, планы ------------------------------------------
{
  assert.deepEqual(
    sellerCountsFromAggregate({ total: 1200, active: '1100', pending_moderation: 3, assigned: 50, total_balance: '12345.678' }),
    { total: 1200, active: 1100, pendingModeration: 3, assigned: 50, totalBalance: 12345.68 }
  );
  assert.equal(sellerCountsFromAggregate({ total_balance: -150.5 }).totalBalance, -150.5, 'отрицательный баланс сохраняется');
  assert.deepEqual(sellerCountsFromAggregate(null), { total: 0, active: 0, pendingModeration: 0, assigned: 0, totalBalance: 0 });

  assert.deepEqual(connectionCountsFromAggregate({ confirmed: 7, pending: '2', active_clients: 5 }), {
    confirmed: 7,
    pending: 2,
    activeClients: 5,
  });
  assert.deepEqual(connectionCountsFromAggregate([]), { confirmed: 0, pending: 0, activeClients: 0 });

  assert.deepEqual(
    salaryTotalsFromAggregate({
      accrued: '1500.505',
      deducted: 100,
      paid: '700',
      advances: 200,
      accrued_connection: 1000,
      accrued_maintenance: 500.5,
      count: 1234,
    }),
    {
      accrued: 1500.51,
      deducted: 100,
      paid: 700,
      advances: 200,
      accruedConnection: 1000,
      accruedMaintenance: 500.5,
      count: 1234,
    }
  );

  // Месяцы: от новых к старым, без повторов и мусора, текущий — всегда
  assert.deepEqual(monthsFromAggregate(['2026-10', '2026-12', 'bad', '2026-10', 5, '2026-13'], '2026-11'), [
    '2026-12',
    '2026-11',
    '2026-10',
  ]);
  assert.deepEqual(monthsFromAggregate(null, '2026-11'), ['2026-11']);

  const facts = planFactsFromAggregate({ p1: 3, p2: '0', p3: 'x' });
  assert.equal(facts.get('p1'), 3);
  assert.equal(facts.get('p2'), 0);
  assert.equal(facts.get('p3'), 0);
  assert.equal(planFactsFromAggregate(null).size, 0);
}

// --- Сводка «сотрудник × статус» по ячейкам crm_lead_matrix ------------------------------------------
{
  const cells = matrixCellsFromAggregate([
    { assigned_to: 'u1', status: 'Открыт', count: 1500 },
    { assigned_to: 'u1', status: 'Подписан', count: '3' },
    { assigned_to: null, status: 'Отмена', count: 2 },
    { assigned_to: 'u2', status: 'Встреча', count: 0 },
    { assigned_to: 'u2', status: 5, count: 1 },
    'мусор',
  ]);
  assert.deepEqual(cells, [
    { assigned_to: 'u1', status: 'Открыт', count: 1500 },
    { assigned_to: 'u1', status: 'Подписан', count: 3 },
    { assigned_to: null, status: 'Отмена', count: 2 },
  ]);
  assert.deepEqual(matrixCellsFromAggregate({}), []);

  const employees = [
    { user_id: 'u1', full_name: 'Айбек', is_active: true },
    { user_id: 'u2', full_name: 'Бермет', is_active: true },
  ];
  const m = buildLeadStatusMatrix(cells, employees);
  const u1 = m.rows.find((r) => r.user_id === 'u1');
  assert.equal(u1.counts['Открыт'], 1500);
  assert.equal(u1.total, 1503);
  assert.equal(u1.in_work, 1500, '«Подписан» не в работе');
  assert.equal(m.rows.at(-1).full_name, UNASSIGNED_LABEL);
  assert.equal(m.total, 1505);
  assert.equal(m.in_work, 1500);

  // Ячейки дают ту же сводку, что и лиды по одному
  const small = [
    { assigned_to: 'u1', status: 'Открыт', count: 2 },
    { assigned_to: 'u2', status: 'Отмена', count: 1 },
  ];
  const expanded = small.flatMap((c) => Array.from({ length: c.count }, () => ({ assigned_to: c.assigned_to, status: c.status })));
  assert.deepEqual(buildLeadStatusMatrix(small, employees), buildLeadStatusMatrix(expanded, employees));
}

// --- Миграция 063: функции, права, правила -----------------------------------------------------------
const FUNCTIONS = {
  crm_lead_counts: 'uuid, text, timestamptz, timestamptz',
  crm_lead_matrix: '',
  crm_seller_counts: 'uuid, text',
  crm_connection_counts: 'uuid',
  crm_salary_month_totals: 'text, uuid',
  crm_salary_months: 'uuid',
  crm_plan_facts: 'jsonb',
};
{
  const sql = read('supabase/migrations/063_aggregate_counters.sql');
  for (const [fn, args] of Object.entries(FUNCTIONS)) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`), `${fn}: нет функции`);
    assert.ok(sql.includes(`'public.${fn}(${args})'`), `${fn}: нет в списке прав`);
  }
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated"), 'функции закрыты от сотрудников');
  assert.ok(sql.includes('GRANT EXECUTE ON FUNCTION %s TO service_role'), 'функции выданы только серверу');
  assert.doesNotMatch(sql, /SECURITY DEFINER/i, 'функции с правами вызывающего');
  assert.equal((sql.match(/SET search_path = public/g) || []).length, Object.keys(FUNCTIONS).length, 'search_path у каждой функции');
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/, 'без DROP / DELETE / TRUNCATE (MCP ждет подтверждения)');
  assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));

  // Сутки, неделя и месяц — по Бишкеку
  assert.ok(sql.includes("now() AT TIME ZONE 'Asia/Bishkek'"));

  // Вид операции по ЗП в SQL совпадает с lib/payroll/classify.ts
  const byKind = {};
  for (const match of sql.matchAll(/WHEN ep\.operation_type IN \(([^)]*)\) THEN '(\w+)'/g)) {
    byKind[match[2]] = match[1].split(',').map((s) => s.trim().replace(/'/g, ''));
  }
  for (const [kind, types] of Object.entries(OPERATION_TYPES_BY_KIND)) {
    assert.deepEqual([...(byKind[kind] || [])].sort(), [...types].sort(), `вид «${kind}»: типы операций в SQL и в коде расходятся`);
  }

  // Подключения сотрудника и личный план учитывают участников; факт плана — по дате подтверждения
  const body = (fn) => {
    const start = sql.indexOf(`FUNCTION public.${fn}(`);
    return sql.slice(start, sql.indexOf('$$;', start));
  };
  assert.ok(body('crm_connection_counts').includes('connection_participants'), 'подключения: с участниками');
  const plan = body('crm_plan_facts');
  assert.ok(plan.includes('connection_participants'), 'личный план: каждому участнику');
  assert.ok(plan.includes('COALESCE(c.confirmed_at, c.assigned_at)'), 'план: по дате подтверждения');
  assert.ok(plan.includes("AT TIME ZONE 'Asia/Bishkek'"), 'план: границы периода по Бишкеку');
}

// --- Код: счетчики вместо выборок, ошибки вместо нулей ------------------------------------------------
{
  const counters = read('lib/services/counters.ts');
  for (const fn of Object.keys(FUNCTIONS)) assert.ok(counters.includes(`rpc('${fn}'`), `counters.ts: нет вызова ${fn}`);

  const types = read('types/database.types.ts');
  for (const fn of Object.keys(FUNCTIONS)) assert.ok(types.includes(`${fn}:`), `database.types.ts: нет ${fn}`);

  const callers = {
    'app/leads/actions.ts': ['fetchLeadCounts('],
    'app/sellers/actions.ts': ['fetchSellerCounts('],
    'app/payouts/actions.ts': ['fetchSalaryMonths('],
    'lib/services/profile.ts': ['fetchLeadCounts(', 'fetchConnectionCounts(', 'fetchSalaryMonthTotals(', 'fetchSellerCounts('],
    'lib/services/analytics.ts': ['fetchLeadCounts(', 'fetchSellerCounts('],
    'app/api/v1/dashboard/kpi/route.ts': ['fetchLeadCounts(', 'fetchSellerCounts(', 'fetchConnectionCounts(', 'fetchSalaryMonthTotals('],
    'app/api/v1/dashboard/funnel/route.ts': ['fetchLeadCounts('],
    'app/api/v1/analytics/funnel/route.ts': ['fetchLeadCounts('],
    'app/api/v1/dashboard/lead-matrix/route.ts': ['fetchLeadMatrixCells('],
    'app/api/v1/analytics/employees/route.ts': ['fetchLeadCounts(', 'fetchPlanFacts('],
    'lib/plans/progress.ts': ['fetchPlanFacts('],
  };
  for (const [file, calls] of Object.entries(callers)) {
    const src = read(file);
    for (const call of calls) assert.ok(src.includes(call), `${file}: нет ${call.slice(0, -1)}`);
  }
  assert.doesNotMatch(read('lib/plans/progress.ts'), /assigned_at/, 'план не считается по дате назначения');

  // Выгрузка аналитики читает лиды страницами
  assert.match(read('app/api/v1/analytics/export/route.ts'), /\.range\(/);

  // Старые RPC со счетом по ролям больше не вызываются
  const walk = (dir) =>
    readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true })
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .map((f) => join(dir, f));
  for (const file of ['app', 'lib', 'components'].flatMap(walk)) {
    const src = read(file);
    for (const rpc of ['get_leads_funnel_stats', 'get_sellers_kpi_stats', 'get_analytics_summary']) {
      assert.ok(!src.includes(`rpc('${rpc}'`), `${file}: вызов устаревшей ${rpc}`);
    }
  }

  // Сбой счетчика — null и «—» на странице, а не нули
  assert.match(read('app/leads/actions.ts'), /getLeadsStats\(\): Promise<LeadStatusCounts \| null>/);
  assert.match(read('app/sellers/actions.ts'), /getSellersStats\(\): Promise<SellersStats \| null>/);
  const payoutsActions = read('app/payouts/actions.ts');
  assert.match(payoutsActions, /Promise<PayoutsStats \| null>/);
  assert.ok(!payoutsActions.includes('EMPTY_PAYOUTS_STATS'), 'операции по ЗП: без нулевых итогов при ошибке');
  assert.ok(read('app/payouts/page.tsx').includes('Итоги не загрузились'));
  assert.ok(!read('app/leads/page.tsx').includes('EMPTY_LEAD_STATUS_COUNTS'), 'лиды: вкладки без нулей при ошибке');
}

console.log('verify-aggregates: OK');
