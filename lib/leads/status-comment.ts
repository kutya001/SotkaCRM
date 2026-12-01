/**
 * Комментарий при смене статуса лида: что записать в историю комментариев (lead_comments, 048).
 * Используется маршрутами /status и /batch и окном смены статуса (components/leads/LeadStatusDialog).
 *
 * Запись в историю появляется, когда сотрудник написал комментарий или уточнил анкету клиента
 * (встреча, звонок), а при отмене — всегда (причина отмены). Иначе смена статуса историю не трогает,
 * и последний комментарий лида в реестре остается прежним.
 */
import { formatDateTime } from '../utils/format.ts';

/** Длина комментария в окне смены статуса (вся запись истории — не длиннее 4000 символов) */
export const STATUS_NOTE_MAX_LENGTH = 3000;

export interface StatusCommentInput {
  status: string;
  /** Текст сотрудника из окна смены статуса */
  comment?: string | null;
  /** Дата встречи или следующего контакта (ISO) */
  date?: string | null;
  /** Причина отмены целиком, как в leads.cancel_reason («Дорого: …») */
  cancelReason?: string | null;
  /** Перенос даты без смены статуса */
  reschedule?: boolean;
  /** Уточнение анкеты клиента при встрече или звонке («Уточнено: точка «…», адрес «…»») */
  profileNote?: string | null;
  /** Пояснение в скобках, если даты нет: «продавец +996 …», «отвязан от продавца …» */
  detail?: string | null;
}

/** «30.11.2026 - 16:00» — без секунд, часовой пояс Бишкека */
function shortDateTime(iso: string): string {
  const full = formatDateTime(iso);
  return full === '—' ? '' : full.slice(0, 18);
}

/**
 * Текст записи истории при смене статуса; null — записывать нечего.
 * «Статус «Нет ответа»: Не берет трубку», «Статус «Встреча» (30.11.2026 - 16:00): …»,
 * «Встреча перенесена на 01.12.2026 - 10:00: …», «Статус «Отмена». Причина — Дорого».
 */
export function buildStatusComment(input: StatusCommentInput): string | null {
  const note = (input.comment || '').trim();
  const profileNote = (input.profileNote || '').trim();
  const when = input.date ? shortDateTime(input.date) : '';
  // Комментарий сотрудника, затем — что уточнено в анкете клиента
  const withNote = (head: string) => {
    const text = note ? `${head}: ${note}` : head;
    return profileNote ? `${text.replace(/[.\s]+$/, '')}. ${profileNote}` : text;
  };

  if (input.status === 'Отмена') {
    const reason = (input.cancelReason || '').trim();
    const head = reason ? `Статус «Отмена». Причина — ${reason}` : 'Статус «Отмена»';
    return note && note !== reason ? `${head}. ${note}` : head;
  }

  if (!note && !profileNote) return null;

  const trial = input.status === 'Пробный период';
  const postponed = input.status === 'Отложен';
  if (input.reschedule && when) {
    return withNote(
      input.status === 'Встреча'
        ? `Встреча перенесена на ${when}`
        : trial
        ? `Пробный период продлен до ${when}`
        : postponed
        ? `Возврат к клиенту перенесен на ${when}`
        : `Звонок перенесен на ${when}`
    );
  }
  const detail = (input.detail || '').trim();
  const bracket = when ? (trial ? `до ${when}` : postponed ? `вернуться ${when}` : when) : detail;
  return withNote(bracket ? `Статус «${input.status}» (${bracket})` : `Статус «${input.status}»`);
}

/** Быстрые фразы для комментария в окне смены статуса: нажатие добавляет фразу в поле */
export const STATUS_QUICK_NOTES: Partial<Record<string, readonly string[]>> = {
  'Нет ответа': ['Не берет трубку', 'Сбросил звонок', 'Номер недоступен', 'Написал в WhatsApp'],
  'Обработан': ['Рассказал о тарифах', 'Отправил информацию в WhatsApp', 'Интересуется, ждет звонка'],
  'Назначен': ['Передаю консультанту', 'Клиент ждет звонка'],
  'Встреча': ['Выезд к клиенту', 'Видеозвонок', 'Клиент подтвердил время'],
  'Перезвонить': ['Думает', 'Обсудит с партнером', 'Просил перезвонить позже', 'Сравнивает с другими'],
  'Отложен': ['После сезона', 'Нет денег сейчас', 'Открывает точку позже', 'Попросил вернуться через месяц'],
  'Пробный период': ['Зарегистрировался на пробный тариф', 'Показал кабинет', 'Помог добавить товары', 'Напомнить об оплате'],
};

/** Добавить быструю фразу к уже написанному комментарию */
export function appendQuickNote(current: string, phrase: string): string {
  const text = current.trim();
  if (!text) return phrase;
  if (text.split(/[.;]\s*/).some((part) => part.trim() === phrase)) return current;
  return `${text.replace(/[.\s]+$/, '')}. ${phrase}`;
}
