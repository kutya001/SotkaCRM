'use client';

import * as React from 'react';
import { CalendarClock, Hourglass, PauseCircle, PhoneCall } from 'lucide-react';
import { formatDateTime } from '@/lib/utils/format';
import { bishkekDayBounds } from '@/lib/leads/stats';
import { cn } from '@/lib/utils/cn';

interface LeadNextStepProps {
  status: string;
  meeting_at?: string | null;
  next_contact_at?: string | null;
  trial_until?: string | null;
  postponed_until?: string | null;
  /** Одной строкой (таблица): пометка «сегодня» / «просрочено» не уходит на вторую строку */
  singleLine?: boolean;
}

export type NextStepState = 'overdue' | 'today' | 'future';

/** Срок шага по Бишкеку: просрочен, сегодня или позже */
export function nextStepState(iso: string, now: Date = new Date()): NextStepState {
  const t = Date.parse(iso);
  if (t < now.getTime()) return 'overdue';
  return t < bishkekDayBounds(now).end ? 'today' : 'future';
}

const STATE_CLASS: Record<NextStepState, string> = {
  overdue: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  today: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  future: 'bg-zinc-100 dark:bg-zinc-800/60 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700',
};

const STATE_LABEL: Record<NextStepState, string> = {
  overdue: 'просрочено',
  today: 'сегодня',
  future: '',
};

/** Шаг по статусу: значок, подпись и дата */
const STEP_META: Record<string, { icon: typeof CalendarClock; label: string; prefix: string }> = {
  Встреча: { icon: CalendarClock, label: 'Встреча', prefix: '' },
  Перезвонить: { icon: PhoneCall, label: 'Перезвонить', prefix: '' },
  Отложен: { icon: PauseCircle, label: 'Вернуться к клиенту', prefix: '' },
  'Пробный период': { icon: Hourglass, label: 'Пробный период до', prefix: 'до ' },
};

/**
 * Следующий шаг по лиду: встреча («Встреча»), звонок («Перезвонить»), возврат к клиенту («Отложен») или
 * окончание пробного периода («Пробный период») с датой. Сегодня — янтарная метка, просрочено — розовая. Для других статусов — «—».
 */
export function LeadNextStep({ status, meeting_at, next_contact_at, trial_until, postponed_until, singleLine }: LeadNextStepProps) {
  const meta = STEP_META[status];
  const iso =
    status === 'Встреча'
      ? meeting_at
      : status === 'Перезвонить'
      ? next_contact_at
      : status === 'Отложен'
      ? postponed_until
      : status === 'Пробный период'
      ? trial_until
      : null;
  if (!meta || !iso) return <span className="text-zinc-500 dark:text-zinc-400">—</span>;
  const state = nextStepState(iso);
  const Icon = meta.icon;
  const note = STATE_LABEL[state];
  return (
    <span
      className={cn(
        // В карточках переносится: дата не обрезается, пометка уходит на вторую строку; в таблице — одна строка
        'inline-flex items-center gap-x-1.5 gap-y-0.5 max-w-full px-2 py-0.5 rounded-lg border text-[11px] font-semibold',
        singleLine ? 'flex-nowrap whitespace-nowrap' : 'flex-wrap',
        STATE_CLASS[state]
      )}
      title={`${meta.label}: ${formatDateTime(iso)}${note ? ` — ${note}` : ''}`}
    >
      <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
      {/* «ДД.ММ.ГГГГ - чч:мм» без секунд */}
      <span className="tabular-nums whitespace-nowrap">
        {meta.prefix}
        {formatDateTime(iso).slice(0, 18)}
      </span>
      {note && <span className="whitespace-nowrap">· {note}</span>}
    </span>
  );
}
