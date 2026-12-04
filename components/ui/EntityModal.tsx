'use client';

import * as React from 'react';
import {
  Pencil,
  Save,
  Copy,
  Check,
  Phone,
  MessageCircle,
  Link2,
  Lock,
  Loader2,
  RotateCcw,
  Trash2,
  FileText,
  ChevronDown,
} from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { PIPELINE_STATUS_OPTIONS, type StatusOption } from './DataJournal';
import { Modal } from './Modal';
import { Button, ButtonLink } from './Button';
import { FormField, Input, Select, Textarea, ReadOnlyValue } from './Field';
import { PhoneInput } from './PhoneInput';
import { formatDate, formatDateTime, formatDateOnly, formatMonth } from '@/lib/utils/format';
import { DEFAULT_COUNTRY_CODE, formatPhoneDisplay, telHref, waHref } from '@/lib/utils/phone';
import { cn } from '@/lib/utils/cn';
import { OperatorBadge } from './OperatorBadge';

export type EntityModalMode = 'view' | 'edit' | 'create';

export type EntityQuickTone = 'blue' | 'emerald' | 'purple' | 'sky' | 'orange' | 'amber' | 'zinc';

const QUICK_TONE_CLASS: Record<EntityQuickTone, string> = {
  blue: 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400',
  emerald: 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400',
  purple: 'bg-purple-500/10 hover:bg-purple-500/20 text-purple-600 dark:text-purple-400',
  sky: 'bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300',
  orange: 'bg-orange-500/10 hover:bg-orange-500/20 text-orange-700 dark:text-orange-300',
  amber: 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300',
  zinc: 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200',
};

export interface EntityQuickButtonProps {
  icon: React.ElementType;
  label: React.ReactNode;
  /** Полная подпись во всплывающей подсказке (на телефоне подпись короткая) */
  title?: string;
  tone?: EntityQuickTone;
  /** Готовые классы цвета вместо tone (например, цвет текущего статуса) */
  toneClassName?: string;
  onClick?: () => void;
  href?: string;
  target?: string;
  disabled?: boolean;
  /** Значок справа от подписи (например, стрелка раскрытия) */
  trailing?: React.ReactNode;
  'aria-expanded'?: boolean;
  'data-tour'?: string;
}

/**
 * Кнопка быстрого действия карточки: на телефоне — плитка (значок над короткой подписью, ровная сетка),
 * на компьютере — компактная кнопка в строку. Используется в шапке EntityModal и страницами (headerActions).
 */
export function EntityQuickButton({
  icon: Icon,
  label,
  title,
  tone = 'zinc',
  toneClassName,
  onClick,
  href,
  target,
  disabled,
  trailing,
  ...rest
}: EntityQuickButtonProps) {
  const className = cn(
    'min-w-0 rounded-xl font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
    'flex flex-col items-center justify-center gap-1 h-14 px-0.5 text-[11px] leading-tight tracking-tight text-center',
    'sm:flex-row sm:h-8 sm:px-3 sm:gap-1.5 sm:text-xs',
    toneClassName || QUICK_TONE_CLASS[tone]
  );
  const content = (
    <>
      <Icon className="w-4 h-4 sm:w-3.5 sm:h-3.5 flex-shrink-0" strokeWidth={1.75} />
      <span className="flex items-center gap-0.5 min-w-0 max-w-full">
        <span className="truncate">{label}</span>
        {trailing}
      </span>
    </>
  );
  const labelText = title || (typeof label === 'string' ? label : undefined);
  if (href) {
    return (
      <a href={href} target={target} rel={target ? 'noreferrer' : undefined} className={className} title={labelText} {...rest}>
        {content}
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={className} title={labelText} {...rest}>
      {content}
    </button>
  );
}

export type EntityFieldType =
  | 'text'
  | 'number'
  /** Отметка времени → «ДД.ММ.ГГГГ» */
  | 'date'
  /** Отметка времени → «ДД.ММ.ГГГГ - чч:мм:сс» */
  | 'datetime'
  /** Значение DATE «ГГГГ-ММ-ДД» → «ДД.ММ.ГГГГ» без сдвига пояса */
  | 'dateOnly'
  /** «ГГГГ-ММ» → «ММ.ГГГГ» */
  | 'month'
  | 'select'
  | 'status'
  | 'phone'
  | 'textarea'
  | 'currency';

export interface EntityFieldConfig<T> {
  name: keyof T | string;
  label: string;
  type?: EntityFieldType;
  placeholder?: string;
  /** Только чтение, клик копирует значение (ID, даты, внешние данные) */
  immutable?: boolean;
  /** Скрыто в режиме создания */
  isSystem?: boolean;
  /** Скрыть поле (например, причину отмены — пока лид не отменен) */
  hidden?: boolean | ((data: Partial<T>, mode: EntityModalMode) => boolean);
  required?: boolean;
  disabled?: boolean;
  defaultValue?: any;
  options?: { value: string; label: string }[];
  helperText?: string;
  /** Ключ кода страны для type="phone" (по умолчанию country_code) */
  countryCodeKey?: string;
  /** Растянуть на всю ширину сетки */
  fullWidth?: boolean;
  renderCustomView?: (val: any, data: T) => React.ReactNode;
}

export interface EntityModalProps<T extends Record<string, any>> {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: EntityModalMode;
  title?: string;
  subtitle?: string;
  data: T | null;
  fields: EntityFieldConfig<T>[];
  keyField?: keyof T;
  phoneField?: keyof T;
  statusField?: keyof T;
  /** Полный справочник статусов (цвета и подписи) */
  statusOptions?: StatusOption[];
  /**
   * Статусы, в которые можно перевести запись из быстрой панели.
   * undefined — все из statusOptions; [] — быстрая смена недоступна (только бейдж).
   */
  allowedStatusValues?: string[] | null;
  onSave?: (updatedData: T) => Promise<void> | void;
  onCreate?: (newData: Partial<T>) => Promise<void> | void;
  /**
   * Быстрая смена статуса. Возврат false — смена не выполнена (например, открыт диалог
   * причины отмены): без тоста и без локального обновления.
   */
  onStatusChange?: (newStatus: string) => Promise<void | boolean> | void | boolean;
  onLinkSeller?: (data: T) => void;
  /** Кнопка WhatsApp вызывает обработчик (например, выбор скрипта) вместо прямой ссылки wa.me */
  onWhatsApp?: (data: T) => void;
  /** Дополнительные быстрые действия в первой строке (рядом со «Звонок», «WhatsApp»), лучше — EntityQuickButton */
  headerActions?: (data: T) => React.ReactNode;
  /** Вторая строка действий рядом с кнопкой статуса (например, «Комментарий», «Уточнить данные») */
  secondaryActions?: (data: T) => React.ReactNode;
  /** Значения формы изменились (например, для проверки дубликата номера) */
  onFormChange?: (data: Record<string, any>, mode: EntityModalMode) => void;
  /** Поля с предупреждением: янтарная рамка, сохранение не блокируется */
  fieldWarnings?: Partial<Record<string, boolean>>;
  /** Блок под полем (предупреждение, подсказка с данными) */
  renderFieldExtra?: (fieldName: string, mode: EntityModalMode) => React.ReactNode;
  onDelete?: (data: T) => void;
  deleteLabel?: string;
  createSubmitLabel?: string;
  linkedBanner?: {
    title: string;
    description?: string;
    onNavigate?: () => void;
    navigateLabel?: string;
    onUnlink?: () => void;
    unlinkLabel?: string;
    isUnlinking?: boolean;
  };
  tabs?: { id: string; label: string; icon?: React.ComponentType<{ className?: string }> }[];
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  renderTabContent?: (tabId: string) => React.ReactNode;
}

const FORM_ID = 'entity-modal-form';

function formatFieldValue(type: EntityFieldType | undefined, val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  switch (type) {
    case 'date':
      return formatDate(val as string);
    case 'datetime':
      return formatDateTime(val as string);
    case 'dateOnly':
      return formatDateOnly(val as string);
    case 'month':
      return formatMonth(val as string);
    case 'currency':
      return `${Number(val || 0).toLocaleString('ru-RU')} сом`;
    default:
      if (typeof val === 'boolean') return val ? 'Да' : 'Нет';
      if (Array.isArray(val)) return val.length ? val.join(', ') : '—';
      if (typeof val === 'object') return JSON.stringify(val);
      return String(val);
  }
}

export function EntityModal<T extends Record<string, any>>({
  isOpen,
  onClose,
  initialMode = 'view',
  title,
  subtitle,
  data,
  fields,
  keyField = 'id' as keyof T,
  phoneField = 'phone' as keyof T,
  statusField = 'status' as keyof T,
  statusOptions = PIPELINE_STATUS_OPTIONS,
  allowedStatusValues,
  onSave,
  onCreate,
  onStatusChange,
  onLinkSeller,
  onWhatsApp,
  headerActions,
  secondaryActions,
  onFormChange,
  fieldWarnings,
  renderFieldExtra,
  onDelete,
  deleteLabel = 'Удалить навсегда',
  createSubmitLabel = 'Сохранить запись',
  linkedBanner,
  tabs,
  activeTab = 'main',
  onTabChange,
  renderTabContent,
}: EntityModalProps<T>) {
  const { showToast } = useToast();

  const [mode, setMode] = React.useState<EntityModalMode>(initialMode);
  const [formData, setFormData] = React.useState<Record<string, any>>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [copiedFieldName, setCopiedFieldName] = React.useState<string | null>(null);
  // Список статусов раскрывается кнопкой «Статус» (вместо длинной ленты статусов)
  const [statusPickerOpen, setStatusPickerOpen] = React.useState(false);
  React.useEffect(() => {
    if (!isOpen) setStatusPickerOpen(false);
  }, [isOpen, data]);

  // Синхронизация режима и данных при открытии
  React.useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    if (initialMode === 'create') {
      const initialForm: Record<string, any> = {};
      fields.forEach((f) => {
        if (f.isSystem) return;
        if (f.defaultValue !== undefined) {
          initialForm[String(f.name)] = f.defaultValue;
        } else if (f.type === 'status') {
          initialForm[String(f.name)] = statusOptions[0]?.value || 'Открыт';
        } else if (f.type === 'phone') {
          initialForm[String(f.name)] = '';
          initialForm[f.countryCodeKey || 'country_code'] = DEFAULT_COUNTRY_CODE;
        } else {
          initialForm[String(f.name)] = '';
        }
      });
      if (data) {
        Object.entries(data).forEach(([k, v]) => {
          if (v !== undefined && v !== null) initialForm[k] = v;
        });
      }
      setFormData(initialForm);
    } else if (data) {
      setFormData({ ...data });
    }
  }, [isOpen, initialMode, data, fields, statusOptions]);

  // Хуки — до раннего выхода (порядок вызовов не зависит от isOpen). Сообщаем странице об изменении формы (через ref — без лишних перезапусков эффекта)
  const onFormChangeRef = React.useRef(onFormChange);
  onFormChangeRef.current = onFormChange;
  React.useEffect(() => {
    if (isOpen) onFormChangeRef.current?.(formData as Record<string, any>, mode);
  }, [formData, mode, isOpen]);

  if (!isOpen) return null;

  const handleCopyImmutable = (value: string, fieldKey: string) => {
    if (!value || value === '—') return;
    navigator.clipboard?.writeText(value);
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(30);
    setCopiedFieldName(fieldKey);
    showToast('Скопировано в буфер', 'success');
    setTimeout(() => setCopiedFieldName(null), 1500);
  };

  const handleFieldChange = (fieldName: string, value: any) => {
    setFormData((prev) => ({ ...prev, [fieldName]: value }));
  };

  // Быстрая смена статуса из панели действий
  const handleQuickStatusChange = async (newStatus: string) => {
    if (!onStatusChange) return;
    setStatusPickerOpen(false);
    setIsSubmitting(true);
    try {
      const result = await onStatusChange(newStatus);
      if (result === false) return;
      setFormData((prev) => ({ ...prev, [String(statusField)]: newStatus }));
      showToast(`Статус обновлен: ${newStatus}`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Ошибка при обновлении статуса', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (mode === 'edit' && onSave) {
        await onSave(formData as T);
        showToast('Изменения успешно сохранены', 'success');
        setMode('view');
      } else if (mode === 'create' && onCreate) {
        await onCreate(formData as Partial<T>);
        showToast('Запись успешно создана', 'success');
        onClose();
      }
    } catch (err: any) {
      showToast(err?.message || 'Произошла ошибка при сохранении', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelEdit = () => {
    if (mode === 'edit') {
      if (data) setFormData({ ...data });
      setMode('view');
    } else {
      onClose();
    }
  };

  // Данные шапки и ссылок связи
  const currentRecordId = data ? String(data[keyField] ?? '') : '';
  const phoneFieldConfig = fields.find((f) => String(f.name) === String(phoneField));
  const phoneCountryKey = phoneFieldConfig?.countryCodeKey || 'country_code';
  const currentPhone = data ? data[phoneField] : '';
  const currentPhoneCountry = data && data[phoneCountryKey] ? String(data[phoneCountryKey]) : undefined;
  const hasPhone = Boolean(String(currentPhone ?? '').replace(/\D/g, ''));
  const currentStatus = String(formData[String(statusField)] ?? data?.[statusField] ?? '');

  const quickStatusOptions =
    allowedStatusValues === undefined || allowedStatusValues === null
      ? statusOptions
      : statusOptions.filter((o) => o.value === currentStatus || allowedStatusValues.includes(o.value));
  const canQuickChangeStatus =
    Boolean(onStatusChange) && quickStatusOptions.some((o) => o.value !== currentStatus);

  const modalTitle =
    mode === 'create'
      ? `Создание: ${title || 'Новая запись'}`
      : mode === 'edit'
      ? `Редактирование: ${title || 'Запись'}`
      : title || 'Карточка записи';

  const modalSubtitle =
    subtitle || (currentRecordId && mode !== 'create' ? `ID: ${currentRecordId}` : undefined);

  const visibleFields = fields.filter((f) => {
    if (mode === 'create' && f.isSystem) return false;
    if (typeof f.hidden === 'function') return !f.hidden(formData as Partial<T>, mode);
    return !f.hidden;
  });

  const showCustomTab = Boolean(activeTab && activeTab !== 'main' && renderTabContent && mode === 'view');

  // Панель быстрых действий и вкладки (под шапкой в режиме просмотра). На телефоне — плитки ровной сеткой:
  // первая строка — связь (звонок, WhatsApp, привязка, страница), вторая — статус и рабочие действия
  const currentStatusOpt = statusOptions.find((o) => o.value === currentStatus);
  const secondary = mode === 'view' && data ? secondaryActions?.(data) : null;
  const showStatusRow = Boolean(currentStatusOpt || canQuickChangeStatus || secondary);
  const headerExtra =
    mode === 'view' && data ? (
      <div className="space-y-2">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          {hasPhone && (
            <>
              <EntityQuickButton icon={Phone} label="Звонок" title="Позвонить" tone="blue" href={telHref(currentPhone, currentPhoneCountry)} />
              {onWhatsApp ? (
                <EntityQuickButton icon={MessageCircle} label="WhatsApp" tone="emerald" onClick={() => onWhatsApp(data)} />
              ) : (
                <EntityQuickButton icon={MessageCircle} label="WhatsApp" tone="emerald" href={waHref(currentPhone, currentPhoneCountry)} target="_blank" />
              )}
            </>
          )}
          {onLinkSeller && (
            <EntityQuickButton icon={Link2} label="Привязать" title="Привязать к продавцу платформы" tone="purple" onClick={() => onLinkSeller(data)} />
          )}
          {headerActions?.(data)}
        </div>

        {showStatusRow && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
            {currentStatusOpt &&
              (canQuickChangeStatus ? (
                <EntityQuickButton
                  icon={currentStatusOpt.icon || ChevronDown}
                  label={currentStatusOpt.label}
                  title="Сменить статус"
                  toneClassName={cn('border', currentStatusOpt.colorClass)}
                  onClick={() => setStatusPickerOpen((v) => !v)}
                  disabled={isSubmitting}
                  aria-expanded={statusPickerOpen}
                  trailing={<ChevronDown className={cn('w-3 h-3 flex-shrink-0 transition-transform', statusPickerOpen && 'rotate-180')} strokeWidth={2} />}
                  data-tour="entity-status"
                />
              ) : (
                <span
                  className={cn(
                    'min-w-0 rounded-xl border font-semibold flex flex-col items-center justify-center gap-1 h-14 px-1 text-[11px] text-center sm:flex-row sm:h-8 sm:px-3 sm:text-xs',
                    currentStatusOpt.colorClass
                  )}
                  title="Статус"
                >
                  {currentStatusOpt.icon && <currentStatusOpt.icon className="w-4 h-4 sm:w-3.5 sm:h-3.5" strokeWidth={1.75} />}
                  <span className="truncate max-w-full">{currentStatusOpt.label}</span>
                </span>
              ))}
            {secondary}
          </div>
        )}

        {/* Выбор нового статуса: раскрывается кнопкой статуса, сворачивается после выбора */}
        {statusPickerOpen && canQuickChangeStatus && (
          <div className="p-2 rounded-2xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-700/60 space-y-1.5">
            <p className="px-1 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">Сменить статус на</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {quickStatusOptions
                .filter((opt) => opt.value !== currentStatus)
                .map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleQuickStatusChange(opt.value)}
                      disabled={isSubmitting}
                      className={cn(
                        'h-10 px-2.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 min-w-0 transition-all active:scale-[0.98] disabled:opacity-50',
                        opt.colorClass
                      )}
                    >
                      {Icon ? (
                        <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
                      ) : (
                        <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${opt.dotColor || 'bg-current'}`} />
                      )}
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {tabs && tabs.length > 0 && (
          <div className="flex gap-1 overflow-x-auto -mb-4 border-b border-zinc-200/70 dark:border-zinc-800/70">
            {tabs.map((tab) => {
              const isActive = (activeTab || tabs[0].id) === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange?.(tab.id)}
                  className={cn(
                    'py-2.5 px-3 text-xs font-semibold border-b-2 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
                    isActive
                      ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
                  )}
                >
                  {Icon && <Icon className="w-3.5 h-3.5" />}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    ) : undefined;

  const footer = (
    <>
      <div className="mr-auto">
        {mode !== 'create' && onDelete && data && (
          <Button variant="dangerSoft" onClick={() => onDelete(data)} leftIcon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}>
            {deleteLabel}
          </Button>
        )}
      </div>
      {mode === 'view' ? (
        <Button variant="secondary" onClick={onClose}>
          Закрыть
        </Button>
      ) : (
        <>
          <Button variant="outline" onClick={handleCancelEdit} disabled={isSubmitting} leftIcon={mode === 'edit' ? <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} /> : undefined}>
            Отмена
          </Button>
          <Button type="submit" form={FORM_ID} loading={isSubmitting} leftIcon={<Save className="w-3.5 h-3.5" strokeWidth={2} />}>
            {mode === 'edit' ? 'Сохранить' : createSubmitLabel}
          </Button>
        </>
      )}
    </>
  );

  const renderImmutable = (field: EntityFieldConfig<T>, fieldKey: string, val: any) => {
    if (field.renderCustomView) {
      return <ReadOnlyValue>{field.renderCustomView(val, formData as T)}</ReadOnlyValue>;
    }
    const text =
      field.type === 'phone'
        ? formatPhoneDisplay(val, formData[field.countryCodeKey || 'country_code'])
        : field.type === 'select'
        ? field.options?.find((o) => o.value === String(val ?? ''))?.label ?? formatFieldValue(field.type, val)
        : formatFieldValue(field.type, val);
    return (
      <div
        onClick={() => handleCopyImmutable(text, fieldKey)}
        className="group min-h-[36px] flex items-center justify-between px-3 py-2 rounded-xl bg-zinc-100/70 dark:bg-zinc-800/50 border border-zinc-200/60 dark:border-zinc-700/60 text-xs font-mono text-zinc-700 dark:text-zinc-300 cursor-pointer hover:bg-zinc-200/50 dark:hover:bg-zinc-700/50 transition-colors"
        title="Нажмите для копирования значения"
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="truncate">{text}</span>
          {field.type === 'phone' && <OperatorBadge phone={val} countryCode={formData[field.countryCodeKey || 'country_code']} />}
        </span>
        <span className="pl-2 flex-shrink-0">
          {copiedFieldName === fieldKey ? (
            <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={2} />
          ) : (
            <Copy className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-200 transition-colors" strokeWidth={1.75} />
          )}
        </span>
      </div>
    );
  };

  const renderView = (field: EntityFieldConfig<T>, val: any) => {
    if (field.renderCustomView) return <ReadOnlyValue>{field.renderCustomView(val, formData as T)}</ReadOnlyValue>;
    if (field.type === 'phone') {
      const code = formData[field.countryCodeKey || 'country_code'];
      return (
        <ReadOnlyValue className="font-semibold tabular-nums gap-x-2 gap-y-1 flex-wrap">
          <span className="whitespace-nowrap">{formatPhoneDisplay(val, code)}</span>
          <OperatorBadge phone={val} countryCode={code} />
        </ReadOnlyValue>
      );
    }
    if (field.type === 'status') {
      const opt = statusOptions.find((o) => o.value === val);
      return (
        <ReadOnlyValue>
          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${opt?.colorClass || 'bg-zinc-200 text-zinc-700'}`}>
            {opt?.label || String(val ?? '—')}
          </span>
        </ReadOnlyValue>
      );
    }
    if (field.type === 'select') {
      const label = field.options?.find((o) => o.value === String(val ?? ''))?.label;
      return <ReadOnlyValue>{label ?? formatFieldValue('text', val)}</ReadOnlyValue>;
    }
    if (field.type === 'textarea') {
      return <ReadOnlyValue className="whitespace-pre-wrap items-start">{formatFieldValue('text', val)}</ReadOnlyValue>;
    }
    const mono = field.type === 'date' || field.type === 'datetime' || field.type === 'dateOnly' || field.type === 'month';
    return <ReadOnlyValue mono={mono} className={field.type === 'currency' ? 'font-semibold' : undefined}>{formatFieldValue(field.type, val)}</ReadOnlyValue>;
  };

  const renderEdit = (field: EntityFieldConfig<T>, fieldKey: string, val: any) => {
    if (field.type === 'phone') {
      const codeKey = field.countryCodeKey || 'country_code';
      return (
        <PhoneInput
          id={fieldKey}
          value={{ countryCode: String(formData[codeKey] || DEFAULT_COUNTRY_CODE), national: String(val ?? '') }}
          onChange={(parts) =>
            setFormData((prev) => ({ ...prev, [codeKey]: parts.countryCode, [fieldKey]: parts.national }))
          }
          required={field.required}
          disabled={field.disabled}
          showHint={!field.helperText}
        />
      );
    }
    if (field.type === 'textarea') {
      return (
        <Textarea
          id={fieldKey}
          value={val ?? ''}
          onChange={(e) => handleFieldChange(fieldKey, e.target.value)}
          required={field.required}
          disabled={field.disabled}
          placeholder={field.placeholder || field.label}
        />
      );
    }
    if (field.type === 'status' && mode === 'edit') {
      // Статус меняется только через панель быстрых действий (правила по ролям)
      return renderView(field, val);
    }
    if (field.type === 'select' || field.type === 'status') {
      return (
        <Select
          id={fieldKey}
          value={val ?? ''}
          onChange={(e) => handleFieldChange(fieldKey, e.target.value)}
          required={field.required}
          disabled={field.disabled}
        >
          {(field.options || statusOptions).map((opt) => (
            <option key={opt.value} value={opt.value}>
              {field.type === 'status' && !opt.label.startsWith('●') ? `● ${opt.label}` : opt.label}
            </option>
          ))}
        </Select>
      );
    }
    if (field.type === 'dateOnly') {
      return (
        <Input id={fieldKey} type="date" value={val ?? ''} onChange={(e) => handleFieldChange(fieldKey, e.target.value)} required={field.required} disabled={field.disabled} />
      );
    }
    if (field.type === 'month') {
      return (
        <Input id={fieldKey} type="month" value={val ?? ''} onChange={(e) => handleFieldChange(fieldKey, e.target.value)} required={field.required} disabled={field.disabled} />
      );
    }
    const isNumber = field.type === 'number' || field.type === 'currency';
    return (
      <Input
        id={fieldKey}
        type={isNumber ? 'number' : 'text'}
        value={val ?? ''}
        onChange={(e) => handleFieldChange(fieldKey, isNumber ? Number(e.target.value) : e.target.value)}
        required={field.required}
        disabled={field.disabled}
        placeholder={field.placeholder || field.label}
      />
    );
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      icon={FileText}
      tone={mode === 'create' ? 'info' : 'neutral'}
      size="2xl"
      busy={isSubmitting}
      // Создание и правка: введенное не теряется от касания мимо окна или свайпа
      guardUnsaved={mode !== 'view'}
      headerRight={
        mode === 'view' && Boolean(onSave) ? (
          <Button variant="secondary" size="sm" onClick={() => setMode('edit')} leftIcon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />} title="Редактировать запись">
            <span className="hidden sm:inline">Редактировать</span>
          </Button>
        ) : undefined
      }
      headerExtra={headerExtra}
      footer={footer}
      formId={showCustomTab ? undefined : FORM_ID}
      onSubmit={handleSubmit}
      // Просмотр закрывается кликом мимо окна; форму правки так не потерять — только крестик, «Отмена» или Escape
      closeOnOverlay={mode === 'view'}
    >
      {showCustomTab ? (
        renderTabContent!(activeTab)
      ) : (
        <div className="space-y-4">
          {linkedBanner && mode === 'view' && (
            <div className="p-3.5 rounded-2xl bg-purple-50/80 dark:bg-purple-950/20 border border-purple-200/60 dark:border-purple-800/40 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center flex-shrink-0">
                  <Link2 className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">{linkedBanner.title}</div>
                  {linkedBanner.description && (
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{linkedBanner.description}</div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {linkedBanner.onNavigate && (
                  <Button variant="ghost" size="xs" className="bg-purple-500/10 hover:bg-purple-500/20 text-purple-600 dark:text-purple-400" onClick={linkedBanner.onNavigate}>
                    {linkedBanner.navigateLabel || 'Перейти'}
                  </Button>
                )}
                {linkedBanner.onUnlink && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400"
                    disabled={linkedBanner.isUnlinking}
                    onClick={linkedBanner.onUnlink}
                    leftIcon={
                      linkedBanner.isUnlinking ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                      )
                    }
                  >
                    {linkedBanner.unlinkLabel || 'Отвязать'}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Просмотр — две колонки и на телефоне (больше полей на экране), правка — одна колонка на телефоне */}
          <div className={cn('grid sm:grid-cols-2', mode === 'view' ? 'grid-cols-2 gap-x-2.5 gap-y-3 sm:gap-4' : 'grid-cols-1 gap-4')}>
            {visibleFields.map((field) => {
              const fieldKey = String(field.name);
              const val = formData[fieldKey];
              const isImmutable = Boolean(field.immutable);
              const isFull = field.fullWidth || field.type === 'textarea';

              return (
                <FormField
                  key={fieldKey}
                  htmlFor={!isImmutable && mode !== 'view' ? fieldKey : undefined}
                  className={isFull ? (mode === 'view' ? 'col-span-2' : 'sm:col-span-2') : undefined}
                  label={
                    <>
                      {isImmutable && <Lock className="w-3 h-3 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />}
                      <span>{field.label}</span>
                    </>
                  }
                  required={field.required && mode !== 'view' && !isImmutable}
                  labelRight={
                    isImmutable && !field.renderCustomView ? <span className="hidden sm:inline">клик для копирования</span> : undefined
                  }
                  hint={mode !== 'view' && !isImmutable ? field.helperText : undefined}
                >
                  <div className={fieldWarnings?.[fieldKey] ? 'rounded-xl ring-2 ring-amber-400/70 dark:ring-amber-500/60' : undefined}>
                    {isImmutable
                      ? renderImmutable(field, fieldKey, val)
                      : mode === 'view'
                      ? renderView(field, val)
                      : renderEdit(field, fieldKey, val)}
                  </div>
                  {renderFieldExtra?.(fieldKey, mode)}
                </FormField>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
