/**
 * Платный тариф продавца (правило 2-а): бонус за подключение и сопровождение начисляются только
 * при платном тарифе. Те же условия проверяет база — `crm_plan_is_paid` (066), начисляет только она;
 * здесь — для цены в карточках и предварительных расчетов в интерфейсе.
 */

const TRIAL_RE = /пробн/i;

/** Пробный тариф Sotka: в коде или названии тарифа есть «пробн» */
export function isTrialPlan(planId?: string | null, planName?: string | null): boolean {
  return TRIAL_RE.test(planId || '') || TRIAL_RE.test(planName || '');
}

/** Платный тариф: известен, не пробный и с ценой больше нуля */
export function isPaidPlan(plan: { plan_id?: string | null; plan_name?: string | null; price?: number | string | null } | null | undefined): boolean {
  if (!plan || (!plan.plan_id && !plan.plan_name)) return false;
  if (isTrialPlan(plan.plan_id, plan.plan_name)) return false;
  return Number(plan.price) > 0;
}

/** Цена для расчета бонуса: цена платного тарифа, иначе 0 (бонус ждет платного тарифа) */
export function paidPlanPrice(plan: { plan_id?: string | null; plan_name?: string | null; price?: number | string | null } | null | undefined): number {
  return isPaidPlan(plan) ? Number(plan!.price) : 0;
}
