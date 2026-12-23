/**
 * Свежесть данных продавцов из Sotka: когда реестр последний раз пройден до конца и не пора ли предупредить.
 * Файл чистый (без импортов): используется на странице и в scripts/verify-fresh-data.mjs.
 */

export interface SellersSyncInfo {
  /** Когда реестр Sotka последний раз пройден до конца; null — ни разу */
  synced_at: string | null;
  /** Незаконченный проход: сколько продавцов пройдено и сколько всего; null — проход закончен */
  progress: { passed: number; total: number } | null;
  /** Последний запуск не смог сохранить данные */
  failed: boolean;
}

/** Синхронизация идет раз в сутки; запас — на сдвиг запуска */
export const SYNC_STALE_MS = 36 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function daysText(n: number): string {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return `${n} дней`;
  if (ones === 1) return `${n} день`;
  if (ones >= 2 && ones <= 4) return `${n} дня`;
  return `${n} дней`;
}

/** Предупреждение о данных Sotka; null — данные свежие */
export function sellersSyncWarning(info: SellersSyncInfo, now: number): string | null {
  const syncedAt = info.synced_at ? Date.parse(info.synced_at) : NaN;
  const parts: string[] = [];
  if (Number.isNaN(syncedAt)) parts.push('Данные из Sotka еще не загружались полностью.');
  else if (now - syncedAt > SYNC_STALE_MS) {
    parts.push(`Данные из Sotka не обновлялись ${daysText(Math.max(1, Math.floor((now - syncedAt) / DAY_MS)))}: тариф, баланс и активность могли измениться.`);
  }
  if (info.failed) parts.push('Последняя синхронизация завершилась ошибкой.');
  else if (info.progress) parts.push(`Последняя синхронизация прошла не весь реестр: ${info.progress.passed} из ${info.progress.total}.`);
  return parts.length > 0 ? parts.join(' ') : null;
}
