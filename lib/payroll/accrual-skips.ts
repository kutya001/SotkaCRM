/**
 * Что единый движок начислений (`crm_accrue_connections`, 066, 072) не начислил и почему.
 * Счетчики приходят в ответе запуска и предпросмотра; здесь — разбор и тексты для сотрудников.
 */

export const ACCRUAL_SKIP_KEYS = [
  'connection_waiting_paid_plan',
  'connection_zero_rate',
  'connection_order_blocked',
  'maintenance_skipped_same_month',
  'maintenance_waiting_bonus',
  'maintenance_inactive_burned',
  'maintenance_zero_rate',
  'maintenance_no_staff',
] as const;

export type AccrualSkipKey = (typeof ACCRUAL_SKIP_KEYS)[number];
export type AccrualSkips = Record<AccrualSkipKey, number>;

/** Счетчики пропусков из ответа движка (нет ключа или не число — 0) */
export function parseAccrualSkips(raw: unknown): AccrualSkips {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = {} as AccrualSkips;
  for (const key of ACCRUAL_SKIP_KEYS) {
    const n = Number(src[key]);
    out[key] = Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  }
  return out;
}

const SKIP_TEXT: Record<AccrualSkipKey, (n: number) => string> = {
  connection_waiting_paid_plan: (n) =>
    `Бонус за подключение ждет платного тарифа: ${n} подкл. Начислится, когда продавец перейдет на платный тариф.`,
  connection_zero_rate: (n) =>
    `Бонус за подключение не начисляется по ${n} подкл.: у консультанта ставка 0%.`,
  connection_order_blocked: (n) =>
    `Бонус за подключение не начислен по ${n} подкл.: по продавцу уже есть сопровождение в этом или более раннем месяце.`,
  maintenance_skipped_same_month: (n) =>
    `Сопровождение не начислено по ${n} подкл.: оно начисляется только со следующего месяца после бонуса за подключение.`,
  maintenance_waiting_bonus: (n) =>
    `Сопровождение ждет бонуса за подключение: ${n} подкл. Сначала начислите бонус («Проверить бонусы за подключение»).`,
  maintenance_inactive_burned: (n) =>
    `Месяц сопровождения не начислен (сгорел) по ${n} подкл.: продавец в этом месяце неактивен или без платного тарифа.`,
  maintenance_zero_rate: (n) =>
    `Сопровождение не начисляется по ${n} подкл.: у консультанта ставка сопровождения 0%.`,
  maintenance_no_staff: (n) =>
    `Сопровождение не начислено по ${n} подкл.: сопровождающие отключены, а основного консультанта нет.`,
};

/** Пояснения по пропущенным начислениям — по строке на причину */
export function accrualSkipNotes(skips: Partial<AccrualSkips> | null | undefined): string[] {
  if (!skips) return [];
  return ACCRUAL_SKIP_KEYS.filter((k) => Number(skips[k]) > 0).map((k) => SKIP_TEXT[k](Number(skips[k])));
}
