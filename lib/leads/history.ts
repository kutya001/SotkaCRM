/**
 * Журнал изменений лида (lead_events, миграция 057): подписи полей и текст событий для ленты
 * «История и комментарии». Файл чистый: используется окном в браузере и проверкой verify-lead-funnel.
 */
import { formatDateTime } from '../utils/format.ts';
import { formatPhoneDisplay } from '../utils/phone.ts';

/** Поля, которые пишет триггер trg_leads_log_event, в порядке показа */
export const LEAD_HISTORY_FIELDS: Record<string, string> = {
  status: 'Статус',
  assigned_to: 'Ответственный',
  client_name: 'Имя клиента',
  phone: 'Телефон',
  country_code: 'Код страны',
  instagram: 'Instagram',
  point_name: 'Название точки',
  owner_name: 'Имя владельца',
  address: 'Адрес',
  preferred_plan_id: 'Желаемый тариф',
  meeting_at: 'Встреча',
  next_contact_at: 'Перезвонить',
  postponed_until: 'Вернуться к клиенту',
  trial_until: 'Пробный период до',
  cancel_reason: 'Причина отмены',
  seller_phone: 'Продавец',
};

const DATE_FIELDS = new Set(['meeting_at', 'next_contact_at', 'postponed_until', 'trial_until']);

export interface LeadEventDto {
  event_id: string;
  lead_id: string;
  event_type: 'created' | 'updated';
  created_at: string;
  /** Кто изменил; null — система (синхронизация, автоматическое действие) */
  actor: { user_id: string; name: string; color: string | null } | null;
  /** {поле: [было, стало]} */
  changes: Record<string, [unknown, unknown]>;
}

export interface HistoryLookups {
  /** Имя сотрудника по id (короткое, если задано) */
  userName?: (id: string) => string | null | undefined;
  /** Название тарифа по коду */
  planName?: (id: string) => string | null | undefined;
}

export interface HistoryLine {
  field: string;
  label: string;
  from: string;
  to: string;
}

export interface HistoryEventView {
  title: string;
  lines: HistoryLine[];
}

/** Значение поля для показа: дата без секунд, телефон, имя сотрудника, тариф; пусто — «—» */
export function formatHistoryValue(field: string, value: unknown, lookups: HistoryLookups = {}): string {
  if (value === null || value === undefined || value === '') return '—';
  const text = String(value);
  if (DATE_FIELDS.has(field)) {
    const formatted = formatDateTime(text);
    return formatted === '—' ? text : formatted.slice(0, 18);
  }
  if (field === 'phone') return formatPhoneDisplay(text, '996');
  if (field === 'seller_phone') return formatPhoneDisplay(text);
  if (field === 'assigned_to') return lookups.userName?.(text) || 'Сотрудник';
  if (field === 'preferred_plan_id') return lookups.planName?.(text) || text;
  if (field === 'country_code') return `+${text}`;
  return text;
}

/** Заголовок и строки «было → стало» для события журнала */
export function describeLeadEvent(event: Pick<LeadEventDto, 'event_type' | 'changes'>, lookups: HistoryLookups = {}): HistoryEventView {
  // При создании код страны виден в номере телефона — отдельной строкой не показываем
  const fields = Object.keys(LEAD_HISTORY_FIELDS).filter(
    (f) => f in (event.changes || {}) && !(event.event_type === 'created' && f === 'country_code')
  );
  const lines = fields.map((field) => {
    const [from, to] = event.changes[field];
    return {
      field,
      label: LEAD_HISTORY_FIELDS[field],
      from: formatHistoryValue(field, from, lookups),
      to: formatHistoryValue(field, to, lookups),
    };
  });

  let title: string;
  if (event.event_type === 'created') {
    title = 'Лид создан';
  } else if ('seller_phone' in event.changes) {
    title = event.changes.seller_phone[1] ? 'Привязан к продавцу' : 'Отвязан от продавца';
  } else if ('status' in event.changes) {
    title = 'Смена статуса';
  } else if (fields.length === 1 && fields[0] === 'assigned_to') {
    title = 'Смена ответственного';
  } else if (fields.every((f) => DATE_FIELDS.has(f))) {
    title = 'Перенос даты';
  } else {
    title = 'Изменение данных';
  }
  return { title, lines };
}
