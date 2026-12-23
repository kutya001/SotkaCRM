/**
 * Ставка сотрудника из `get_employee_rate_on_month` (набор строк; пусто — ставка не задана).
 * 0% — это «не начислять», поэтому значения по умолчанию подставляются только при отсутствии ставки.
 * То же правило в базе — `crm_connection_rates` (072). Файл чистый: его импортируют скрипты проверки.
 */

export const DEFAULT_CONNECTION_PERCENT = 30;
export const DEFAULT_MAINTENANCE_PERCENT = 10;

/** Процент: число от нуля (0 — тоже ставка), иначе значение по умолчанию */
export function percentOr(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function rateFromRpc(raw: unknown): { connectionPercent: number; maintenancePercent: number } {
  const row = (Array.isArray(raw) ? raw[0] : raw) as
    | { connection_percent?: unknown; maintenance_percent?: unknown }
    | null
    | undefined;
  return {
    connectionPercent: percentOr(row?.connection_percent, DEFAULT_CONNECTION_PERCENT),
    maintenancePercent: percentOr(row?.maintenance_percent, DEFAULT_MAINTENANCE_PERCENT),
  };
}
