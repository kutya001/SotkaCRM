// Проверка пакета «Главная и аналитика»: «Мои дела на сегодня» и значки меню из одного маршрута по правам роли,
// ссылки на вкладки модулей, период аналитики (по умолчанию месяц, границы по Бишкеку), выгрузка и разрез
// по консультантам за период, единые термины (UxUi.md, раздел «Словарь терминов»).
// Запуск: node --experimental-strip-types scripts/verify-dashboard-today.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readApiClientSource } from './lib/api-client-source.mjs';
import { TODAY_LINKS, badgeLabel, hasTodayWork, navBadgeCounts, todayItems } from '../lib/dashboard/today.ts';
import {
  DEFAULT_ANALYTICS_PRESET,
  addDaysISO,
  isISODate,
  parsePeriodParams,
  periodLabel,
  periodQuery,
  periodTimestampBounds,
  presetDates,
  validatePeriod,
} from '../lib/analytics/period.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- «Мои дела на сегодня» ----------------------------------------------------------------------------------
{
  assert.deepEqual(todayItems(null), []);
  assert.deepEqual(todayItems({}), [], 'нет ключа — нет права, пункта нет');

  const full = todayItems({
    leads_new: 2,
    payroll_to_pay: { employees: 3, amount: 15000, month: '2026-12' },
    tasks_due: 1,
    connections_pending: 4,
    leads_due: 5,
  });
  assert.deepEqual(
    full.map((i) => i.key),
    ['leads_due', 'connections_pending', 'tasks_due', 'leads_new', 'payroll_to_pay'],
    'порядок по важности'
  );
  for (const item of full) assert.equal(item.href, TODAY_LINKS[item.key], `ссылка ${item.key}`);
  const payroll = full.find((i) => i.key === 'payroll_to_pay');
  assert.equal(payroll.count, 3);
  assert.equal(payroll.amount, 15000);

  // null — сбой счетчика: пункт есть, число неизвестно (на странице «—»), а не ноль
  const failed = todayItems({ leads_due: null, tasks_due: 0 });
  assert.equal(failed.length, 2);
  assert.equal(failed[0].count, null);
  assert.equal(failed[1].count, 0);
  assert.equal(hasTodayWork(failed), false);
  assert.equal(hasTodayWork(todayItems({ tasks_due: 1 })), true);

  assert.equal(TODAY_LINKS.leads_due, '/leads?status=today');
  assert.equal(TODAY_LINKS.connections_pending, '/connections?tab=pending');
  assert.equal(TODAY_LINKS.tasks_due, '/tasks?tab=mine');
  assert.equal(TODAY_LINKS.payroll_to_pay, '/payouts?register=1');
  assert.equal(decodeURIComponent(TODAY_LINKS.leads_new), '/leads?status=Открыт');
}

// --- Значки меню ----------------------------------------------------------------------------------------------
{
  assert.deepEqual(navBadgeCounts(null), {});
  assert.deepEqual(
    navBadgeCounts({ leads_due: 3, leads_new: 2, connections_pending: 0, tasks_due: null, payroll_to_pay: { employees: 1, amount: 1, month: '2026-12' } }),
    { '/leads': 5 },
    'ноль и неизвестное не показываются, выплаты в меню не считаются'
  );
  assert.deepEqual(navBadgeCounts({ connections_pending: 7, tasks_due: 1 }), { '/connections': 7, '/tasks': 1 });
  assert.equal(badgeLabel(5), '5');
  assert.equal(badgeLabel(100), '99+');
}

// --- Маршрут /api/v1/dashboard/today: права на каждый пункт, сбой — null ------------------------------------
{
  const src = read('app/api/v1/dashboard/today/route.ts');
  assert.match(src, /requireAuth\(\)/);
  for (const key of ['leads.menu', 'leads.assign', 'connections.menu', 'connections.confirm', 'tasks.menu', 'payouts.menu', 'payouts.create']) {
    assert.ok(src.includes(`'${key}'`), `пункт защищен правом ${key}`);
  }
  assert.match(src, /canViewAll\('payouts'\)/, 'к выплате — только тем, кто видит все выплаты');
  assert.match(src, /fetchLeadCounts\(/);
  assert.match(src, /dueTodayCount\(/);
  assert.match(src, /fetchConnectionCounts\(/);
  assert.match(src, /fetchPayrollRegister\(/);
  assert.match(src, /todayISODate\(\)/, 'срок задач — сегодня по Бишкеку');
  assert.match(src, /currentMonthISO\(\)/);
  assert.match(src, /settle\(/, 'сбой одного пункта не роняет остальные');
}

// --- Главная, меню, вкладки по ссылке ----------------------------------------------------------------------
{
  const home = read('app/page.tsx');
  assert.match(home, /<TodayTasks \/>/, 'блок «Мои дела на сегодня» на главной');
  assert.doesNotMatch(home, />\s*Модули\s*</, 'сетка «Модули» убрана: она повторяла меню');
  assert.match(read('components/dashboard/TodayTasks.tsx'), /data-tour="dashboard-today"/);

  const shell = read('components/layout/AppShell.tsx');
  assert.match(shell, /<TodayCountersProvider>/);
  for (const f of ['components/layout/DesktopSidebar.tsx', 'components/layout/MobileBottomBar.tsx', 'components/layout/MobileMenuDrawer.tsx']) {
    assert.match(read(f), /<NavBadge/, `${f}: значок в меню`);
  }
  assert.match(readApiClientSource(), /DATA_CHANGED_EVENT/, 'мутации сообщают меню об изменениях');
  assert.match(read('components/dashboard/TodayCountersProvider.tsx'), /DATA_CHANGED_EVENT/);

  assert.match(read('app/connections/page.tsx'), /get\('tab'\)/, 'подключения открывают вкладку из ссылки');
  assert.match(read('app/tasks/page.tsx'), /get\('tab'\)/, 'задачи открывают вкладку из ссылки');
  assert.match(read('app/payouts/page.tsx'), /get\('register'\)/, 'выплаты открывают ведомость из ссылки');
}

// --- Период аналитики --------------------------------------------------------------------------------------
{
  assert.equal(DEFAULT_ANALYTICS_PRESET, 'month');
  assert.deepEqual(presetDates('month', '2026-12-04'), { fromDate: '2026-12-01', toDate: '2026-12-04' });
  assert.deepEqual(presetDates('prev_month', '2026-03-31'), { fromDate: '2026-02-01', toDate: '2026-02-28' });
  assert.deepEqual(presetDates('prev_month', '2026-01-15'), { fromDate: '2025-12-01', toDate: '2025-12-31' });
  assert.deepEqual(presetDates('quarter', '2026-02-10'), { fromDate: '2025-12-01', toDate: '2026-02-10' });
  assert.deepEqual(presetDates('year', '2026-12-04'), { fromDate: '2026-01-01', toDate: '2026-12-04' });
  assert.deepEqual(presetDates('all', '2026-12-04'), { fromDate: null, toDate: null });

  assert.equal(isISODate('2026-02-29'), false, 'нет 29 февраля в 2026');
  assert.equal(isISODate('2028-02-29'), true);
  assert.equal(addDaysISO('2026-12-31', 1), '2027-01-01');

  assert.equal(validatePeriod({ fromDate: '2026-12-05', toDate: '2026-12-01' }), 'Дата начала позже даты окончания');
  assert.equal(validatePeriod({ fromDate: '2026-13-01', toDate: null }), 'Неверная дата начала периода');
  assert.equal(validatePeriod({ fromDate: null, toDate: null }), null);

  assert.deepEqual(periodTimestampBounds({ fromDate: '2026-12-01', toDate: '2026-12-04' }), {
    from: '2026-12-01T00:00:00+06:00',
    to: '2026-12-04T23:59:59.999+06:00',
  });
  assert.equal(periodLabel({ fromDate: '2026-12-01', toDate: '2026-12-04' }), '01.12.2026 – 04.12.2026');
  assert.equal(periodLabel({ fromDate: null, toDate: null }), 'за все время');
  assert.deepEqual(periodQuery({ fromDate: null, toDate: '2026-12-04' }), { endDate: '2026-12-04' });

  const parsed = parsePeriodParams(new URLSearchParams('startDate=2026-12-05&endDate=2026-12-01'));
  assert.ok(parsed.error, 'маршрут отклоняет перевернутый период');
}

// --- Аналитика: период, выгрузка, разрез по консультантам ----------------------------------------------------
{
  const page = read('app/analytics/page.tsx');
  assert.match(page, /data-tour="analytics-period"/);
  assert.match(page, /data-tour="analytics-export"/);
  assert.match(page, /data-tour="analytics-employees"/);
  assert.match(page, /can\('analytics\.export'\)/);
  assert.match(page, /can\('analytics\.employees'\)/);
  assert.match(page, /api\.analytics\.getSummary\(query\.startDate, query\.endDate\)/);
  assert.match(page, /api\.analytics\.getEmployees\(query\.startDate, query\.endDate\)/);
  assert.match(page, /api\.analytics\.exportData\(query\.startDate, query\.endDate\)/);
  assert.match(page, /title="Удержано"[\s\S]{0,80}icon=\{MinusCircle\}/, 'плитка «Удержано» со своим значком');
  assert.doesNotMatch(page, /Отмен за период нет/);
  assert.doesNotMatch(page, /TrendingUp/, 'у удержаний нет значка роста');

  const employees = read('app/api/v1/analytics/employees/route.ts');
  assert.match(employees, /parsePeriodParams\(/);
  assert.match(employees, /fetchPlanFacts\(/, 'подключения — по дате подтверждения');
  assert.match(employees, /scope: 'assigned'/);

  const exportSrc = read('app/api/v1/analytics/export/route.ts');
  assert.match(exportSrc, /requirePermission\('analytics\.export'\)/);
  assert.match(exportSrc, /canViewAll\('leads'\)/, 'без leads.view_all — только свои лиды');
  assert.match(exportSrc, /\[=\+\\-@\]/, 'текст сотрудников не исполняется в Excel как формула');
  assert.match(exportSrc, /\\uFEFF|﻿/, 'BOM для кириллицы');

  assert.match(read('lib/services/analytics.ts'), /validatePeriod\(|parsePeriod|periodTimestampBounds\(/);
}

// --- Словарь терминов ---------------------------------------------------------------------------------------
{
  const ux = read('UxUi.md');
  assert.match(ux, /## \d+\. Словарь терминов/);
  const files = [
    'app/leads/page.tsx',
    'app/sellers/page.tsx',
    'app/tasks/page.tsx',
    'app/connections/page.tsx',
    'app/payouts/page.tsx',
    'components/leads/LeadSellerMappingModal.tsx',
    'components/sellers/LinkSellerLeadModal.tsx',
    'components/sellers/SellerTransactionsTab.tsx',
    'components/connections/AccrueBonusesModal.tsx',
  ];
  // Комментарии не проверяются: в них остаются технические имена
  const visible = (src) =>
    src
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\/\*|\*|\{\/\*)/.test(l))
      .join('\n');
  for (const f of files) {
    const src = visible(read(f));
    assert.doesNotMatch(src, /Sotka HQ|Удален в HQ|'[^']*HQ'/, `${f}: «Sotka», а не «HQ»`);
    assert.doesNotMatch(src, /Связать/, `${f}: «Привязать», а не «Связать»`);
    assert.doesNotMatch(src, /Сделка/, `${f}: без «Сделки»`);
    assert.doesNotMatch(src, /Не назначен</, `${f}: «Без ответственного» / «Без участников»`);
    assert.doesNotMatch(src, /'— Не назначен —'|>— Не назначен —</, `${f}: «— Без ответственного —»`);
    assert.doesNotMatch(src, /\|\| 'Базовый'/, `${f}: неизвестный тариф — «—»`);
  }
  assert.doesNotMatch(read('lib/auth/permissions-catalog.ts'), /Sotka HQ/);
}

console.log('verify-dashboard-today: OK');
