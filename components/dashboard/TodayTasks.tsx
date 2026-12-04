'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, BellRing, Banknote, CalendarCheck, Link2, ListTodo, UserPlus } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { useTodayCounters } from '@/components/dashboard/TodayCountersProvider';
import { hasTodayWork, todayItems, type TodayItem, type TodayItemKey } from '@/lib/dashboard/today';
import { formatMoney } from '@/lib/utils/money';

const ICONS: Record<TodayItemKey, React.ElementType> = {
  leads_due: BellRing,
  connections_pending: Link2,
  tasks_due: ListTodo,
  leads_new: UserPlus,
  payroll_to_pay: Banknote,
};

const TONES: Record<TodayItem['tone'], { box: string; icon: string; value: string }> = {
  blue: {
    box: 'bg-blue-500/5 dark:bg-blue-500/10 border-blue-500/20 hover:border-blue-500/40',
    icon: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
    value: 'text-blue-700 dark:text-blue-300',
  },
  emerald: {
    box: 'bg-emerald-500/5 dark:bg-emerald-500/10 border-emerald-500/20 hover:border-emerald-500/40',
    icon: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    value: 'text-emerald-700 dark:text-emerald-300',
  },
  rose: {
    box: 'bg-rose-500/5 dark:bg-rose-500/10 border-rose-500/20 hover:border-rose-500/40',
    icon: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
    value: 'text-rose-700 dark:text-rose-300',
  },
  purple: {
    box: 'bg-purple-500/5 dark:bg-purple-500/10 border-purple-500/20 hover:border-purple-500/40',
    icon: 'bg-purple-500/15 text-purple-600 dark:text-purple-400',
    value: 'text-purple-700 dark:text-purple-300',
  },
  amber: {
    box: 'bg-amber-500/5 dark:bg-amber-500/10 border-amber-500/20 hover:border-amber-500/40',
    icon: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
    value: 'text-amber-700 dark:text-amber-300',
  },
};

/**
 * «Мои дела на сегодня» на главной: что ждет действия сотрудника, по правам роли, со ссылками на нужные
 * вкладки модулей. Те же числа — в меню (TodayCountersProvider).
 */
export function TodayTasks() {
  const { data, status } = useTodayCounters();
  const items = React.useMemo(() => todayItems(data), [data]);

  // Роли нечего показать (нет ни одного модуля с делами) — блока нет
  if (status !== 'loading' && data && items.length === 0) return null;
  if (status === 'error' && !data) {
    return (
      <section className="p-4 sm:p-5 rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm">
        <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
          <CalendarCheck className="w-4 h-4 text-blue-500" strokeWidth={2} />
          Мои дела на сегодня
        </h2>
        <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">Не удалось загрузить дела на сегодня. Обновите страницу.</p>
      </section>
    );
  }

  const loading = status === 'loading' && !data;
  const allDone = !loading && !hasTodayWork(items);

  return (
    <section
      data-tour="dashboard-today"
      aria-busy={loading}
      className="p-4 sm:p-5 rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <CalendarCheck className="w-4 h-4 text-blue-500 flex-shrink-0" strokeWidth={2} />
            <span>Мои дела на сегодня</span>
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            {allDone ? 'Срочных дел нет — можно заняться новыми лидами и продавцами.' : 'Нажмите на карточку — откроется нужная вкладка.'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3">
        {loading
          ? Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="p-3.5 rounded-2xl border border-zinc-200/60 dark:border-zinc-800/60 space-y-2">
                <Skeleton className="block h-3 w-24 max-w-full" />
                <Skeleton className="block h-6 w-10" />
                <Skeleton className="block h-2.5 w-32 max-w-full" />
              </div>
            ))
          : items.map((item) => <TodayCard key={item.key} item={item} />)}
      </div>
    </section>
  );
}

function TodayCard({ item }: { item: TodayItem }) {
  const tone = TONES[item.tone];
  const Icon = ICONS[item.key];
  const isPayroll = item.key === 'payroll_to_pay';
  const value =
    item.count === null
      ? '—'
      : isPayroll
        ? item.amount === null || item.amount === undefined
          ? '—'
          : formatMoney(item.amount)
        : String(item.count);

  return (
    <Link
      href={item.href}
      className={`group p-3.5 rounded-2xl border transition-colors flex flex-col gap-1 min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${tone.box}`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 leading-tight line-clamp-2">{item.title}</span>
        <span className={`w-7 h-7 rounded-xl flex items-center justify-center flex-shrink-0 ${tone.icon}`}>
          <Icon className="w-4 h-4" strokeWidth={1.75} />
        </span>
      </span>
      <span className={`text-xl sm:text-2xl font-bold tabular-nums leading-tight truncate ${tone.value}`}>{value}</span>
      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug line-clamp-2">{item.hint}</span>
      <span className="mt-auto pt-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 flex items-center gap-1">
        Открыть
        <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" strokeWidth={2} />
      </span>
    </Link>
  );
}
