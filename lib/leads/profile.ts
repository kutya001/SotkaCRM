/**
 * Анкета лида (миграция 052): название точки, имя владельца, адрес и желаемый тариф —
 * ссылка на справочник тарифов `plans`. Используется маршрутами лидов, схемами zod и страницей «Лиды».
 * Файл чистый (без импортов): проверяется скриптом verify-lead-status-rules.
 */

export const LEAD_PROFILE_FIELDS = ['point_name', 'owner_name', 'address', 'preferred_plan_id'] as const;
export type LeadProfileField = (typeof LEAD_PROFILE_FIELDS)[number];

/** Длина полей — те же ограничения стоят в CHECK миграции 052 */
export const LEAD_PROFILE_MAX: Record<LeadProfileField, number> = {
  point_name: 200,
  owner_name: 150,
  address: 300,
  preferred_plan_id: 50,
};

export const LEAD_PROFILE_LABELS: Record<LeadProfileField, string> = {
  point_name: 'Название точки',
  owner_name: 'Имя владельца',
  address: 'Адрес',
  preferred_plan_id: 'Желаемый тариф',
};

/** Колонка анкеты лида (для запасного режима до миграции 052) */
export function isLeadProfileColumn(name: string | null | undefined): boolean {
  return Boolean(name && (LEAD_PROFILE_FIELDS as readonly string[]).includes(name));
}

/** Тариф из справочника для выбора в карточке лида */
export interface LeadPlanOption {
  plan_id: string;
  plan_name: string;
  price: number;
  billing_period: string;
  is_active: boolean;
}

/** «1 499 сом в месяц» */
export function planPriceLabel(plan: Pick<LeadPlanOption, 'price' | 'billing_period'>): string {
  const price = Number(plan.price);
  const amount = Number.isFinite(price)
    ? Math.round(price)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
    : '—';
  const period = (plan.billing_period || '').trim().toLowerCase();
  const per = period === 'месяц' ? 'в месяц' : period === 'год' ? 'в год' : period ? `/ ${period}` : '';
  return `${amount} сом${per ? ` ${per}` : ''}`;
}

/** «Премиум — 2 599 сом в месяц» (неактивный тариф помечается) */
export function planOptionLabel(plan: LeadPlanOption): string {
  return `${plan.plan_name} — ${planPriceLabel(plan)}${plan.is_active ? '' : ' (не действует)'}`;
}

/**
 * Тарифы для выпадающего списка: действующие по цене, а неактивный — только если он уже выбран у лида.
 */
export function planSelectOptions(plans: LeadPlanOption[], currentPlanId?: string | null): LeadPlanOption[] {
  return plans
    .filter((p) => p.is_active || p.plan_id === currentPlanId)
    .sort((a, b) => Number(a.price) - Number(b.price) || a.plan_name.localeCompare(b.plan_name, 'ru'));
}

/**
 * Поля «Уточнить данные клиента» (окно встречи, звонка и пробного периода; право — как на статус):
 * имя клиента и анкета 052. Номер телефона сюда не входит — его меняет только право leads.edit_phone.
 */
export const LEAD_CLARIFY_FIELDS = ['client_name', ...LEAD_PROFILE_FIELDS] as const;
export type LeadClarifyField = (typeof LEAD_CLARIFY_FIELDS)[number];

/** Имя клиента — обязательное поле лида: при уточнении его можно изменить, но не очистить */
export const CLIENT_NAME_MIN = 2;
export const CLIENT_NAME_MAX = 200;

export type LeadProfileValues = Record<LeadClarifyField, string | null>;

/** Короткие подписи для записи в истории комментариев */
const PROFILE_SHORT_LABELS: Record<LeadClarifyField, string> = {
  client_name: 'имя',
  point_name: 'точка',
  owner_name: 'владелец',
  address: 'адрес',
  preferred_plan_id: 'тариф',
};

/** Значение поля анкеты: обрезанная строка, пустое — null */
export function normalizeProfileValue(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

/** Имя клиента и анкета лида из строки (поля, которых нет, — null) */
export function pickLeadProfile(row: Partial<Record<LeadClarifyField, unknown>> | null | undefined): LeadProfileValues {
  return Object.fromEntries(LEAD_CLARIFY_FIELDS.map((f) => [f, normalizeProfileValue(row?.[f])])) as LeadProfileValues;
}

/**
 * Изменившиеся поля (имя клиента и анкета): учитываются только поля, присланные в `next`;
 * сравнение — после обрезки пробелов, пустое значение равно null. Пустое имя клиента не считается
 * изменением (имя обязательно и не очищается).
 */
export function diffLeadProfile(
  before: Partial<Record<LeadClarifyField, unknown>> | null | undefined,
  next: Partial<Record<LeadClarifyField, unknown>>
): Partial<LeadProfileValues> {
  const changes: Partial<LeadProfileValues> = {};
  for (const field of LEAD_CLARIFY_FIELDS) {
    if (!(field in next) || next[field] === undefined) continue;
    const value = normalizeProfileValue(next[field]);
    if (field === 'client_name' && !value) continue;
    if (value !== normalizeProfileValue(before?.[field])) changes[field] = value;
  }
  return changes;
}

/**
 * Запись об уточнении анкеты для истории комментариев:
 * «Уточнено: точка «Береке», адрес «Ленина 5», тариф «Премиум»»; очищенное поле — «владелец: —».
 * planName — название тарифа по коду (иначе выводится код).
 */
export function describeProfileChanges(
  changes: Partial<LeadProfileValues>,
  planName?: (planId: string) => string | null | undefined
): string | null {
  const parts: string[] = [];
  for (const field of LEAD_CLARIFY_FIELDS) {
    if (!(field in changes)) continue;
    const value = changes[field];
    const label = PROFILE_SHORT_LABELS[field];
    if (!value) {
      parts.push(`${label}: —`);
      continue;
    }
    const shown = field === 'preferred_plan_id' ? planName?.(value) || value : value;
    parts.push(`${label} «${shown}»`);
  }
  return parts.length ? `Уточнено: ${parts.join(', ')}` : null;
}

