'use client';

import * as React from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import {
  UserCheck,
  Store,
  Banknote,
  Percent,
  CheckCircle2,
  Clock,
  Ban,
  Users,
  PhoneOff,
  CalendarClock,
  PhoneCall,
  Hourglass,
  PauseCircle,
  CalendarRange,
  Download,
  Loader2,
  Wallet,
  MinusCircle,
  Trophy,
} from 'lucide-react';
import { api, type AnalyticsEmployeeRow } from '@/lib/api/client';
import { useUser } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/ui/Toast';
import { Skeleton, StatValue, type LoadStatus } from '@/components/ui/Skeleton';
import { Input } from '@/components/ui/Field';
import { EmployeeBadge } from '@/components/ui/EmployeeBadge';
import { StatusDynamicsSection } from '@/components/analytics/StatusDynamicsSection';
import { formatMoney } from '@/lib/utils/money';
import { todayISODate } from '@/lib/utils/format';
import { EMPTY_LEAD_STATUS_COUNTS, type CancelReasonCount, type LeadStatusCounts } from '@/lib/leads/stats';
import {
  ANALYTICS_PRESETS,
  DEFAULT_ANALYTICS_PRESET,
  periodLabel,
  periodQuery,
  presetDates,
  validatePeriod,
  type AnalyticsPreset,
  type PeriodDates,
} from '@/lib/analytics/period';

/** Этапы воронки на странице: статус, счетчик, подпись и цвет */
const FUNNEL_TILES: {
  key: keyof LeadStatusCounts;
  label: string;
  hint: string;
  icon: React.ElementType;
  tone: string;
}[] = [
  { key: 'open', label: 'Открыт', hint: 'Новые обращения', icon: Clock, tone: 'blue' },
  { key: 'noAnswer', label: 'Нет ответа', hint: 'Не вышли на связь', icon: PhoneOff, tone: 'zinc' },
  { key: 'processed', label: 'Обработан', hint: 'Взят в контакт', icon: UserCheck, tone: 'purple' },
  { key: 'assigned', label: 'Назначен', hint: 'Передан консультанту', icon: Users, tone: 'amber' },
  { key: 'meeting', label: 'Встреча', hint: 'Записан на выезд', icon: CalendarClock, tone: 'sky' },
  { key: 'callback', label: 'Перезвонить', hint: 'Думает, есть дата', icon: PhoneCall, tone: 'orange' },
  { key: 'postponed', label: 'Отложен', hint: 'Вернуться позже', icon: PauseCircle, tone: 'teal' },
  { key: 'trial', label: 'Пробный период', hint: 'На пробном тарифе, не оплатил', icon: Hourglass, tone: 'indigo' },
  { key: 'signed', label: 'Подписан', hint: 'Привязан к продавцу', icon: CheckCircle2, tone: 'emerald' },
  { key: 'cancelled', label: 'Отмена', hint: 'Отказ клиента', icon: Ban, tone: 'rose' },
];

const TILE_TONE: Record<string, { box: string; head: string; value: string }> = {
  blue: { box: 'bg-blue-500/5 dark:bg-blue-500/10 border-blue-500/20', head: 'text-blue-600 dark:text-blue-400', value: 'text-blue-700 dark:text-blue-300' },
  zinc: { box: 'bg-zinc-500/5 dark:bg-zinc-500/10 border-zinc-500/20', head: 'text-zinc-600 dark:text-zinc-400', value: 'text-zinc-700 dark:text-zinc-300' },
  purple: { box: 'bg-purple-500/5 dark:bg-purple-500/10 border-purple-500/20', head: 'text-purple-600 dark:text-purple-400', value: 'text-purple-700 dark:text-purple-300' },
  amber: { box: 'bg-amber-500/5 dark:bg-amber-500/10 border-amber-500/20', head: 'text-amber-600 dark:text-amber-400', value: 'text-amber-700 dark:text-amber-300' },
  sky: { box: 'bg-sky-500/5 dark:bg-sky-500/10 border-sky-500/20', head: 'text-sky-600 dark:text-sky-400', value: 'text-sky-700 dark:text-sky-300' },
  indigo: { box: 'bg-indigo-500/5 dark:bg-indigo-500/10 border-indigo-500/20', head: 'text-indigo-600 dark:text-indigo-400', value: 'text-indigo-700 dark:text-indigo-300' },
  teal: { box: 'bg-teal-500/5 dark:bg-teal-500/10 border-teal-500/20', head: 'text-teal-600 dark:text-teal-400', value: 'text-teal-700 dark:text-teal-300' },
  orange: { box: 'bg-orange-500/5 dark:bg-orange-500/10 border-orange-500/20', head: 'text-orange-600 dark:text-orange-400', value: 'text-orange-700 dark:text-orange-300' },
  emerald: { box: 'bg-emerald-500/5 dark:bg-emerald-500/10 border-emerald-500/20', head: 'text-emerald-600 dark:text-emerald-400', value: 'text-emerald-700 dark:text-emerald-300' },
  rose: { box: 'bg-rose-500/5 dark:bg-rose-500/10 border-rose-500/20', head: 'text-rose-600 dark:text-rose-400', value: 'text-rose-700 dark:text-rose-300' },
};

const ISLAND = 'rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm';

export default function AnalyticsPage() {
  const { showToast } = useToast();
  const user = useUser();
  const { role: userRole, userName, userLogin } = user;
  const canExport = user.can('analytics.export');
  const canEmployees = user.can('analytics.employees');

  // Период: по умолчанию — текущий месяц по Бишкеку
  const [preset, setPreset] = React.useState<AnalyticsPreset>(DEFAULT_ANALYTICS_PRESET);
  const [custom, setCustom] = React.useState<PeriodDates>(() => presetDates(DEFAULT_ANALYTICS_PRESET, todayISODate()));
  const period = React.useMemo<PeriodDates>(
    () => (preset === 'custom' ? custom : presetDates(preset, todayISODate())),
    [preset, custom]
  );
  const periodError = validatePeriod(period);
  const label = periodLabel(period);

  // Первая загрузка и смена периода: пока данных нет — заглушки вместо нулей, при ошибке — прочерк
  const [status, setStatus] = React.useState<LoadStatus>('loading');
  const [leadsStats, setLeadsStats] = React.useState<LeadStatusCounts>(EMPTY_LEAD_STATUS_COUNTS);
  const [cancelReasons, setCancelReasons] = React.useState<CancelReasonCount[]>([]);
  const [payoutsStats, setPayoutsStats] = React.useState({
    totalAccrued: 0,
    totalPaid: 0,
    totalAdvances: 0,
    totalDeductions: 0,
    transactionsCount: 0,
  });
  const [sellersStats, setSellersStats] = React.useState({ total: 0, active: 0, pending: 0, totalBalance: 0 });

  const [employeesStatus, setEmployeesStatus] = React.useState<LoadStatus>('loading');
  const [employees, setEmployees] = React.useState<AnalyticsEmployeeRow[]>([]);
  const [isExporting, setIsExporting] = React.useState(false);

  // Ответы старого периода не перезаписывают новый
  const seqRef = React.useRef(0);
  const query = periodQuery(period);
  const queryKey = `${query.startDate || ''}|${query.endDate || ''}`;

  React.useEffect(() => {
    if (periodError) return;
    const seq = ++seqRef.current;
    setStatus('loading');
    if (canEmployees) setEmployeesStatus('loading');

    void (async () => {
      try {
        const summaryData = await api.analytics.getSummary(query.startDate, query.endDate);
        if (seq !== seqRef.current) return;
        if (!summaryData) throw new Error('Сервер не вернул сводку');
        setLeadsStats({ ...EMPTY_LEAD_STATUS_COUNTS, ...(summaryData.leads || {}) });
        setCancelReasons(Array.isArray(summaryData.cancelReasons) ? summaryData.cancelReasons : []);
        if (summaryData.payouts) setPayoutsStats(summaryData.payouts);
        if (summaryData.sellers) setSellersStats(summaryData.sellers);
        setStatus('ready');
      } catch (err: any) {
        if (seq !== seqRef.current) return;
        console.error('Ошибка загрузки аналитики:', err);
        setStatus('error');
        showToast(`Не удалось загрузить аналитику${err?.message ? `: ${err.message}` : ''}`, 'error');
      }
    })();

    if (canEmployees) {
      void (async () => {
        try {
          const res = await api.analytics.getEmployees(query.startDate, query.endDate);
          if (seq !== seqRef.current) return;
          setEmployees(res?.leaderboard || []);
          setEmployeesStatus('ready');
        } catch (err) {
          if (seq !== seqRef.current) return;
          console.error('Ошибка загрузки разреза по сотрудникам:', err);
          setEmployeesStatus('error');
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, periodError, canEmployees, showToast]);

  const handleExport = async () => {
    if (periodError) return;
    setIsExporting(true);
    try {
      await api.analytics.exportData(query.startDate, query.endDate);
      showToast(`Выгрузка лидов ${label} готова`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Не удалось выгрузить лиды', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  // Конверсия лидов, созданных за период: сколько из них уже подписано
  const conversionRate = leadsStats.total > 0 ? Math.round((leadsStats.signed / leadsStats.total) * 1000) / 10 : 0;

  return (
    <AppLayout userRole={userRole} userName={userName} userLogin={userLogin}>
      <div className="space-y-6" aria-busy={status === 'loading'}>
        {/* 0. Период и выгрузка */}
        <section data-tour="analytics-period" className={`p-3 sm:p-4 ${ISLAND} space-y-3`}>
          <div className="flex flex-col lg:flex-row lg:items-center gap-3 lg:justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarRange className="w-4 h-4 text-blue-500 flex-shrink-0" strokeWidth={2} />
              <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Период:</span>
              <span className="text-xs text-zinc-900 dark:text-zinc-100 font-semibold tabular-nums truncate">{label}</span>
            </div>
            {canExport && (
              <button
                type="button"
                data-tour="analytics-export"
                onClick={handleExport}
                disabled={isExporting || Boolean(periodError)}
                className="h-9 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed self-start lg:self-auto"
                title="Лиды, созданные за период, в файл CSV для Excel"
              >
                {isExporting ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} /> : <Download className="w-4 h-4" strokeWidth={1.75} />}
                Выгрузить лиды
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Период">
            {ANALYTICS_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  if (p.id === 'custom' && preset !== 'custom') setCustom(period);
                  setPreset(p.id);
                }}
                aria-pressed={preset === p.id}
                className={`tap-target relative h-8 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                  preset === p.id
                    ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-white dark:text-zinc-900 dark:border-white'
                    : 'bg-zinc-100/70 dark:bg-zinc-800/50 text-zinc-700 dark:text-zinc-300 border-zinc-200/60 dark:border-zinc-700/40 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                С
                <Input
                  type="date"
                  size="sm"
                  value={custom.fromDate || ''}
                  max={custom.toDate || undefined}
                  onChange={(e) => setCustom((c) => ({ ...c, fromDate: e.target.value || null }))}
                  className="w-40"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                По
                <Input
                  type="date"
                  size="sm"
                  value={custom.toDate || ''}
                  min={custom.fromDate || undefined}
                  onChange={(e) => setCustom((c) => ({ ...c, toDate: e.target.value || null }))}
                  className="w-40"
                />
              </label>
              {periodError && <p className="text-xs text-rose-600 dark:text-rose-400 pb-2">{periodError}</p>}
            </div>
          )}
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Лиды — созданные за период, с их текущим статусом. Начисления и выплаты — по дате операции. Продавцы — на сегодня.
          </p>
        </section>

        {/* 1. Главные показатели */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          <MetricTile
            title="Конверсия лидов"
            icon={Percent}
            tone="text-blue-600 dark:text-blue-400 bg-blue-500/10"
            className="col-span-2 lg:col-span-1"
            value={<StatValue status={status} skeletonClassName="w-16">{conversionRate}%</StatValue>}
            note={
              <>
                <StatValue status={status} skeletonClassName="w-5">{leadsStats.signed}</StatValue> подписано из{' '}
                <StatValue status={status} skeletonClassName="w-5">{leadsStats.total}</StatValue> лидов за период
              </>
            }
          />
          <MetricTile
            title="Продавцы"
            icon={Store}
            tone="text-purple-600 dark:text-purple-400 bg-purple-500/10"
            value={<StatValue status={status}>{sellersStats.active}</StatValue>}
            note={
              <>
                активных из <StatValue status={status} skeletonClassName="w-5">{sellersStats.total}</StatValue> — на сегодня, из Sotka
              </>
            }
          />
          <MetricTile
            title="Начислено"
            icon={Banknote}
            tone="text-emerald-600 dark:text-emerald-400 bg-emerald-500/10"
            value={<StatValue status={status} skeletonClassName="w-24">{formatMoney(payoutsStats.totalAccrued)}</StatValue>}
            note={
              <>
                Оклад, бонусы и сопровождение • операций:{' '}
                <StatValue status={status} skeletonClassName="w-5">{payoutsStats.transactionsCount}</StatValue>
              </>
            }
          />
          <MetricTile
            title="Выплачено"
            icon={Wallet}
            tone="text-sky-600 dark:text-sky-400 bg-sky-500/10"
            value={<StatValue status={status} skeletonClassName="w-24">{formatMoney(payoutsStats.totalPaid)}</StatValue>}
            note={
              <>
                ЗП и авансы • в т.ч. аванс:{' '}
                <StatValue status={status} skeletonClassName="w-14">{formatMoney(payoutsStats.totalAdvances)}</StatValue>
              </>
            }
          />
          <MetricTile
            title="Удержано"
            icon={MinusCircle}
            tone="text-rose-600 dark:text-rose-400 bg-rose-500/10"
            value={<StatValue status={status} skeletonClassName="w-24">{formatMoney(payoutsStats.totalDeductions)}</StatValue>}
            note="Штрафы и удержания из начислений"
          />
        </div>

        {/* 2. Воронка: лиды, созданные за период, по текущему статусу */}
        <div className={`p-4 sm:p-6 ${ISLAND} space-y-4`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">Этапы воронки</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Лиды, созданные {label === 'за все время' ? 'за все время' : `в периоде ${label}`}, — где они сейчас
              </p>
            </div>
            <div className="flex-shrink-0 text-xs text-blue-600 dark:text-blue-400 font-semibold bg-blue-500/10 px-3 py-1 rounded-xl">
              Конверсия <StatValue status={status} skeletonClassName="w-8">{conversionRate}%</StatValue>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {FUNNEL_TILES.map(({ key, label: tileLabel, hint, icon: Icon, tone }) => {
              const t = TILE_TONE[tone];
              return (
                <div key={key} className={`p-3.5 sm:p-4 rounded-2xl border space-y-1 ${t.box}`}>
                  <div className={`flex items-center gap-1.5 text-xs font-semibold ${t.head}`}>
                    <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} />
                    <span className="truncate">{tileLabel}</span>
                  </div>
                  <p className={`text-xl font-black tabular-nums ${t.value}`}>
                    <StatValue status={status} skeletonClassName="w-8">{leadsStats[key]}</StatValue>
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Динамика статусов: смены по дням, по сотрудникам и по лидам */}
        <StatusDynamicsSection period={period} periodError={periodError} island={ISLAND} />

        {/* 4. Разрез по сотрудникам */}
        {canEmployees && (
          <div data-tour="analytics-employees" className={`p-4 sm:p-6 ${ISLAND} space-y-4`}>
            <div>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" strokeWidth={2} />
                По консультантам
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Подключения — подтвержденные за период (участнику подключение засчитывается целиком). Лиды — назначенные консультанту и созданные за период.
              </p>
            </div>
            {employeesStatus === 'loading' ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }, (_, i) => (
                  <Skeleton key={i} className="block h-9 w-full rounded-xl" />
                ))}
              </div>
            ) : employeesStatus === 'error' ? (
              <p className="text-xs text-rose-600 dark:text-rose-400">Не удалось загрузить показатели консультантов</p>
            ) : employees.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Активных консультантов нет</p>
            ) : (
              <div className="overflow-x-auto -mx-1 px-1">
                <table className="w-full text-xs min-w-[520px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      <th className="py-2 pr-3 font-semibold">Консультант</th>
                      <th className="py-2 px-3 font-semibold text-right">Подключения</th>
                      <th className="py-2 px-3 font-semibold text-right">Лиды</th>
                      <th className="py-2 px-3 font-semibold text-right">Подписано</th>
                      <th className="py-2 pl-3 font-semibold text-right">Конверсия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-zinc-800/60">
                    {employees.map((e) => (
                      <tr key={e.employee_id}>
                        <td className="py-2 pr-3 max-w-[220px]">
                          <EmployeeBadge name={e.name} userId={e.employee_id} color={e.color} size="sm" />
                        </td>
                        <td className="py-2 px-3 text-right font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{e.connections}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-zinc-700 dark:text-zinc-300">{e.total_leads}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-zinc-700 dark:text-zinc-300">{e.signed_leads}</td>
                        <td className="py-2 pl-3 text-right tabular-nums text-zinc-700 dark:text-zinc-300">{e.conversion_rate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 5. Причины отмены: где теряются лиды — качество рекламы или продажа */}
        <div className={`p-4 sm:p-6 ${ISLAND} space-y-4`}>
          <div>
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">Причины отмены</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Отменено из лидов периода: <StatValue status={status} skeletonClassName="w-5">{leadsStats.cancelled}</StatValue>. «Не целевой» и «Не отвечает» — о качестве заявок, «Дорого» и «Уже есть программа» — о продаже.
            </p>
          </div>
          {status === 'loading' ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="block h-3 w-40 max-w-full" />
                  <Skeleton className="block h-2 w-full rounded-full" />
                </div>
              ))}
            </div>
          ) : status === 'error' ? (
            <p className="text-xs text-rose-600 dark:text-rose-400">Не удалось загрузить причины отмены</p>
          ) : cancelReasons.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Среди лидов периода отмен нет</p>
          ) : (
            <div className="space-y-2.5">
              {cancelReasons.map((r) => {
                const percent = leadsStats.cancelled > 0 ? Math.round((r.count / leadsStats.cancelled) * 100) : 0;
                return (
                  <div key={r.code} className="space-y-1">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">{r.label}</span>
                      <span className="font-mono text-zinc-500 dark:text-zinc-400">
                        {r.count} · {percent}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${r.code === 'unknown' ? 'bg-zinc-400' : 'bg-rose-500'}`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}

function MetricTile({
  title,
  icon: Icon,
  tone,
  value,
  note,
  className = '',
}: {
  title: string;
  icon: React.ElementType;
  tone: string;
  value: React.ReactNode;
  note: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`p-4 sm:p-5 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm space-y-2 min-w-0 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">{title}</span>
        <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${tone}`}>
          <Icon className="w-4 h-4" strokeWidth={2} />
        </div>
      </div>
      <p className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-zinc-100 tabular-nums truncate">{value}</p>
      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">{note}</p>
    </div>
  );
}
