'use client';

import * as React from 'react';
import { badgeLabel } from '@/lib/dashboard/today';

interface NavBadgeProps {
  count?: number;
  /** inline — справа от названия, corner — в углу значка раздела */
  variant?: 'inline' | 'corner';
  className?: string;
}

/**
 * Число дел раздела в меню (лиды на сегодня и новые, подключения на подтверждение, задачи на сегодня) —
 * из TodayCountersProvider. Ноль не показывается.
 */
export function NavBadge({ count, variant = 'inline', className = '' }: NavBadgeProps) {
  if (!count || count <= 0) return null;
  const position = variant === 'corner' ? 'absolute -top-1.5 -right-2 ring-2 ring-white dark:ring-zinc-900' : 'ml-auto';
  return (
    <span
      className={`${position} min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-[18px] text-center tabular-nums ${className}`}
      aria-label={`Ждут действия: ${count}`}
      title={`Ждут действия: ${count}`}
    >
      {badgeLabel(count)}
    </span>
  );
}
