'use client';

import * as React from 'react';
import { ChartLine, Check, ChevronRight, RotateCcw, X } from 'lucide-react';
import { api, type StatusDynamicsDto } from '@/lib/api/client';
import { Skeleton, type LoadStatus } from '@/components/ui/Skeleton';
import { EmployeeBadge, EmployeeColorDot } from '@/components/ui/EmployeeBadge';
import { StatusDynamicsChart, MAX_SERIES, SERIES_SLOTS, type ChartSeries } from '@/components/analytics/StatusDynamicsChart';
import { DynamicsTable } from '@/components/analytics/DynamicsTable';
import { EmployeeStatusDetail, ViewToggle, type DetailEmployee } from '@/components/analytics/EmployeeStatusDetail';
import {
  DEFAULT_DYNAMICS_PERIOD,
  DYNAMICS_PERIODS,
  GRANULARITIES,
  availableGranularities,
  buildEmployeeStatusTable,
  buildTimeline,
  defaultGranularity,
  dynamicsPeriodDates,
  dynamicsStatuses,
  filterCells,
  isDynamicsPeriodId,
  timelineRange,
  type DynamicsBucket,
  type DynamicsPeriodId,
  type Granularity,
} from '@/lib/analytics/status-dynamics';
import { periodQuery, type PeriodDates } from '@/lib/analytics/period';
import { LEAD_STATUSES } from '@/lib/leads/status-rules';
import { formatDate, todayISODate } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

/** Статусы на графике по умолчанию: шаги воронки, которые двигают лид к подписанию */
const DEFAULT_SERIES: ChartSeries[] = [
  { status: 'Обработан', slot: 0 },
  { status: 'Назначен', slot: 1 },
  { status: 'Встреча', slot: 2 },
  { status: 'Подписан', slot: 3 },
];

/** Выбор статусов графика — общий для главной и аналитики, хранится только в браузере */
const SERIES_STORAGE_KEY = 'sotka_status_dynamics_series';
const DASHBOARD_PERIOD_STORAGE_KEY = 'sotka_dashboard_dynamics_period';

function parseSavedSeries(raw: string | null): ChartSeries[] | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    const slots = new Set<number>();
    const statuses = new Set<string>();
    const result: ChartSeries[] = [];
    for (const item of value) {
      const status = (item as { status?: unknown })?.status;
      const slot = (item as { slot?: unknown })?.slot;
      if (typeof status !== 'string' || !(LEAD_STATUSES as readonly string[]).includes(status)) continue;
      if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= MAX_SERIES) continue;
      if (slots.has(slot) || statuses.has(status)) continue;
      slots.add(slot);
      statuses.add(status);
      result.push({ status, slot });
    }
    return result;
  } catch {
    return null;
  }
}

/** Ключ сотрудника в фильтре: id или null («Без сотрудника») */
type ActorKey = string | null;

interface StatusDynamicsSectionProps {
  /** analytics — период задает страница; dashboard — свой выбор периода в шапке блока */
  variant?: 'analytics' | 'dashboard';
  period?: PeriodDates;
  periodError?: string | null;
  island: string;
}

/** Блок с меткой тура: data-tour пишется строкой, его находит проверка туров */
function SectionShell({ variant, className, busy, children }: { variant: 'analytics' | 'dashboard'; className: string; busy: boolean; children: React.ReactNode }) {
  return variant === 'dashboard' ? (
    <section data-tour="dashboard-dynamics" className={className} aria-busy={busy}>
      {children}
    </section>
  ) : (
    <section data-tour="analytics-dynamics" className={className} aria-busy={busy}>
      {children}
    </section>
  );
}

/**
 * «Динамика статусов» (аналитика и главная): линии — сколько раз в день (неделю, месяц) лиды переводили в каждый
 * статус; фильтр по сотрудникам (чипы и строки таблицы), таблица «сотрудник × статус» (нажатие на дату — за эти
 * даты), окно сотрудника — по дням и по лидам. Без analytics.view_all — только свои смены, без фильтра.
 */
export function StatusDynamicsSection({ variant = 'analytics', period, periodError = null, island }: StatusDynamicsSectionProps) {
  const dashboard = variant === 'dashboard';
  const [status, setStatus] = React.useState<LoadStatus>('loading');
  const [data, setData] = React.useState<StatusDynamicsDto | null>(null);
  const [granularity, setGranularity] = React.useState<Granularity | null>(null);
  const [series, setSeries] = React.useState<ChartSeries[]>(DEFAULT_SERIES);
  const [view, setView] = React.useState<'chart' | 'table'>('chart');
  const [focus, setFocus] = React.useState<DynamicsBucket | null>(null);
  const [detail, setDetail] = React.useState<DetailEmployee | null>(null);
  const [actors, setActors] = React.useState<ActorKey[]>([]);
  // Период главной — сразу из браузера: блок на главной грузится без серверной отрисовки (ssr: false),
  // и первый запрос идет уже за сохраненный период
  const [dashPeriod, setDashPeriod] = React.useState<DynamicsPeriodId>(() => {
    if (!dashboard || typeof window === 'undefined') return DEFAULT_DYNAMICS_PERIOD;
    try {
      const saved = localStorage.getItem(DASHBOARD_PERIOD_STORAGE_KEY);
      return isDynamicsPeriodId(saved) ? saved : DEFAULT_DYNAMICS_PERIOD;
    } catch {
      return DEFAULT_DYNAMICS_PERIOD;
    }
  });

  // Сохраненные статусы — после монтирования (страница аналитики отрисовывается и на сервере); пишутся
  // только действием пользователя
  React.useEffect(() => {
    try {
      const saved = parseSavedSeries(localStorage.getItem(SERIES_STORAGE_KEY));
      if (saved) setSeries(saved);
    } catch {
      // Хранилище недоступно — остаются значения по умолчанию
    }
  }, []);
  const updateSeries = (next: (prev: ChartSeries[]) => ChartSeries[]) => {
    setSeries((prev) => {
      const value = next(prev);
      try {
        localStorage.setItem(SERIES_STORAGE_KEY, JSON.stringify(value));
      } catch {
        // без сохранения
      }
      return value;
    });
  };
  // Телефон: шаг по умолчанию крупнее (см. defaultGranularity)
  const [narrow, setNarrow] = React.useState(false);
  React.useEffect(() => {
    const media = window.matchMedia('(max-width: 639px)');
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const changeDashPeriod = (id: DynamicsPeriodId) => {
    setDashPeriod(id);
    try {
      localStorage.setItem(DASHBOARD_PERIOD_STORAGE_KEY, id);
    } catch {
      // без сохранения
    }
  };

  const today = todayISODate();
  const pageFrom = period?.fromDate ?? null;
  const pageTo = period?.toDate ?? null;
  const effectivePeriod = React.useMemo<PeriodDates>(
    () => (dashboard ? dynamicsPeriodDates(dashPeriod, today) : { fromDate: pageFrom, toDate: pageTo }),
    [dashboard, dashPeriod, today, pageFrom, pageTo]
  );

  const query = periodQuery(effectivePeriod);
  const queryKey = `${query.startDate || ''}|${query.endDate || ''}`;
  const seqRef = React.useRef(0);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    if (periodError) return;
    const seq = ++seqRef.current;
    setStatus('loading');
    setFocus(null);
    setGranularity(null);
    void (async () => {
      try {
        const res = await api.analytics.getStatusDynamics(query.startDate, query.endDate);
        if (seq !== seqRef.current) return;
        if (!res || !Array.isArray(res.cells)) throw new Error('Сервер не вернул динамику');
        setData(res);
        setStatus('ready');
      } catch (err) {
        if (seq !== seqRef.current) return;
        console.error('Ошибка загрузки динамики статусов:', err);
        setStatus('error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, periodError, reloadKey]);

  const scopeAll = data?.scope === 'all';
  const cells = React.useMemo(() => data?.cells ?? [], [data]);
  const statuses = React.useMemo(() => dynamicsStatuses(cells), [cells]);
  // Чипы статусов: все статусы периода и выбранные на график (чтобы выбранный без смен можно было снять)
  const chipStatuses = React.useMemo(() => dynamicsStatuses([...cells, ...series]), [cells, series]);
  const range = React.useMemo(
    () => timelineRange(cells, { fromDate: effectivePeriod.fromDate, toDate: effectivePeriod.toDate, today, journalStart: data?.journal_start }),
    [cells, effectivePeriod.fromDate, effectivePeriod.toDate, today, data?.journal_start]
  );
  const available = React.useMemo(() => availableGranularities(range.from, range.to), [range]);
  const fallback = defaultGranularity(range.from, range.to, { narrow });
  const effective: Granularity =
    granularity && available.includes(granularity) ? granularity : available.includes(fallback) ? fallback : available[available.length - 1] || 'month';

  // Сводка за весь период (с числом лидов) и за выбранную дату
  const fullTable = React.useMemo(() => (data ? buildEmployeeStatusTable(cells, data.employees, data.actors) : null), [data, cells]);
  const table = React.useMemo(() => {
    if (!data || !focus) return fullTable;
    return buildEmployeeStatusTable(filterCells(cells, { from: focus.from, to: focus.to }), data.employees, null);
  }, [data, cells, focus, fullTable]);
  const tableColumns = React.useMemo(() => {
    if (!table) return [];
    const used = statuses.filter((s) => (table.totals[s] || 0) > 0);
    return used.length > 0 ? used : statuses;
  }, [table, statuses]);

  // Фильтр по сотрудникам: только те, кто есть в сводке периода (выбор вне периода не действует)
  const activeActors = React.useMemo(
    () => (scopeAll && fullTable ? actors.filter((id) => fullTable.rows.some((r) => r.user_id === id)) : []),
    [scopeAll, fullTable, actors]
  );
  const actorSet = React.useMemo(() => new Set(activeActors), [activeActors]);
  const chartCells = React.useMemo(() => (activeActors.length > 0 ? filterCells(cells, { actorIds: activeActors }) : cells), [cells, activeActors]);
  const buckets = React.useMemo(() => buildTimeline(chartCells, { from: range.from, to: range.to, granularity: effective }), [chartCells, range, effective]);
  const total = React.useMemo(() => cells.reduce((sum, c) => sum + c.count, 0), [cells]);
  const chartTotal = React.useMemo(() => chartCells.reduce((sum, c) => sum + c.count, 0), [chartCells]);
  const selectedRows = React.useMemo(() => (fullTable ? fullTable.rows.filter((r) => actorSet.has(r.user_id)) : []), [fullTable, actorSet]);
  // Лидов: за всех — из базы; за одного сотрудника — его число; за нескольких не складываем (лид мог быть у двоих)
  const leadsShown = activeActors.length === 0 ? data?.leads_total ?? 0 : selectedRows.length === 1 ? selectedRows[0].leads : null;
  const actorChips = React.useMemo(() => (fullTable ? fullTable.rows.filter((r) => r.total > 0 || actorSet.has(r.user_id)) : []), [fullTable, actorSet]);

  // Смена шага: выбранная дата больше не совпадает со столбцами
  React.useEffect(() => setFocus(null), [effective]);

  const toggleStatus = (s: string) => {
    updateSeries((prev) => {
      if (prev.some((x) => x.status === s)) return prev.filter((x) => x.status !== s);
      if (prev.length >= MAX_SERIES) return prev;
      const used = new Set(prev.map((x) => x.slot));
      const slot = SERIES_SLOTS.findIndex((_, i) => !used.has(i));
      return [...prev, { status: s, slot }];
    });
  };

  const toggleActor = (id: ActorKey) => {
    setActors((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.filter((x) => actorSet.has(x)), id]));
  };

  const openDetail = (userId: string | null) => {
    const row = userId ? fullTable?.rows.find((r) => r.user_id === userId) : null;
    if (!userId || !row) return;
    setDetail({
      user_id: userId,
      name: row.name,
      color: row.color,
      leads: row.leads,
      created: row.created,
      // Выбрана дата — лиды сразу за нее
      initialRange: focus ? { from: focus.from, to: focus.to, label: focus.label } : null,
    });
  };

  const detailCells = React.useMemo(() => (detail ? filterCells(cells, { actorId: detail.user_id }) : []), [cells, detail]);
  const single = selectedRows.length === 1 && selectedRows[0].user_id !== null ? selectedRows[0] : null;

  const segmentClass = (active: boolean) =>
    cn(
      'tap-target relative h-7 px-2.5 rounded-[10px] text-[11px] font-semibold whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
      active ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
    );
  const segmentGroup = 'inline-flex flex-wrap p-0.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-800/60 border border-zinc-200/60 dark:border-zinc-700/40';
  const chipClass = (active: boolean) =>
    cn(
      'tap-target relative inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
      active
        ? 'bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100'
        : 'bg-zinc-100/60 dark:bg-zinc-800/40 border-zinc-200/60 dark:border-zinc-700/40 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
    );

  return (
    <SectionShell variant={variant} className={cn(dashboard ? 'p-4 sm:p-6 space-y-3 sm:space-y-4' : 'p-4 sm:p-6 space-y-4', island)} busy={status === 'loading'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={cn('font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2', dashboard ? 'text-sm' : 'text-base')}>
            <ChartLine className="w-4 h-4 text-blue-500 flex-shrink-0" strokeWidth={2} />
            Динамика статусов
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            {scopeAll || !data ? 'Сколько раз сотрудники переводили лиды в каждый статус' : 'Сколько раз вы переводили лиды в каждый статус'}
            {status === 'ready' && (
              <>
                {' '}
                · смен: <span className="font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">{chartTotal}</span>
                {leadsShown !== null && (
                  <>
                    , лидов: <span className="font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">{leadsShown}</span>
                  </>
                )}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dashboard && (
            <div className={segmentGroup} role="group" aria-label="Период графика">
              {DYNAMICS_PERIODS.map((p) => (
                <button key={p.id} type="button" aria-pressed={dashPeriod === p.id} onClick={() => changeDashPeriod(p.id)} className={segmentClass(dashPeriod === p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
          )}
          <div className={segmentGroup} role="group" aria-label="Шаг графика">
            {GRANULARITIES.map((g) => {
              const disabled = !available.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={effective === g.id}
                  onClick={() => setGranularity(g.id)}
                  title={disabled ? 'Слишком много точек для этого периода' : undefined}
                  className={segmentClass(effective === g.id)}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <ViewToggle view={view} onChange={setView} />
        </div>
      </div>

      {/* Сотрудники: фильтр графика (несколько сразу); видно только с правом видеть все */}
      {status === 'ready' && scopeAll && actorChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Сотрудники на графике">
          <button
            type="button"
            aria-pressed={activeActors.length === 0}
            onClick={() => setActors([])}
            className={chipClass(activeActors.length === 0)}
            title="Смены всех сотрудников"
          >
            Все сотрудники
          </button>
          {actorChips.map((r) => {
            const on = actorSet.has(r.user_id);
            return (
              <button
                key={r.user_id ?? 'none'}
                type="button"
                aria-pressed={on}
                onClick={() => toggleActor(r.user_id)}
                className={cn(chipClass(on), on && 'border-blue-500/60 dark:border-blue-400/60 bg-blue-500/10 dark:bg-blue-400/10')}
                title={on ? 'Убрать сотрудника из графика' : 'Показать смены сотрудника'}
              >
                {on ? (
                  <Check className="w-3 h-3 text-blue-600 dark:text-blue-400" strokeWidth={2.5} aria-hidden="true" />
                ) : (
                  <EmployeeColorDot color={r.color} size="sm" />
                )}
                <span className="truncate max-w-[140px]">{r.name}</span>
                <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{r.total}</span>
              </button>
            );
          })}
          {single && (
            <button
              type="button"
              onClick={() => openDetail(single.user_id)}
              className="tap-target relative inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-500/10"
              title="Смены сотрудника по дням и по лидам"
            >
              Лиды сотрудника
              <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {/* Статусы на графике: до четырех линий, цвет закрепляется за статусом */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Статусы на графике">
        {chipStatuses.map((s) => {
          const ser = series.find((x) => x.status === s);
          const full = !ser && series.length >= MAX_SERIES;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={Boolean(ser)}
              onClick={() => toggleStatus(s)}
              disabled={full}
              title={full ? `На графике не больше ${MAX_SERIES} линий — снимите одну` : ser ? 'Убрать линию с графика' : 'Показать линией на графике'}
              className={chipClass(Boolean(ser))}
            >
              <span aria-hidden="true" className={cn('w-3 h-[3px] rounded-full', ser ? SERIES_SLOTS[ser.slot]?.swatch : 'bg-zinc-300 dark:bg-zinc-600')} />
              {s}
            </button>
          );
        })}
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 px-1">На графике — до {MAX_SERIES} статусов, все — в таблице</span>
        {series.length > 0 && (
          <button
            type="button"
            onClick={() => updateSeries(() => [])}
            className="tap-target relative inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
            title="Показать все смены одной линией"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            Одной линией
          </button>
        )}
      </div>

      {periodError ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">{periodError}</p>
      ) : status === 'loading' ? (
        <Skeleton className="block h-56 w-full rounded-2xl" />
      ) : status === 'error' ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">
          Не удалось загрузить динамику статусов.{' '}
          <button type="button" className="underline font-semibold" onClick={() => setReloadKey((k) => k + 1)}>
            Повторить
          </button>
        </p>
      ) : total === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">За период смен статуса нет</p>
      ) : view === 'chart' ? (
        <StatusDynamicsChart
          buckets={buckets}
          series={series}
          statuses={statuses}
          activeKey={focus?.key ?? null}
          onBucketClick={(b) => setFocus((f) => (f?.key === b.key ? null : b))}
          clickHint={scopeAll ? 'Нажмите — сотрудники за эти даты' : 'Нажмите — итоги за эти даты'}
          ariaLabel={activeActors.length > 0 ? 'Смены статуса выбранных сотрудников по датам' : 'Смены статуса лидов по датам'}
        />
      ) : (
        <DynamicsTable
          buckets={buckets}
          statuses={statuses}
          active={focus ? { from: focus.from, to: focus.to, status: null } : null}
          onPick={(b) => setFocus((f) => (f?.key === b.key ? null : b))}
        />
      )}

      {/* Сотрудник × статус: за весь период или за выбранную дату; строка — фильтр графика */}
      {status === 'ready' && table && total > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{scopeAll ? 'По сотрудникам' : 'Итоги'}</h3>
            {focus && (
              <button
                type="button"
                onClick={() => setFocus(null)}
                className="tap-target relative inline-flex items-center gap-1 h-7 pl-2.5 pr-2 rounded-lg bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[11px] font-semibold hover:bg-blue-500/15"
                title="Показать за весь период"
              >
                {focus.label}
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            )}
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {scopeAll ? 'Нажмите на сотрудника — его линии на графике; стрелка — смены по дням и по лидам' : 'Нажмите на строку — смены по дням и по лидам'}
            </span>
          </div>
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] text-zinc-500 dark:text-zinc-400">
                  <th className="py-2 pr-3 font-semibold sticky left-0 bg-white/95 dark:bg-zinc-900/95 z-[1]">Сотрудник</th>
                  <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Всего</th>
                  {!focus && <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Лидов</th>}
                  {tableColumns.map((s) => (
                    <th key={s} className="py-2 px-2 font-semibold text-right whitespace-nowrap">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/60 dark:divide-zinc-800/60">
                {table.rows.map((r) => {
                  const selected = actorSet.has(r.user_id);
                  // С правом видеть все строка переключает фильтр; без него — открывает свои смены
                  const onRow = scopeAll ? () => toggleActor(r.user_id) : r.user_id !== null ? () => openDetail(r.user_id) : undefined;
                  const cellBg = selected ? 'bg-blue-50/95 dark:bg-blue-950/60' : 'bg-white/95 dark:bg-zinc-900/95';
                  return (
                    <tr
                      key={r.user_id ?? 'none'}
                      onClick={onRow}
                      className={cn(
                        onRow && 'cursor-pointer',
                        selected ? 'bg-blue-500/[0.06] dark:bg-blue-400/[0.08]' : onRow && 'hover:bg-zinc-500/[0.05] dark:hover:bg-white/[0.04]'
                      )}
                    >
                      <td className={cn('py-1.5 pr-3 max-w-[240px] sticky left-0 z-[1]', cellBg)}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          {scopeAll && (
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={selected}
                              aria-label={`Показать на графике: ${r.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleActor(r.user_id);
                              }}
                              className={cn(
                                'tap-target relative flex-shrink-0 w-4 h-4 rounded-[5px] border flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60',
                                selected ? 'bg-blue-600 border-blue-600 dark:bg-blue-500 dark:border-blue-500' : 'border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900'
                              )}
                            >
                              {selected && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                            </button>
                          )}
                          <span className="min-w-0 flex-1">
                            {r.user_id !== null ? (
                              <EmployeeBadge name={r.name} userId={r.user_id} color={r.color} size="sm" />
                            ) : (
                              <span className="text-zinc-500 dark:text-zinc-400">{r.name}</span>
                            )}
                          </span>
                          {r.user_id !== null && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDetail(r.user_id);
                              }}
                              className="tap-target relative flex-shrink-0 w-6 h-6 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-500/10 outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                              aria-label={`Смены по дням и по лидам: ${r.name}`}
                              title="Смены сотрудника по дням и по лидам"
                            >
                              <ChevronRight className="w-4 h-4" strokeWidth={2} />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className={cn('py-1.5 px-2 text-right tabular-nums font-bold', r.total > 0 ? 'text-zinc-900 dark:text-zinc-100' : 'text-zinc-500 dark:text-zinc-400')}>
                        {r.total}
                      </td>
                      {!focus && <td className="py-1.5 px-2 text-right tabular-nums text-zinc-700 dark:text-zinc-300">{r.leads ?? '—'}</td>}
                      {tableColumns.map((s) => (
                        <td key={s} className="py-1.5 px-2 text-right tabular-nums text-zinc-700 dark:text-zinc-300">
                          {r.counts[s] ? r.counts[s] : <span className="text-zinc-500 dark:text-zinc-400">·</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
              {table.rows.length > 1 && (
                <tfoot>
                  <tr className="border-t border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100">
                    <td className="py-2 pr-3 font-semibold sticky left-0 bg-white/95 dark:bg-zinc-900/95 z-[1]">Итого</td>
                    <td className="py-2 px-2 text-right tabular-nums font-bold">{table.total}</td>
                    {!focus && <td className="py-2 px-2 text-right tabular-nums font-semibold">{data?.leads_total ?? '—'}</td>}
                    {tableColumns.map((s) => (
                      <td key={s} className="py-2 px-2 text-right tabular-nums font-semibold">
                        {table.totals[s] || 0}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
        Смена статуса — каждый перевод лида в статус по журналу изменений
        {data?.journal_start ? ` (ведется с ${formatDate(data.journal_start)})` : ''}; «Открыт» — новые лиды и возвраты в начало
        воронки. «Лидов» — сколько разных лидов затронуто. Дни — по времени Бишкека.
      </p>

      <EmployeeStatusDetail
        employee={detail}
        onClose={() => setDetail(null)}
        cells={detailCells}
        range={range}
        period={effectivePeriod}
        granularity={effective}
        series={series}
        statuses={statuses}
      />
    </SectionShell>
  );
}
