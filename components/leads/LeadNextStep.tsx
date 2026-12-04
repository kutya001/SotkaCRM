'use client';

import * as React from 'react';
import { CalendarClock, Hourglass, PauseCircle, PhoneCall } from 'lucide-react';
import { formatDateTime } from '@/lib/utils/format';
import {
  NEXT_STEP_LABEL,
  nextStepIso,
  nextStepState,
  nextStepSummary,
  overdueSpan,
  type NextStepRow,
  type NextStepState,
} from '@/lib/leads/next-step';
import { cn } from '@/lib/utils/cn';

interface LeadNextStepProps extends NextStepRow {
  /** Одной строкой (таблица): пометка «сегодня» / «просрочено» не уходит на вторую строку */
  singleLine?: boolean;
}

const STATE_CLASS: Record<NextStepState, string> = {
  overdue: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  today: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  future: 'bg-zinc-100 dark:bg-zinc-800/60 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700',
};

/** Цвет текста срока в строке списка на телефоне */
const STATE_TEXT_CLASS: Record<NextStepState, string> = {
  overdue: 'text-rose-700 dark:text-rose-300',
  today: 'text-amber-700 dark:text-amber-300',
  future: 'text-zinc-700 dark:text-zinc-300',
};

const STEP_ICON: Record<string, typeof CalendarClock> = {
  Встреча: CalendarClock,
  Перезвонить: PhoneCall,
  Отложен: PauseCircle,
  'Пробный период': Hourglass,
};

/**
 * Следующий шаг по лиду: встреча («Встреча»), звонок («Перезвонить»), возврат к клиенту («Отложен») или
 * окончание пробного периода («Пробный период») с датой. Сегодня — янтарная метка, просрочено — розовая
 * (с тем, на сколько). Для других статусов — «—».
 */
export function LeadNextStep({ singleLine, ...row }: LeadNextStepProps) {
  const iso = nextStepIso(row);
  const label = NEXT_STEP_LABEL[row.status];
  if (!label || !iso) return <span className="text-zinc-500 dark:text-zinc-400">—</span>;
  const state = nextStepState(iso);
  const Icon = STEP_ICON[row.status] || CalendarClock;
  const note = state === 'overdue' ? `просрочено ${overdueSpan(Date.parse(iso))}` : state === 'today' ? 'сегодня' : '';
  const prefix = row.status === 'Пробный период' ? 'до ' : '';
  return (
    <span
      className={cn(
        // В карточках переносится: дата не обрезается, пометка уходит на вторую строку; в таблице — одна строка
        'inline-flex items-center gap-x-1.5 gap-y-0.5 max-w-full px-2 py-0.5 rounded-lg border text-[11px] font-semibold',
        singleLine ? 'flex-nowrap whitespace-nowrap' : 'flex-wrap',
        STATE_CLASS[state]
      )}
      title={`${label}: ${formatDateTime(iso)}${note ? ` — ${note}` : ''}`}
    >
      <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
      {/* «ДД.ММ.ГГГГ - чч:мм» без секунд */}
      <span className="tabular-nums whitespace-nowrap">
        {prefix}
        {formatDateTime(iso).slice(0, 18)}
      </span>
      {note && <span className="whitespace-nowrap">· {note}</span>}
    </span>
  );
}

/** Срок шага одной строкой для списка на телефоне: «Встреча сегодня 15:00», «Звонок: просрочено 2 дн.» */
export function LeadNextStepInline({ className, ...row }: NextStepRow & { className?: string }) {
  const summary = nextStepSummary(row);
  if (!summary) return null;
  const Icon = STEP_ICON[row.status] || CalendarClock;
  return (
    <span className={cn('inline-flex items-center gap-1 font-semibold whitespace-nowrap', STATE_TEXT_CLASS[summary.state], className)}>
      <Icon className="w-3 h-3 flex-shrink-0" strokeWidth={2} />
      <span className="tabular-nums">{summary.text}</span>
    </span>
  );
}
