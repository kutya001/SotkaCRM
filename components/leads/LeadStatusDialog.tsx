'use client';

import * as React from 'react';
import { ArrowRightLeft, CalendarClock, PhoneCall } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormField, Input, Textarea } from '@/components/ui/Field';
import { statusDateField } from '@/lib/leads/status-rules';
import { STATUS_NOTE_MAX_LENGTH, STATUS_QUICK_NOTES, appendQuickNote } from '@/lib/leads/status-comment';
import { cn } from '@/lib/utils/cn';

export interface LeadStatusDialogState {
  /** Новый статус (кроме «Отмена» — у нее свое окно с причиной) */
  status: string;
  leadIds: string[];
  clientName: string;
  /** Перенос даты «Встреча» / «Перезвонить» без смены статуса */
  reschedule: boolean;
  /** Текущая дата (при переносе) */
  initial?: string | null;
  onDone?: () => void;
}

export interface LeadStatusDialogResult {
  /** Дата встречи или следующего контакта в ISO — только для «Встреча» / «Перезвонить» */
  date: string | null;
  /** Комментарий (может быть пустым) */
  comment: string;
}

interface LeadStatusDialogProps {
  state: LeadStatusDialogState | null;
  onClose: () => void;
  onConfirm: (result: LeadStatusDialogResult) => Promise<void>;
}

/** Значение для <input type="datetime-local"> в часовом поясе браузера: «ГГГГ-ММ-ДДTчч:мм» */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function at(daysFromToday: number, hours: number, minutes = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(hours, minutes, 0, 0);
  return d;
}

/** Быстрые варианты даты: для встречи — ближайшие слоты, для звонка — интервалы */
function datePresetsFor(status: string): { label: string; date: Date }[] {
  const now = new Date();
  if (status === 'Встреча') {
    const list = [
      { label: 'Сегодня 16:00', date: at(0, 16) },
      { label: 'Завтра 10:00', date: at(1, 10) },
      { label: 'Завтра 16:00', date: at(1, 16) },
      { label: 'Послезавтра 10:00', date: at(2, 10) },
    ];
    return list.filter((p) => p.date.getTime() > now.getTime());
  }
  const inTwoHours = new Date(now.getTime() + 2 * 3_600_000);
  inTwoHours.setSeconds(0, 0);
  return [
    { label: 'Через 2 часа', date: inTwoHours },
    { label: 'Завтра 10:00', date: at(1, 10) },
    { label: 'Через 3 дня', date: at(3, 10) },
    { label: 'Через неделю', date: at(7, 10) },
  ];
}

const chipClass = (active: boolean) =>
  cn(
    'px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors',
    active
      ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 border-transparent'
      : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
  );

/**
 * Окно смены статуса лида: комментарий (попадает в историю комментариев лида), а для «Встреча» и
 * «Перезвонить» — еще дата с быстрыми вариантами. То же окно переносит дату без смены статуса и
 * работает для нескольких лидов сразу.
 */
export function LeadStatusDialog({ state, onClose, onConfirm }: LeadStatusDialogProps) {
  const [value, setValue] = React.useState('');
  const [comment, setComment] = React.useState('');

  React.useEffect(() => {
    if (!state) return;
    setValue(state.initial ? toLocalInputValue(new Date(state.initial)) : '');
    setComment('');
  }, [state]);

  const status = state?.status || '';
  const dated = Boolean(statusDateField(status));
  const isMeeting = status === 'Встреча';
  const reschedule = Boolean(state?.reschedule);
  const many = (state?.leadIds.length || 0) > 1;
  const datePresets = React.useMemo(() => (dated ? datePresetsFor(status) : []), [dated, status, state]);
  const quickNotes = STATUS_QUICK_NOTES[status] || [];
  const parsed = value ? new Date(value) : null;
  const dateValid = Boolean(parsed && !Number.isNaN(parsed.getTime()));
  const valid = !dated || dateValid;

  const title = isMeeting
    ? reschedule
      ? 'Перенести встречу'
      : many
      ? 'Встреча для выбранных лидов'
      : 'Назначить встречу'
    : status === 'Перезвонить'
    ? reschedule
      ? 'Перенести звонок'
      : 'Когда перезвонить'
    : `Статус «${status}»`;

  const description = reschedule
    ? 'Статус не меняется — только дата. Комментарий сохранится в истории лида.'
    : isMeeting
    ? 'Лид перейдет в статус «Встреча». В списке и канбане будет видно, к кому ехать сегодня.'
    : status === 'Перезвонить'
    ? 'Лид перейдет в статус «Перезвонить». В день звонка он появится во вкладке «На сегодня», просроченные подсветятся.'
    : many
    ? `Выбранные лиды перейдут в статус «${status}». Комментарий сохранится в истории каждого из них.`
    : `Лид перейдет в статус «${status}». Комментарий сохранится в истории лида.`;

  return (
    <ConfirmDialog
      open={Boolean(state)}
      onClose={onClose}
      onConfirm={async () => {
        if (!valid) return;
        await onConfirm({ date: dated && parsed ? parsed.toISOString() : null, comment: comment.trim() });
      }}
      title={title}
      subtitle={state?.clientName}
      tone="info"
      icon={isMeeting ? CalendarClock : status === 'Перезвонить' ? PhoneCall : ArrowRightLeft}
      confirmLabel={reschedule ? 'Перенести' : isMeeting ? 'Назначить встречу' : 'Сменить статус'}
      cancelLabel="Назад"
      confirmDisabled={!valid}
      level={2}
      description={description}
    >
      <div className="space-y-3">
        {dated && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {datePresets.map((p) => {
                const v = toLocalInputValue(p.date);
                return (
                  <button key={p.label} type="button" onClick={() => setValue(v)} className={chipClass(value === v)}>
                    {p.label}
                  </button>
                );
              })}
            </div>
            <FormField
              label={isMeeting ? 'Дата и время встречи' : 'Дата следующего контакта'}
              required
              htmlFor="lead-status-date"
            >
              <Input id="lead-status-date" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
            </FormField>
          </>
        )}

        <FormField
          label="Комментарий"
          htmlFor="lead-status-comment"
          hint={
            reschedule
              ? 'Необязательно. Попадет в историю комментариев лида вместе с новой датой'
              : 'Необязательно. Попадет в историю комментариев лида с отметкой статуса'
          }
        >
          <div className="space-y-2">
            {!reschedule && quickNotes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {quickNotes.map((phrase) => (
                  <button
                    key={phrase}
                    type="button"
                    onClick={() => setComment((prev) => appendQuickNote(prev, phrase))}
                    className={chipClass(false)}
                  >
                    {phrase}
                  </button>
                ))}
              </div>
            )}
            <Textarea
              id="lead-status-comment"
              rows={3}
              maxLength={STATUS_NOTE_MAX_LENGTH}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={reschedule ? 'Например: клиент попросил перенести' : 'Что произошло, о чем договорились'}
            />
          </div>
        </FormField>
      </div>
    </ConfirmDialog>
  );
}
