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
