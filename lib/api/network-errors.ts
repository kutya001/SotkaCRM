/**
 * Ошибки сети и ответы сервера — по-русски. Браузеры пишут «Failed to fetch» (Chrome), «Load failed» (Safari),
 * «NetworkError when attempting to fetch resource.» (Firefox); страницы ошибок шлюза приходят HTML с английским
 * статусом («Bad Gateway»). Файл чистый: используется клиентом API, уведомлениями и scripts/verify-consultant-phone.mjs.
 */

export const NETWORK_ERROR_MESSAGE = 'Нет связи с сервером. Проверьте интернет и повторите.';

const NETWORK_PATTERNS = [
  /^failed to fetch$/i,
  /^load failed$/i,
  /networkerror when attempting to fetch resource/i,
  /^network request failed$/i,
  /^fetch failed$/i,
  /^the internet connection appears to be offline/i,
  /^the network connection was lost/i,
];

/** Запрос не дошел до сервера (нет сети, обрыв связи) */
export function isNetworkFailure(err: unknown): boolean {
  if (!err) return false;
  const message = typeof err === 'string' ? err : String((err as { message?: unknown }).message ?? '');
  return NETWORK_PATTERNS.some((re) => re.test(message.trim()));
}

/** Понятный текст по коду ответа, когда сервер не прислал своего сообщения */
export function httpStatusMessage(status: number): string {
  if (status === 401) return 'Сессия истекла — войдите снова.';
  if (status === 403) return 'Недостаточно прав для этого действия.';
  if (status === 404) return 'Не найдено: запись удалена или адрес устарел.';
  if (status === 408 || status === 504) return 'Сервер не ответил вовремя. Повторите через минуту.';
  if (status === 413) return 'Слишком большой запрос — уменьшите объем данных.';
  if (status === 429) return 'Слишком много запросов. Подождите немного и повторите.';
  if (status === 502 || status === 503) return 'Сервер временно недоступен. Повторите через минуту.';
  if (status >= 500) return 'Ошибка на сервере. Повторите позже.';
  return 'Не удалось выполнить запрос.';
}

/** Текст ошибки для сотрудника: сетевые сбои браузера — по-русски, остальное — как есть */
export function humanizeErrorMessage(message: string): string {
  return isNetworkFailure(message) ? NETWORK_ERROR_MESSAGE : message;
}
