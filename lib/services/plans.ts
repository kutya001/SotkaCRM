/** Тарифы: список, создание, правка и удаление (маршруты /api/v1/plans) */
import { revalidatePath, revalidateTag, unstable_cache } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAnyPermission, requirePermission } from '@/lib/auth/check-role';
import { PlanUpdateSchema } from '@/lib/validations';
import { roundMoney } from '@/lib/utils/money';
import type { UserRole } from '@/types/database.types';
import { todayISODate } from '@/lib/utils/format';

/** Чтение тарифов нужно и модулю подключений (выбор тарифа при оформлении) */
export const PLAN_READ_PERMISSIONS = ['plans.menu', 'connections.menu'];

export interface PlanItem {
  plan_id: string;
  plan_name: string;
  price: number;
  billing_period: string;
  description: string | null;
  is_active: boolean;
  updated_at: string;
}

/**
 * Кэшированная выборка каталога тарифов через unstable_cache
 */
const fetchCachedPlans = unstable_cache(
  async () => {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from('plans')
      .select('*')
      .order('price', { ascending: true });

    if (error) {
      return { plans: [], error: error.message };
    }

    return { plans: (data as PlanItem[]) || [] };
  },
  ['plans-list'],
  { tags: ['plans'], revalidate: 300 }
);

/**
 * Получение каталога тарифов (plans.menu или connections.menu)
 */
export async function getPlans(): Promise<{
  plans: PlanItem[];
  currentUserRole?: UserRole;
  error?: string;
}> {
  let currentUserRole: UserRole;
  try {
    const { profile } = await requireAnyPermission(PLAN_READ_PERMISSIONS);
    currentUserRole = profile.role;
  } catch (err: any) {
    return { plans: [], error: err?.message || 'Недостаточно прав' };
  }

  const cached = await fetchCachedPlans();
  return { plans: cached.plans, currentUserRole, error: cached.error };
}

/**
 * Обновление параметров тарифа (plans.manage)
 * При смене price срабатывает триггер audit_plan_price_trigger
 * и фиксируется запись в plan_prices с датой начала действия
 */
export async function updatePlan(
  planId: string,
  data: {
    plan_name: string;
    price: number;
    billing_period: string;
    description?: string | null;
    is_active: boolean;
    effective_from?: string; // YYYY-MM-DD
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const { profile } = await requirePermission('plans.manage');
    const supabase = createAdminClient();

    const parsed = PlanUpdateSchema.safeParse(data);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0].message };
    }

    const valid = parsed.data;
    const roundedPrice = roundMoney(valid.price);

    const { error } = await supabase
      .from('plans')
      .update({
        plan_name: valid.plan_name,
        price: roundedPrice,
        billing_period: valid.billing_period,
        description: valid.description ?? null,
        is_active: valid.is_active,
        updated_at: new Date().toISOString(),
      })
      .eq('plan_id', planId);

    if (error) {
      return { success: false, error: error.message };
    }

    // Сохраняем в версионирование по датам (plan_prices)
    const effectiveFrom = data.effective_from || todayISODate();
    await supabase.from('plan_prices').upsert(
      {
        plan_id: planId,
        price: roundedPrice,
        effective_from: effectiveFrom,
        created_by: profile.user_id,
      },
      { onConflict: 'plan_id,effective_from' }
    );

    revalidateTag('plans');
    revalidatePath('/plans');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка обновления тарифа' };
  }
}

/**
 * Создание нового тарифа (plans.manage)
 */
export async function createPlan(data: {
  plan_id: string;
  plan_name: string;
  price: number;
  billing_period: string;
  description?: string | null;
  is_active: boolean;
  effective_from?: string; // YYYY-MM-DD
}): Promise<{ success: boolean; error?: string }> {
  try {
    const { profile } = await requirePermission('plans.manage');
    const supabase = createAdminClient();

    if (!data.plan_id || data.plan_id.trim().length < 2) {
      return { success: false, error: 'Идентификатор тарифа должен содержать не менее 2 символов' };
    }

    const parsed = PlanUpdateSchema.safeParse(data);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0].message };
    }

    const valid = parsed.data;
    const planId = data.plan_id.toUpperCase().trim();
    const roundedPrice = roundMoney(valid.price);

    const { error } = await supabase.from('plans').insert({
      plan_id: planId,
      plan_name: valid.plan_name,
      price: roundedPrice,
      billing_period: valid.billing_period,
      description: valid.description ?? null,
      is_active: valid.is_active,
    });

    if (error) {
      return { success: false, error: error.message };
    }

    // Сохраняем начальную цену в plan_prices
    const effectiveFrom = data.effective_from || todayISODate();
    await supabase.from('plan_prices').insert({
      plan_id: planId,
      price: roundedPrice,
      effective_from: effectiveFrom,
      created_by: profile.user_id,
    });

    revalidateTag('plans');
    revalidatePath('/plans');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка создания тарифа' };
  }
}

/**
 * Удаление тарифа (plans.manage)
 * Выполняется проверка на использование в таблицах sellers и connections
 */
export async function deletePlan(planId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePermission('plans.manage');
    const supabase = createAdminClient();

    if (!planId) {
      return { success: false, error: 'Не указан идентификатор тарифа' };
    }

    // 1. Проверяем использование в sellers
    const { count: sellersCount, error: sellersErr } = await supabase
      .from('sellers')
      .select('seller_phone', { count: 'exact', head: true })
      .eq('plan_id', planId);

    if (sellersErr) {
      return { success: false, error: sellersErr.message };
    }

    if (sellersCount && sellersCount > 0) {
      return {
        success: false,
        error: `Тариф используется у ${sellersCount} продавцов. Удаление заблокировано для сохранения целостности.`,
      };
    }

    // 2. Проверяем использование в connections
    const { count: connCount, error: connErr } = await supabase
      .from('connections')
      .select('connection_id', { count: 'exact', head: true })
      .eq('plan_id', planId);

    if (connErr) {
      return { success: false, error: connErr.message };
    }

    if (connCount && connCount > 0) {
      return {
        success: false,
        error: `Тариф зафиксирован в ${connCount} подключениях. Удаление заблокировано.`,
      };
    }

    // 3. Удаляем связанную историю цен
    await supabase.from('plans_history').delete().eq('plan_id', planId);

    // 4. Удаляем сам тариф
    const { error: deleteErr } = await supabase.from('plans').delete().eq('plan_id', planId);

    if (deleteErr) {
      return { success: false, error: deleteErr.message };
    }

    revalidateTag('plans');
    revalidatePath('/plans');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Ошибка при удалении тарифа' };
  }
}
