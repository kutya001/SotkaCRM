'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { ArrowRight, History, Loader2, Lock, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Skeleton, type LoadStatus } from '@/components/ui/Skeleton';
import { PIPELINE_STATUS_OPTIONS } from '@/components/ui/DataJournal';
import { useUser } from '@/components/auth/AuthProvider';
import { api } from '@/lib/api/client';
import type { LeadCommentsTarget } from '@/components/leads/LeadCommentsModal';
import { StatusDynamicsChart, type ChartSeries } from '@/components/analytics/StatusDynamicsChart';
import { DynamicsTable } from '@/components/analytics/DynamicsTable';
import {
  buildTimeline,
  type DynamicsBucket,
  type Granularity,
  type StatusDynamicsCell,
  type StatusLeadItem,
} from '@/lib/analytics/status-dynamics';
import { periodLabel, type PeriodDates } from '@/lib/analytics/period';
import { formatDateTime } from '@/lib/utils/format';
import { formatPhoneDisplay } from '@/lib/utils/phone';
import { cn } from '@/lib/utils/cn';

const LeadCommentsModal = dynamic(
  () => import('@/components/leads/LeadCommentsModal').then((m) => m.LeadCommentsModal),
  { ssr: false }
);

export interface DetailEmployee {
  user_id: string;
  name: string;
  color: string | null;
  /** Лидов затронуто за период (итог базы) */
  leads: number | null;
  created: number | null;
  /** Открыть со списком лидов за эти даты (выбранный столбец графика) */
  initialRange?: { from: string; to: string; label: string } | null;
}

interface EmployeeStatusDetailProps {
  employee: DetailEmployee | null;
  onClose: () => void;
  /** Смены этого сотрудника за период (из уже загруженной динамики) */
  cells: StatusDynamicsCell[];
  range: { from: string; to: string };
  period: PeriodDates;
  granularity: Granularity;
  series: ChartSeries[];
  statuses: string[];
}

/** Отбор списка лидов: даты столбца и статус */
interface LeadsFilter {
  from: string | null;
  to: string | null;
  label: string | null;
  status: string | null;
}

const PAGE_SIZE = 50;
const STATUS_OPTION = new Map(PIPELINE_STATUS_OPTIONS.map((o) => [o.value, o]));

/** «05.12.2026 14:30» */
function shortDateTime(at: string): string {
  const s = formatDateTime(at);
  return s.length >= 18 ? `${s.slice(0, 10)} ${s.slice(13, 18)}` : s;
}

/**
 * Окно сотрудника на странице аналитики: сколько смен статуса в день и в какие статусы, по дням (график и
 * таблица) и по лидам (список с переходами). Нажатие на столбец или ячейку таблицы отбирает лиды за эти даты
 * и статус; нажатие на лид открывает его историю (при доступе к лидам).
 */
export function EmployeeStatusDetail({ employee, onClose, cells, range, period, granularity, series, statuses }: EmployeeStatusDetailProps) {
  const user = useUser();
  const canLeads = user.can('leads.menu');
  const open = employee !== null;

  const buckets = React.useMemo(
    () => buildTimeline(cells, { from: range.from, to: range.to, granularity }),
    [cells, range.from, range.to, granularity]
  );
  const total = React.useMemo(() => cells.reduce((sum, c) => sum + c.count, 0), [cells]);
  const [view, setView] = React.useState<'chart' | 'table'>('chart');

  const [filter, setFilter] = React.useState<LeadsFilter>({ from: null, to: null, label: null, status: null });
  const [items, setItems] = React.useState<StatusLeadItem[]>([]);
  const [leadsTotal, setLeadsTotal] = React.useState(0);
  const [restricted, setRestricted] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [status, setStatus] = React.useState<LoadStatus>('loading');
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [moreError, setMoreError] = React.useState<string | null>(null);
  const [historyTarget, setHistoryTarget] = React.useState<LeadCommentsTarget | null>(null);
  const seqRef = React.useRef(0);

  const employeeId = employee?.user_id ?? null;
  // Новый сотрудник — отбор с его столбца (или весь период) до первой загрузки, без лишнего запроса
  const [filterOwner, setFilterOwner] = React.useState<DetailEmployee | null>(null);
  if (employee !== filterOwner) {
    setFilterOwner(employee);
    const initial = employee?.initialRange ?? null;
    setFilter(initial ? { from: initial.from, to: initial.to, label: initial.label, status: null } : { from: null, to: null, label: null, status: null });
    setView('chart');
    setItems([]);
    setLeadsTotal(0);
    setStatus('loading');
  }

  const startDate = filter.from ?? period.fromDate ?? undefined;
  const endDate = filter.to ?? period.toDate ?? undefined;

  const load = React.useCallback(
    async (nextPage: number) => {
      if (!employeeId || !canLeads) return;
      const seq = ++seqRef.current;
      setMoreError(null);
      if (nextPage === 1) setStatus('loading');
      else setLoadingMore(true);
      try {
        const res = await api.analytics.getStatusDynamicsLeads({
          employee: employeeId,
          startDate,
          endDate,
          status: filter.status ?? undefined,
          page: nextPage,
          limit: PAGE_SIZE,
        });
        if (seq !== seqRef.current) return;
        setItems((prev) => (nextPage === 1 ? res.items : [...prev, ...res.items]));
        setLeadsTotal(res.total);
        setRestricted(res.restricted);
        setPage(nextPage);
        setStatus('ready');
      } catch (err) {
        if (seq !== seqRef.current) return;
        console.error('Ошибка загрузки лидов сотрудника:', err);
        if (nextPage === 1) setStatus('error');
        else setMoreError((err as { message?: string })?.message || 'Попробуйте еще раз');
      } finally {
        if (seq === seqRef.current) setLoadingMore(false);
      }
    },
    [employeeId, canLeads, startDate, endDate, filter.status]
  );

  React.useEffect(() => {
    if (open) void load(1);
  }, [open, load]);

  const pickBucket = (b: DynamicsBucket, statusName: string | null = null) => {
    setFilter((f) =>
      f.from === b.from && f.to === b.to && f.status === statusName
        ? { from: null, to: null, label: null, status: null }
        : { from: b.from, to: b.to, label: b.label, status: statusName }
    );
  };

  const filterActive = filter.from !== null || filter.status !== null;
  const activeKey = filter.from ? buckets.find((b) => b.from === filter.from && b.to === filter.to)?.key ?? null : null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="5xl"
        icon={History}
        title={employee ? `Динамика статусов: ${employee.name}` : 'Динамика статусов'}
        subtitle={`Период: ${periodLabel(period)}`}
        bodyClassName="space-y-5"
      >
        {employee && (
          <>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <SummaryTile label="Смен статуса" value={total} hint="Сколько раз сотрудник менял статус лидов за период" />
              <SummaryTile label="Лидов" value={employee.leads} hint="Сколько разных лидов затронуто" />
              <SummaryTile label="Новых лидов" value={employee.created} hint="Сколько лидов сотрудник создал за период" />
            </div>

            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">По дням</h3>
                <ViewToggle view={view} onChange={setView} />
              </div>
              {total === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">За период смен статуса нет</p>
              ) : view === 'chart' ? (
                <StatusDynamicsChart
                  buckets={buckets}
                  series={series}
                  statuses={statuses}
                  activeKey={activeKey}
                  onBucketClick={canLeads ? (b) => pickBucket(b) : undefined}
                  clickHint={canLeads ? 'Нажмите — лиды за эти даты' : undefined}
                  ariaLabel={`Смены статуса сотрудника ${employee.name} по датам`}
                />
              ) : (
                <DynamicsTable
                  buckets={buckets}
                  statuses={statuses}
                  active={filter.from ? { from: filter.from, to: filter.to, status: filter.status } : null}
                  onPick={canLeads ? pickBucket : undefined}
                />
              )}
            </section>

            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">По лидам</h3>
                {canLeads && status === 'ready' && (
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">{leadsTotal}</span>
                )}
                {filterActive && (
                  <button
                    type="button"
                    onClick={() => setFilter({ from: null, to: null, label: null, status: null })}
                    className="tap-target relative inline-flex items-center gap-1 h-7 pl-2.5 pr-2 rounded-lg bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[11px] font-semibold hover:bg-blue-500/15"
                    title="Показать лиды за весь период"
                  >
                    {[filter.label, filter.status].filter(Boolean).join(' · ')}
                    <X className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>

              {!canLeads ? (
                <p className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                  <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Список лидов доступен при доступе к разделу «Лиды»
                </p>
              ) : status === 'loading' ? (
                <div className="space-y-2">
                  {Array.from({ length: 3 }, (_, i) => (
                    <Skeleton key={i} className="block h-14 w-full rounded-2xl" />
                  ))}
                </div>
              ) : status === 'error' ? (
                <p className="text-xs text-rose-600 dark:text-rose-400">
                  Не удалось загрузить лиды.{' '}
                  <button type="button" className="underline font-semibold" onClick={() => void load(1)}>
                    Повторить
                  </button>
                </p>
              ) : items.length === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {filterActive ? 'По выбранным датам и статусу лидов нет' : 'За период лидов нет'}
                </p>
              ) : (
                <>
                  {restricted && (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Показаны лиды, где вы ответственный или автор: права видеть все лиды нет.
                    </p>
                  )}
                  <ul className="space-y-2">
                    {items.map((lead) => (
                      <LeadRow key={lead.lead_id} lead={lead} highlight={filter.status} onOpen={() => setHistoryTarget({ lead_id: lead.lead_id, client_name: lead.client_name, filter: 'events' })} />
                    ))}
                  </ul>
                  {moreError && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      Не удалось загрузить остальные лиды: {moreError}
                    </p>
                  )}
                  {items.length < leadsTotal && (
                    <button
                      type="button"
                      onClick={() => void load(page + 1)}
                      disabled={loadingMore}
                      className="w-full h-9 rounded-xl border border-zinc-200/70 dark:border-zinc-700/60 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60 flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />}
                      {moreError ? 'Повторить' : 'Показать еще'} · {leadsTotal - items.length}
                    </button>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </Modal>
      {historyTarget && <LeadCommentsModal target={historyTarget} onClose={() => setHistoryTarget(null)} />}
    </>
  );
}

function SummaryTile({ label, value, hint }: { label: string; value: number | null; hint: string }) {
  return (
    <div title={hint} className="p-3 rounded-2xl bg-zinc-100/60 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-700/40 min-w-0">
      <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 truncate">{label}</p>
      <p className="text-lg sm:text-xl font-black tabular-nums text-zinc-900 dark:text-zinc-100">{value ?? '—'}</p>
    </div>
  );
}

export function ViewToggle({ view, onChange }: { view: 'chart' | 'table'; onChange: (v: 'chart' | 'table') => void }) {
  return (
    <div className="inline-flex p-0.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-800/60 border border-zinc-200/60 dark:border-zinc-700/40" role="group" aria-label="Вид">
      {(
        [
          { id: 'chart', label: 'График' },
          { id: 'table', label: 'Таблица' },
        ] as const
      ).map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={view === v.id}
          onClick={() => onChange(v.id)}
          className={cn(
            'tap-target relative h-7 px-2.5 rounded-[10px] text-[11px] font-semibold transition-colors',
            view === v.id
              ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm'
              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
          )}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

function StatusPill({ status }: { status: string | null }) {
  if (!status) return <span className="text-[11px] text-zinc-500 dark:text-zinc-400">—</span>;
  const opt = STATUS_OPTION.get(status);
  return (
    <span className={cn('inline-flex items-center h-5 px-1.5 rounded-md border text-[11px] font-semibold whitespace-nowrap', opt?.colorClass || 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-300 border-zinc-500/30')}>
      {status}
    </span>
  );
}

function LeadRow({ lead, highlight, onOpen }: { lead: StatusLeadItem; highlight: string | null; onOpen: () => void }) {
  return (
    <li className="p-3 rounded-2xl bg-white/60 dark:bg-zinc-900/40 border border-zinc-200/60 dark:border-zinc-800/60 space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={onOpen}
          className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400 truncate max-w-full text-left"
          title="Открыть историю лида"
        >
          {lead.client_name}
        </button>
        <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">{formatPhoneDisplay(lead.phone, lead.country_code)}</span>
        <span className="ml-auto flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
          сейчас <StatusPill status={lead.status} />
        </span>
      </div>
      <ol className="flex flex-wrap gap-1.5">
        {lead.changes.map((c, i) => (
          <li
            key={`${c.at}-${i}`}
            className={cn(
              'inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[11px] border',
              highlight && c.to === highlight
                ? 'bg-blue-500/10 border-blue-500/30 text-zinc-900 dark:text-zinc-100'
                : 'bg-zinc-100/70 dark:bg-zinc-800/50 border-zinc-200/60 dark:border-zinc-700/40 text-zinc-700 dark:text-zinc-300'
            )}
          >
            <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{shortDateTime(c.at)}</span>
            {c.created ? (
              <span>
                создан: <span className="font-semibold">{c.to}</span>
              </span>
            ) : (
              <>
                <span>{c.from || '—'}</span>
                <ArrowRight className="w-3 h-3 text-zinc-500 dark:text-zinc-400" strokeWidth={2} aria-label="в" />
                <span className="font-semibold">{c.to || '—'}</span>
              </>
            )}
          </li>
        ))}
      </ol>
    </li>
  );
}
