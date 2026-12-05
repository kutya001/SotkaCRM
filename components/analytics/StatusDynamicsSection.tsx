'use client';

import * as React from 'react';
import { ChartColumnStacked, RotateCcw, X } from 'lucide-react';
import { api, type StatusDynamicsDto } from '@/lib/api/client';
import { Skeleton, type LoadStatus } from '@/components/ui/Skeleton';
import { EmployeeBadge } from '@/components/ui/EmployeeBadge';
import { StatusDynamicsChart, MAX_SERIES, SERIES_SLOTS, type ChartSeries } from '@/components/analytics/StatusDynamicsChart';
import { DynamicsTable } from '@/components/analytics/DynamicsTable';
import { EmployeeStatusDetail, ViewToggle, type DetailEmployee } from '@/components/analytics/EmployeeStatusDetail';
import {
  GRANULARITIES,
  availableGranularities,
  buildEmployeeStatusTable,
  buildTimeline,
  defaultGranularity,
  dynamicsStatuses,
  filterCells,
  timelineRange,
  type DynamicsBucket,
  type Granularity,
} from '@/lib/analytics/status-dynamics';
import { periodQuery, type PeriodDates } from '@/lib/analytics/period';
import { formatDate, todayISODate } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

/** Статусы на графике по умолчанию: шаги воронки, которые двигают лид к подписанию */
const DEFAULT_SERIES: ChartSeries[] = [
  { status: 'Обработан', slot: 0 },
  { status: 'Назначен', slot: 1 },
  { status: 'Встреча', slot: 2 },
  { status: 'Подписан', slot: 3 },
];

interface StatusDynamicsSectionProps {
  period: PeriodDates;
  periodError: string | null;
  island: string;
}

/**
 * «Динамика статусов» на странице аналитики: сколько смен статуса в день (неделю, месяц) сделали сотрудники
 * и в какие статусы; таблица «сотрудник × статус» (нажатие на столбец — за эти даты), окно сотрудника — по дням
 * и по лидам. Без analytics.view_all — только свои смены.
 */
export function StatusDynamicsSection({ period, periodError, island }: StatusDynamicsSectionProps) {
  const [status, setStatus] = React.useState<LoadStatus>('loading');
  const [data, setData] = React.useState<StatusDynamicsDto | null>(null);
  const [granularity, setGranularity] = React.useState<Granularity | null>(null);
  const [series, setSeries] = React.useState<ChartSeries[]>(DEFAULT_SERIES);
  const [view, setView] = React.useState<'chart' | 'table'>('chart');
  const [focus, setFocus] = React.useState<DynamicsBucket | null>(null);
  const [detail, setDetail] = React.useState<DetailEmployee | null>(null);

  const query = periodQuery(period);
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

  const cells = React.useMemo(() => data?.cells ?? [], [data]);
  const statuses = React.useMemo(() => dynamicsStatuses(cells), [cells]);
  const range = React.useMemo(
    () => timelineRange(cells, { fromDate: period.fromDate, toDate: period.toDate, today: todayISODate(), journalStart: data?.journal_start }),
    [cells, period.fromDate, period.toDate, data?.journal_start]
  );
  const available = React.useMemo(() => availableGranularities(range.from, range.to), [range]);
  const effective: Granularity =
    granularity && available.includes(granularity) ? granularity : available.includes(defaultGranularity(range.from, range.to)) ? defaultGranularity(range.from, range.to) : available[available.length - 1] || 'month';

  const buckets = React.useMemo(() => buildTimeline(cells, { from: range.from, to: range.to, granularity: effective }), [cells, range, effective]);
  const total = React.useMemo(() => cells.reduce((sum, c) => sum + c.count, 0), [cells]);

  // Сводка за весь период (с числом лидов) и за выбранный столбец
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

  // Смена шага: выбранный столбец больше не совпадает с датами
  React.useEffect(() => setFocus(null), [effective]);

  const toggleStatus = (s: string) => {
    setSeries((prev) => {
      if (prev.some((x) => x.status === s)) return prev.filter((x) => x.status !== s);
      if (prev.length >= MAX_SERIES) return prev;
      const used = new Set(prev.map((x) => x.slot));
      const slot = SERIES_SLOTS.findIndex((_, i) => !used.has(i));
      return [...prev, { status: s, slot }];
    });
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
      // Выбран столбец — лиды сразу за эти даты
      initialRange: focus ? { from: focus.from, to: focus.to, label: focus.label } : null,
    });
  };

  const detailCells = React.useMemo(() => (detail ? filterCells(cells, { actorId: detail.user_id }) : []), [cells, detail]);
  const scopeAll = data?.scope === 'all';

  return (
    <section data-tour="analytics-dynamics" className={`p-4 sm:p-6 ${island} space-y-4`} aria-busy={status === 'loading'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <ChartColumnStacked className="w-4 h-4 text-blue-500" strokeWidth={2} />
            Динамика статусов
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            {scopeAll || !data ? 'Сколько раз сотрудники переводили лиды в каждый статус' : 'Сколько раз вы переводили лиды в каждый статус'}
            {status === 'ready' && (
              <>
                {' '}
                · смен: <span className="font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">{total}</span>, лидов:{' '}
                <span className="font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">{data?.leads_total ?? 0}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-800/60 border border-zinc-200/60 dark:border-zinc-700/40" role="group" aria-label="Шаг графика">
            {GRANULARITIES.map((g) => {
              const disabled = !available.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={effective === g.id}
                  onClick={() => setGranularity(g.id)}
                  title={disabled ? 'Слишком много столбцов для этого периода' : undefined}
                  className={cn(
                    'tap-target relative h-7 px-2.5 rounded-[10px] text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
                    effective === g.id
                      ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  )}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <ViewToggle view={view} onChange={setView} />
        </div>
      </div>

      {/* Статусы на графике: до четырех, цвет закрепляется за статусом */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Статусы на графике">
        {statuses.map((s) => {
          const ser = series.find((x) => x.status === s);
          const full = !ser && series.length >= MAX_SERIES;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={Boolean(ser)}
              onClick={() => toggleStatus(s)}
              disabled={full}
              title={full ? `На графике не больше ${MAX_SERIES} статусов — снимите один` : ser ? 'Убрать с графика' : 'Показать на графике'}
              className={cn(
                'tap-target relative inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
                ser
                  ? 'bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100'
                  : 'bg-zinc-100/60 dark:bg-zinc-800/40 border-zinc-200/60 dark:border-zinc-700/40 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              )}
            >
              <span
                aria-hidden="true"
                className={cn('w-2.5 h-2.5 rounded-[3px]', ser ? SERIES_SLOTS[ser.slot]?.swatch : 'border border-zinc-400 dark:border-zinc-500')}
              />
              {s}
            </button>
          );
        })}
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 px-1">На графике — до {MAX_SERIES} статусов, все — в таблице</span>
        {series.length > 0 && (
          <button
            type="button"
            onClick={() => setSeries([])}
            className="tap-target relative inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
            title="Показать все смены одним цветом"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            Все одним цветом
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
          ariaLabel="Смены статуса лидов по датам"
        />
      ) : (
        <DynamicsTable
          buckets={buckets}
          statuses={statuses}
          active={focus ? { from: focus.from, to: focus.to, status: null } : null}
          onPick={(b) => setFocus((f) => (f?.key === b.key ? null : b))}
        />
      )}

      {/* Сотрудник × статус: за весь период или за выбранный столбец */}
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
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Нажмите на сотрудника — его смены по дням и по лидам</span>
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
                  const clickable = r.user_id !== null;
                  return (
                    <tr
                      key={r.user_id ?? 'none'}
                      onClick={clickable ? () => openDetail(r.user_id) : undefined}
                      className={cn(clickable && 'cursor-pointer hover:bg-zinc-500/[0.05] dark:hover:bg-white/[0.04]')}
                    >
                      <td className="py-1.5 pr-3 max-w-[200px] sticky left-0 bg-white/95 dark:bg-zinc-900/95 z-[1]">
                        {clickable ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDetail(r.user_id);
                            }}
                            className="max-w-full text-left rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500/60 outline-none"
                            title="Смены сотрудника по дням и по лидам"
                          >
                            <EmployeeBadge name={r.name} userId={r.user_id ?? undefined} color={r.color} size="sm" />
                          </button>
                        ) : (
                          <span className="text-zinc-500 dark:text-zinc-400">{r.name}</span>
                        )}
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
        period={period}
        granularity={effective}
        series={series}
        statuses={statuses}
      />
    </section>
  );
}
