'use client';

import * as React from 'react';
import type { DynamicsBucket } from '@/lib/analytics/status-dynamics';
import { cn } from '@/lib/utils/cn';

interface DynamicsTableProps {
  buckets: DynamicsBucket[];
  statuses: string[];
  /** Выбранные даты и статус (подсвечены) */
  active?: { from: string | null; to: string | null; status: string | null } | null;
  /** Нажатие на строку (status = null) или на число статуса */
  onPick?: (bucket: DynamicsBucket, status: string | null) => void;
}

/**
 * Таблица к графику динамики: даты (день, неделя, месяц) × новый статус, новые сверху; даты без смен
 * не показываются. Колонки — статусы, в которые были переводы за период.
 */
export function DynamicsTable({ buckets, statuses, active = null, onPick }: DynamicsTableProps) {
  const rows = React.useMemo(() => buckets.filter((b) => b.total > 0).reverse(), [buckets]);
  const columns = React.useMemo(() => statuses.filter((s) => rows.some((b) => (b.counts[s] || 0) > 0)), [statuses, rows]);
  if (rows.length === 0) return <p className="text-xs text-zinc-500 dark:text-zinc-400">За период смен статуса нет</p>;

  const isActive = (b: DynamicsBucket, status: string | null) =>
    active !== null && active.from === b.from && active.to === b.to && active.status === status;

  const cellButton = (b: DynamicsBucket, status: string | null, value: number, strong = false) => {
    if (!onPick || value === 0) {
      return <span className={cn('tabular-nums', value === 0 ? 'text-zinc-500 dark:text-zinc-400' : strong ? 'font-bold' : '')}>{value === 0 ? '·' : value}</span>;
    }
    return (
      <button
        type="button"
        onClick={() => onPick(b, status)}
        aria-pressed={isActive(b, status)}
        className={cn(
          'tap-target relative min-w-[28px] h-6 px-1.5 rounded-md tabular-nums transition-colors',
          strong ? 'font-bold' : 'font-medium',
          isActive(b, status)
            ? 'bg-blue-600 text-white dark:bg-blue-500'
            : 'text-blue-700 dark:text-blue-300 hover:bg-blue-500/10'
        )}
        title={status ? `Лиды, переведенные в «${status}»: ${b.label}` : `Лиды за ${b.label}`}
      >
        {value}
      </button>
    );
  };

  return (
    <div className="overflow-x-auto -mx-1 px-1 max-h-[360px] overflow-y-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-[1] bg-white/95 dark:bg-zinc-900/95 backdrop-blur">
          <tr className="text-left text-[11px] text-zinc-500 dark:text-zinc-400">
            <th className="py-2 pr-3 font-semibold whitespace-nowrap">Даты</th>
            <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Всего</th>
            {columns.map((s) => (
              <th key={s} className="py-2 px-2 font-semibold text-right whitespace-nowrap">
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200/60 dark:divide-zinc-800/60">
          {rows.map((b) => (
            <tr key={b.key}>
              <td className="py-1.5 pr-3 whitespace-nowrap text-zinc-700 dark:text-zinc-300">{b.label}</td>
              <td className="py-1.5 px-2 text-right text-zinc-900 dark:text-zinc-100">{cellButton(b, null, b.total, true)}</td>
              {columns.map((s) => (
                <td key={s} className="py-1.5 px-2 text-right text-zinc-700 dark:text-zinc-300">
                  {cellButton(b, s, b.counts[s] || 0)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
