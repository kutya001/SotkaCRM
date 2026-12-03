'use client';

import * as React from 'react';
import Link from 'next/link';
import { Users, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api/client';
import { PIPELINE_STATUS_OPTIONS } from '@/components/ui/DataJournal';
import { EmployeeColorDot } from '@/components/ui/EmployeeBadge';
import { leadMatrixHref, type LeadStatusMatrix as Matrix } from '@/lib/leads/matrix';
import { cn } from '@/lib/utils/cn';

/** Насыщенность ячейки по доле от максимума в таблице: чем больше лидов, тем заметнее */
function cellTint(value: number, max: number): React.CSSProperties | undefined {
  if (value <= 0 || max <= 0) return undefined;
  const alpha = 0.06 + 0.24 * (value / max);
  return { backgroundColor: `rgba(59, 130, 246, ${alpha.toFixed(3)})` };
}

const CELL = 'px-2 py-2.5 text-center tabular-nums border-b border-r border-zinc-200/80 dark:border-zinc-800';
const HEAD = 'px-2 py-2.5 border-b border-r border-zinc-200 dark:border-zinc-700/80 bg-zinc-50 dark:bg-zinc-800 font-semibold';

/**
 * Главная, администратор: сколько лидов у каждого сотрудника и на каких статусах.
 * Строки — сотрудники, столбцы — статусы воронки; число открывает «Лиды» с этим фильтром.
 */
export function LeadStatusMatrix() {
  const [matrix, setMatrix] = React.useState<Matrix | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [showEmpty, setShowEmpty] = React.useState(false);

  const load = React.useCallback(async (bypassCache = false) => {
    setLoading(true);
    setError(null);
    try {
      setMatrix(await api.dashboard.getLeadMatrix({ bypassCache }));
    } catch (err: any) {
      setError(err?.message || 'Не удалось загрузить сводку');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const emptyRows = matrix?.rows.filter((r) => r.total === 0).length || 0;
  const rows = (matrix?.rows || []).filter((r) => showEmpty || r.total > 0);
  const max = Math.max(0, ...rows.flatMap((r) => Object.values(r.counts)));
  const options = new Map(PIPELINE_STATUS_OPTIONS.map((o) => [o.value, o]));

  return (
    <section data-tour="dashboard-lead-matrix" className="p-4 sm:p-6 rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-500" strokeWidth={2} />
            <span>Лиды по сотрудникам и статусам</span>
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            {matrix ? `Всего лидов: ${matrix.total}, в работе: ${matrix.in_work}. Нажмите на число, чтобы открыть эти лиды` : 'Сколько лидов у каждого сотрудника и на каком этапе'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {emptyRows > 0 && (
            <button
              type="button"
              onClick={() => setShowEmpty((v) => !v)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              {showEmpty ? 'Скрыть без лидов' : `Без лидов: ${emptyRows}`}
            </button>
          )}
          <button
            type="button"
            onClick={() => load(true)}
            disabled={loading}
            title="Обновить"
            aria-label="Обновить сводку"
            className="w-8 h-8 inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-50"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} strokeWidth={2} />
          </button>
        </div>
      </div>

      {error ? (
        <p className="text-xs text-rose-600 dark:text-rose-400 py-4 text-center">{error}</p>
      ) : !matrix ? (
        <div className="h-40 rounded-2xl bg-zinc-100 dark:bg-zinc-800/60 animate-pulse" />
      ) : rows.length === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400 text-center py-6">Лидов пока нет</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <table className="w-full text-xs text-zinc-800 dark:text-zinc-200 border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={cn(HEAD, 'sticky left-0 z-10 text-left min-w-[128px] max-w-[150px] sm:min-w-[170px] sm:max-w-none text-zinc-600 dark:text-zinc-300')}>Сотрудник</th>
                {matrix.statuses.map((status) => {
                  const opt = options.get(status);
                  const Icon = opt?.icon;
                  return (
                    <th key={status} className={cn(HEAD, 'text-center whitespace-nowrap')}>
                      <span className={cn('inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[11px]', opt?.colorClass)}>
                        {Icon && <Icon className="w-3 h-3" strokeWidth={2} />}
                        {status}
                      </span>
                    </th>
                  );
                })}
                <th className={cn(HEAD, 'text-center whitespace-nowrap text-zinc-600 dark:text-zinc-300')}>В работе</th>
                <th className={cn(HEAD, 'text-center whitespace-nowrap text-zinc-600 dark:text-zinc-300 border-r-0')}>Всего</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.user_id ?? 'unassigned'} className="group bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800">
                  <td className={cn(CELL, 'sticky left-0 z-10 bg-inherit text-left max-w-[150px] sm:max-w-none')}>
                    <span className={cn('inline-flex items-center gap-2 min-w-0', !row.is_active && 'text-zinc-500 dark:text-zinc-400')}>
                      {row.user_id ? (
                        <EmployeeColorDot color={row.color} />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-amber-500 flex-shrink-0" />
                      )}
                      <span className={cn('truncate font-medium', !row.user_id && 'text-amber-700 dark:text-amber-300')}>{row.full_name}</span>
                      {!row.is_active && row.user_id && <span className="text-[11px] text-zinc-500 dark:text-zinc-400">отключен</span>}
                    </span>
                  </td>
                  {matrix.statuses.map((status) => {
                    const value = row.counts[status] || 0;
                    return (
                      <td key={status} className={CELL} style={cellTint(value, max)}>
                        {value > 0 ? (
                          <Link
                            href={leadMatrixHref(row.user_id, status)}
                            className="block font-semibold text-zinc-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400"
                            title={`${row.full_name}: ${status} — ${value}`}
                          >
                            {value}
                          </Link>
                        ) : (
                          <span className="text-zinc-300 dark:text-zinc-600">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className={cn(CELL, 'font-semibold text-blue-700 dark:text-blue-300')}>{row.in_work || <span className="text-zinc-300 dark:text-zinc-600">—</span>}</td>
                  <td className={cn(CELL, 'border-r-0')}>
                    {row.total > 0 ? (
                      <Link href={leadMatrixHref(row.user_id)} className="font-bold text-zinc-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400">
                        {row.total}
                      </Link>
                    ) : (
                      <span className="text-zinc-300 dark:text-zinc-600">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-zinc-50 dark:bg-zinc-800 font-bold">
                <td className={cn(CELL, 'sticky left-0 z-10 bg-inherit text-left border-b-0')}>Итого</td>
                {matrix.statuses.map((status) => (
                  <td key={status} className={cn(CELL, 'border-b-0')}>
                    {matrix.totals[status] || <span className="text-zinc-300 dark:text-zinc-600 font-normal">—</span>}
                  </td>
                ))}
                <td className={cn(CELL, 'border-b-0 text-blue-700 dark:text-blue-300')}>{matrix.in_work}</td>
                <td className={cn(CELL, 'border-b-0 border-r-0')}>{matrix.total}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
