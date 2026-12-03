'use client';

import * as React from 'react';
import { CalendarDays, Clock, ListChecks, Type, CalendarClock, MoveHorizontal } from 'lucide-react';
import { Input } from '@/components/ui/Field';
import { dateInputValue, formatFieldValue, type ScriptField, type ScriptFieldType } from '@/lib/sales/fields';
import { cn } from '@/lib/utils/cn';

interface ScriptFieldInputsProps {
  fields: ScriptField[];
  /** Хранимые значения: дата «ГГГГ-ММ-ДД», время «чч:мм», интервал «чч:мм-чч:мм», дата и время «ГГГГ-ММ-ДДTчч:мм» */
  values: Record<string, string>;
  onChange: (key: string, raw: string) => void;
}

const TYPE_ICON: Record<ScriptFieldType, React.ElementType> = {
  text: Type,
  date: CalendarDays,
  time: Clock,
  timeRange: MoveHorizontal,
  datetime: CalendarClock,
  choice: ListChecks,
};

const DATE_PRESETS = [
  { label: 'Сегодня', days: 0 },
  { label: 'Завтра', days: 1 },
  { label: 'Послезавтра', days: 2 },
];
const TIME_PRESETS = ['10:00', '12:00', '14:00', '16:00', '18:00'];
const RANGE_PRESETS = ['10:00-11:00', '12:00-13:00', '14:00-15:00', '16:00-17:00', '17:00-18:00'];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors',
        active
          ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 border-transparent'
          : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
      )}
    >
      {children}
    </button>
  );
}

function DateChips({ value, onPick }: { value: string; onPick: (date: string) => void }) {
  return (
    <>
      {DATE_PRESETS.map((p) => {
        const v = dateInputValue(p.days);
        return (
          <Chip key={p.label} active={value === v} onClick={() => onPick(v)}>
            {p.label}
          </Chip>
        );
      })}
    </>
  );
}

/** Одно поле шаблона: ввод по типу и быстрые варианты */
function FieldControl({ field, value, onChange }: { field: ScriptField; value: string; onChange: (raw: string) => void }) {
  const id = `script-field-${field.key.replace(/[^a-zа-я0-9]+/gi, '-')}`;
  switch (field.type) {
    case 'date':
      return (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <DateChips value={value} onPick={onChange} />
          </div>
          <Input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} aria-label={field.label} />
        </div>
      );
    case 'time':
      return (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            {TIME_PRESETS.map((t) => (
              <Chip key={t} active={value === t} onClick={() => onChange(t)}>
                {t}
              </Chip>
            ))}
          </div>
          <Input id={id} type="time" step={900} value={value} onChange={(e) => onChange(e.target.value)} aria-label={field.label} />
        </div>
      );
    case 'timeRange': {
      const [from = '', to = ''] = value.split('-');
      return (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            {RANGE_PRESETS.map((r) => (
              <Chip key={r} active={value === r} onClick={() => onChange(r)}>
                {r.replace('-', '–')}
              </Chip>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              id={id}
              type="time"
              step={900}
              value={from}
              onChange={(e) => onChange(`${e.target.value}-${to}`)}
              aria-label={`${field.label}: с`}
            />
            <Input
              type="time"
              step={900}
              value={to}
              onChange={(e) => onChange(`${from}-${e.target.value}`)}
              aria-label={`${field.label}: до`}
            />
          </div>
        </div>
      );
    }
    case 'datetime': {
      const [date = '', time = ''] = value.split('T');
      return (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <DateChips value={date} onPick={(d) => onChange(`${d}T${time}`)} />
            {TIME_PRESETS.map((t) => (
              <Chip key={t} active={time === t} onClick={() => onChange(`${date}T${t}`)}>
                {t}
              </Chip>
            ))}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Input id={id} type="date" value={date} onChange={(e) => onChange(`${e.target.value}T${time}`)} aria-label={`${field.label}: дата`} />
            <Input
              type="time"
              step={900}
              value={time}
              onChange={(e) => onChange(`${date}T${e.target.value}`)}
              aria-label={`${field.label}: время`}
              className="w-32"
            />
          </div>
        </div>
      );
    }
    case 'choice':
      return (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={field.label}>
          {(field.options || []).map((o) => (
            <Chip key={o} active={value === o} onClick={() => onChange(o)}>
              {o}
            </Chip>
          ))}
        </div>
      );
    default:
      return <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.label} />;
  }
}

/**
 * Форма полей шаблона перед отправкой в WhatsApp: дата — календарь и «Сегодня / Завтра / Послезавтра»,
 * время — часы и быстрые варианты, интервал — «с … до …», выбор — варианты, текст — строка.
 * Под полем — как значение попадет в сообщение.
 */
export function ScriptFieldInputs({ fields, values, onChange }: ScriptFieldInputsProps) {
  if (fields.length === 0) return null;
  return (
    <div className="space-y-3 p-3.5 rounded-2xl border border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/50">
      <p className="text-[11px] uppercase tracking-wider font-semibold text-zinc-500 dark:text-zinc-400">Заполните для сообщения</p>
      {fields.map((field) => {
        const Icon = TYPE_ICON[field.type];
        const value = values[field.key] || '';
        const preview = formatFieldValue(field, value);
        return (
          <div key={field.key} className="space-y-1.5">
            <label
              htmlFor={`script-field-${field.key.replace(/[^a-zа-я0-9]+/gi, '-')}`}
              className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              <Icon className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
              {field.label}
            </label>
            <FieldControl field={field} value={value} onChange={(raw) => onChange(field.key, raw)} />
            {preview && field.type !== 'text' && field.type !== 'choice' && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">В сообщении: {preview}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
