'use client';

import * as React from 'react';
import { ArrowRightLeft, CalendarClock, ChevronDown, ClipboardList, Hourglass, PauseCircle, PhoneCall } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormField, Input, Select, Textarea } from '@/components/ui/Field';
import { TRIAL_DAYS, statusDateField } from '@/lib/leads/status-rules';
import { UNNAMED_CLIENT, isUnnamedClient } from '@/lib/leads/client-name';
import { STATUS_NOTE_MAX_LENGTH, STATUS_QUICK_NOTES, appendQuickNote } from '@/lib/leads/status-comment';
import {
  LEAD_PROFILE_FIELDS,
  LEAD_PROFILE_MAX,
  diffLeadProfile,
  planOptionLabel,
  planSelectOptions,
  type LeadPlanOption,
  type LeadProfileValues,
} from '@/lib/leads/profile';
import { cn } from '@/lib/utils/cn';

export interface LeadStatusDialogState {
  /** Новый статус (кроме «Отмена» — у нее свое окно с причиной) */
  status: string;
  leadIds: string[];
  clientName: string;
  /** Перенос даты статуса («Встреча», «Перезвонить», «Отложен», «Пробный период») без смены статуса */
  reschedule: boolean;
  /** Текущая дата (при переносе) */
  initial?: string | null;
  /**
   * Анкета клиента для уточнения при встрече или звонке (один лид, миграция 052):
   * точка, владелец, адрес, желаемый тариф. Без нее раздел «Уточнить данные клиента» не показывается.
   */
  profile?: LeadProfileValues | null;
  onDone?: () => void;
}

export interface LeadStatusDialogResult {
  /** Дата статуса в ISO (встреча, звонок, возврат к клиенту, конец пробного периода); иначе null */
  date: string | null;
  /** Комментарий (может быть пустым) */
  comment: string;
  /** Изменившиеся поля анкеты клиента (пусто — ничего не уточняли) */
  profile: Partial<LeadProfileValues>;
}

interface LeadStatusDialogProps {
  state: LeadStatusDialogState | null;
  onClose: () => void;
  onConfirm: (result: LeadStatusDialogResult) => Promise<void>;
  /** Тарифы справочника для поля «Желаемый тариф» */
  planOptions?: LeadPlanOption[];
}

const EMPTY_PROFILE: LeadProfileValues = { client_name: null, point_name: null, owner_name: null, address: null, preferred_plan_id: null };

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

/** Быстрые варианты даты встречи и звонка — завтра в эти часы; первый выбран по умолчанию */
export const LEAD_DATE_PRESET_HOURS = [12, 15, 16, 18] as const;

/** Варианты на сегодня: через 1 и 2 часа (с округлением вверх до 5 минут) и «Сегодня 18:00», пока не поздно */
export const LEAD_SOON_PRESET_HOURS = [1, 2] as const;
export const LEAD_TODAY_PRESET_HOUR = 18;

/** Через столько часов, минуты — вверх до кратных 5 */
function inHours(hours: number): Date {
  const d = new Date(Date.now() + hours * 3_600_000);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5);
  return d;
}

/** «Через 1 ч», «Через 2 ч», «Сегодня 18:00» (если 18:00 еще не наступило) */
function soonPresets(): { label: string; date: Date }[] {
  const list = LEAD_SOON_PRESET_HOURS.map((h) => ({ label: `Через ${h} ч`, date: inHours(h) }));
  const evening = at(0, LEAD_TODAY_PRESET_HOUR);
  if (evening.getTime() > Date.now()) list.push({ label: `Сегодня ${LEAD_TODAY_PRESET_HOUR}:00`, date: evening });
  return list;
}

/** Пробный период: окончание через 7 дней (по умолчанию), продление — на 3 или 14 дней */
const TRIAL_PRESET_DAYS = [TRIAL_DAYS, 3, 14] as const;

/** Через столько календарных месяцев в 12:00 */
function inMonths(months: number): Date {
  const d = at(0, 12);
  d.setMonth(d.getMonth() + months);
  return d;
}

/** «Отложен»: вернуться к клиенту через 2 недели, месяц (по умолчанию) или 3 месяца */
function postponePresets(): { label: string; date: Date }[] {
  return [
    { label: 'Через 2 недели', date: at(14, 12) },
    { label: 'Через месяц', date: inMonths(1) },
    { label: 'Через 3 месяца', date: inMonths(3) },
  ];
}

function datePresets(status: string): { label: string; date: Date }[] {
  if (status === 'Пробный период') {
    return TRIAL_PRESET_DAYS.map((days) => ({ label: `Через ${days} ${days === 3 ? 'дня' : 'дней'}`, date: at(days, 12) }));
  }
  if (status === 'Отложен') return postponePresets();
  return [...soonPresets(), ...LEAD_DATE_PRESET_HOURS.map((hour) => ({ label: `Завтра ${hour}:00`, date: at(1, hour) }))];
}

/** Дата по умолчанию: встреча и звонок — завтра в 12:00, пробный период — через 7 дней, отложенный — через месяц */
function defaultDate(status: string): Date {
  if (status === 'Пробный период') return at(TRIAL_DAYS, 12);
  if (status === 'Отложен') return inMonths(1);
  return at(1, LEAD_DATE_PRESET_HOURS[0]);
}

const chipClass = (active: boolean) =>
  cn(
    'px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors',
    active
      ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 border-transparent'
      : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
  );

/**
 * Окно смены статуса лида: комментарий (попадает в историю комментариев лида), а для статусов с датой
 * («Встреча», «Перезвонить», «Отложен», «Пробный период») — еще дата с быстрыми вариантами. То же окно переносит дату без смены статуса и
 * работает для нескольких лидов сразу.
 */
export function LeadStatusDialog({ state, onClose, onConfirm, planOptions = [] }: LeadStatusDialogProps) {
  const [value, setValue] = React.useState('');
  const [comment, setComment] = React.useState('');
  // Уточнение анкеты клиента: черновик полей и раскрыт ли раздел
  const [profile, setProfile] = React.useState<LeadProfileValues>(EMPTY_PROFILE);
  const [profileOpen, setProfileOpen] = React.useState(false);

  React.useEffect(() => {
    if (!state) return;
    // Новая встреча или звонок — завтра в 12:00, пробный период — через 7 дней, отложенный — через месяц;
    // при переносе — текущая дата, если она еще не прошла (прошедшую переносить некуда — ставится дата по умолчанию)
    const current = state.initial ? new Date(state.initial) : null;
    const keepCurrent = current && !Number.isNaN(current.getTime()) && current.getTime() > Date.now();
    setValue(toLocalInputValue(keepCurrent ? current : defaultDate(state.status)));
    setComment('');
    // «Без имени» — пустое поле с подсказкой: имя вписывается сразу, без стирания заглушки
    const initialProfile = { ...EMPTY_PROFILE, ...(state.profile || {}) };
    setProfile(isUnnamedClient(initialProfile.client_name) ? { ...initialProfile, client_name: null } : initialProfile);
    // При новой встрече или звонке раздел раскрыт, при переносе даты — свернут
    setProfileOpen(!state.reschedule);
  }, [state]);

  const status = state?.status || '';
  const dated = Boolean(statusDateField(status));
  const isMeeting = status === 'Встреча';
  const isTrial = status === 'Пробный период';
  const isPostponed = status === 'Отложен';
  const reschedule = Boolean(state?.reschedule);
  const many = (state?.leadIds.length || 0) > 1;
  const presets = React.useMemo(() => (dated ? datePresets(status) : []), [dated, status, state]);
  const quickNotes = STATUS_QUICK_NOTES[status] || [];
  const parsed = value ? new Date(value) : null;
  const dateValid = Boolean(parsed && !Number.isNaN(parsed.getTime()));
  // Дата в прошлом не запрещена (итог могли внести задним числом), но лид сразу станет просроченным
  const datePast = dated && dateValid && (parsed as Date).getTime() < Date.now();
  // Раздел уточнения — для встречи, звонка, отложенного лида и пробного периода (один лид)
  const canClarify = dated && !many && Boolean(state?.profile);
  // Имя клиента можно уточнить, но не очистить: пустое поле — имя остается прежним
  const nameLength = (profile.client_name || '').trim().length;
  const nameValid = !canClarify || nameLength === 0 || nameLength >= 2;
  const valid = (!dated || dateValid) && nameValid;
  const filledCount = LEAD_PROFILE_FIELDS.filter((f) => (profile[f] || '').trim() !== '').length;
  const nameError = canClarify && !nameValid ? 'Имя клиента — не короче 2 символов' : undefined;
  const planChoices = React.useMemo(
    () => planSelectOptions(planOptions, state?.profile?.preferred_plan_id ?? null),
    [planOptions, state]
  );
  const setProfileField = (field: keyof LeadProfileValues, v: string) => setProfile((prev) => ({ ...prev, [field]: v }));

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
    : isTrial
    ? reschedule
      ? 'Продлить пробный период'
      : many
      ? 'Пробный период для выбранных лидов'
      : 'Пробный период'
    : isPostponed
    ? reschedule
      ? 'Перенести возврат к клиенту'
      : many
      ? 'Отложить выбранные лиды'
      : 'Отложить лид'
    : `Статус «${status}»`;

  const description = reschedule
    ? 'Статус не меняется — только дата. Комментарий сохранится в истории лида.'
    : isMeeting
    ? 'Лид перейдет в статус «Встреча». В списке и канбане будет видно, к кому ехать сегодня.'
    : status === 'Перезвонить'
    ? 'Лид перейдет в статус «Перезвонить». В день звонка он появится во вкладке «На сегодня», просроченные подсветятся.'
    : isPostponed
    ? 'Клиент просит вернуться позже. В выбранный день лид появится во вкладке «На сегодня» — тогда свяжитесь с ним снова.'
    : isTrial
    ? 'Клиент зарегистрировался на «Пробный тариф» (7 дней за 1 сом). В последний день лид появится во вкладке «На сегодня» — пора предложить платный тариф. Когда клиент оплатит, привяжите лид к продавцу.'
    : many
    ? `Выбранные лиды перейдут в статус «${status}». Комментарий сохранится в истории каждого из них.`
    : `Лид перейдет в статус «${status}». Комментарий сохранится в истории лида.`;

  return (
    <ConfirmDialog
      open={Boolean(state)}
      onClose={onClose}
      onConfirm={async () => {
        if (!valid) return;
        await onConfirm({
          date: dated && parsed ? parsed.toISOString() : null,
          comment: comment.trim(),
          profile: canClarify ? diffLeadProfile(state?.profile, profile) : {},
        });
      }}
      title={title}
      subtitle={state?.clientName}
      tone="info"
      icon={
        isMeeting ? CalendarClock : status === 'Перезвонить' ? PhoneCall : isTrial ? Hourglass : isPostponed ? PauseCircle : ArrowRightLeft
      }
      confirmLabel={
        reschedule ? (isTrial ? 'Продлить' : 'Перенести') : isMeeting ? 'Назначить встречу' : isPostponed ? 'Отложить' : 'Сменить статус'
      }
      cancelLabel="Назад"
      confirmDisabled={!valid}
      level={2}
      description={description}
    >
      <div className="space-y-3">
        {dated && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => {
                const v = toLocalInputValue(p.date);
                return (
                  <button key={p.label} type="button" onClick={() => setValue(v)} className={chipClass(value === v)}>
                    {p.label}
                  </button>
                );
              })}
            </div>
            <FormField
              label={
                isMeeting
                  ? 'Дата и время встречи'
                  : isTrial
                  ? 'Окончание пробного периода'
                  : isPostponed
                  ? 'Вернуться к клиенту'
                  : 'Дата следующего контакта'
              }
              required
              htmlFor="lead-status-date"
            >
              <Input id="lead-status-date" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
            </FormField>
            {datePast && (
              <p role="status" className="-mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Эта дата уже прошла — лид сразу окажется во вкладке «На сегодня» как просроченный. Проверьте день и время.
              </p>
            )}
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

        {canClarify && (
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40">
            <button
              type="button"
              onClick={() => setProfileOpen((v) => !v)}
              aria-expanded={profileOpen}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left"
            >
              <span className="flex items-center gap-2 min-w-0">
                <ClipboardList className="w-4 h-4 text-blue-500 flex-shrink-0" strokeWidth={1.75} />
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap">Уточнить данные клиента</span>
              </span>
              <span className="flex items-center gap-2 flex-shrink-0">
                <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  <span className="hidden sm:inline">Заполнено </span>
                  {filledCount} из {LEAD_PROFILE_FIELDS.length}
                </span>
                <ChevronDown className={cn('w-4 h-4 text-zinc-500 dark:text-zinc-400 transition-transform', profileOpen && 'rotate-180')} strokeWidth={2} />
              </span>
            </button>
            {profileOpen && (
              <div className="px-3 pb-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Имя клиента" htmlFor="lead-status-name" className="sm:col-span-2" error={nameError}>
                  <Input
                    id="lead-status-name"
                    value={profile.client_name || ''}
                    maxLength={200}
                    invalid={Boolean(nameError)}
                    onChange={(e) => setProfileField('client_name', e.target.value)}
                    placeholder={isUnnamedClient(state?.profile?.client_name) ? UNNAMED_CLIENT : 'Как обращаться к клиенту'}
                  />
                </FormField>
                <FormField label="Название точки" htmlFor="lead-status-point">
                  <Input
                    id="lead-status-point"
                    value={profile.point_name || ''}
                    maxLength={LEAD_PROFILE_MAX.point_name}
                    onChange={(e) => setProfileField('point_name', e.target.value)}
                    placeholder="Например: Магазин «Береке»"
                  />
                </FormField>
                <FormField label="Имя владельца" htmlFor="lead-status-owner">
                  <Input
                    id="lead-status-owner"
                    value={profile.owner_name || ''}
                    maxLength={LEAD_PROFILE_MAX.owner_name}
                    onChange={(e) => setProfileField('owner_name', e.target.value)}
                    placeholder="Если не тот, с кем общаетесь"
                  />
                </FormField>
                <FormField label="Адрес" htmlFor="lead-status-address" className="sm:col-span-2">
                  <Input
                    id="lead-status-address"
                    value={profile.address || ''}
                    maxLength={LEAD_PROFILE_MAX.address}
                    onChange={(e) => setProfileField('address', e.target.value)}
                    placeholder="Город, улица, дом, ориентир"
                  />
                </FormField>
                <FormField label="Желаемый тариф" htmlFor="lead-status-plan" className="sm:col-span-2">
                  <Select
                    id="lead-status-plan"
                    value={profile.preferred_plan_id || ''}
                    onChange={(e) => setProfileField('preferred_plan_id', e.target.value)}
                  >
                    <option value="">— Не выбран —</option>
                    {planChoices.map((p) => (
                      <option key={p.plan_id} value={p.plan_id}>
                        {planOptionLabel(p)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <p className="sm:col-span-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Все поля необязательные. Сохранится в карточке лида; что изменилось — запишется в историю комментариев. Номер телефона меняет только администратор.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
