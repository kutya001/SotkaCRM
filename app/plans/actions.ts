'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAnyPermission, requirePermission } from '@/lib/auth/check-role';
import { roundMoney } from '@/lib/utils/money';
import { todayISODate } from '@/lib/utils/format';
import { PLAN_READ_PERMISSIONS } from '@/lib/services/plans';

export interface PlanHistoryItem {
  history_id: string;
  plan_id: string;
  plan_name: string;
  old_price: number;
  new_price: number;
  changed_by: string | null;
  changed_at: string;
  changer?: {
    full_name: string;
    role: string;
  } | null;
}

export interface PlanPriceItem {
  price_id: string;
  plan_id: string;
  price: number;
  effective_from: string; // YYYY-MM-DD
  created_at: string;
  created_by: string | null;
}

/**
 * Получение истории периодов цен тарифа из plan_prices (plans.menu или connections.menu)
 */
export async function getPlanPrices(planId: string): Promise<PlanPriceItem[]> {
  try {
    await requireAnyPermission(PLAN_READ_PERMISSIONS);
  } catch {
    return [];
  }

  const { data, error } = await createAdminClient()
    .from('plan_prices')
    .select('*')
    .eq('plan_id', planId)
    .order('effective_from', { ascending: false });

  if (error || !data) return [];
  return data.map((d) => ({
    price_id: d.price_id,
    plan_id: d.plan_id,
    price: Number(d.price),
    effective_from: d.effective_from,
    created_at: d.created_at,
    created_by: d.created_by,
  }));
}

/**
 * Добавление или обновление цены тарифа для определенной даты (plans.manage)
 */
export async function upsertPlanPrice(
  planId: string,
  price: number,
  effectiveFrom: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { profile } = await requirePermission('plans.manage');
    const supabase = createAdminClient();

    if (!planId || !effectiveFrom || price <= 0) {
      return { success: false, error: 'Заполните корректную дату и стоимость' };
    }

    const roundedPrice = roundMoney(price);

    const { error } = await supabase.from('plan_prices').upsert(
      {
        plan_id: planId,
        price: roundedPrice,
        effective_from: effectiveFrom,
        created_by: profile.user_id,
      },
      { onConflict: 'plan_id,effective_from' }
    );

    if (error) {
      return { success: false, error: error.message };
    }

    // Если дата меньше или равна сегодняшней, обновляем и базовое поле price в plans
    const today = todayISODate();
    if (effectiveFrom <= today) {
      // Ищем самую свежую цену на сегодня
      const { data: latestPrice } = await supabase
        .from('plan_prices')
        .select('price')
        .eq('plan_id', planId)
        .lte('effective_from', today)
        .order('effective_from', { ascending: false })
        .limit(1)
        .single();

      if (latestPrice) {
        await supabase
          .from('plans')
          .update({ price: Number(latestPrice.price) })
          .eq('plan_id', planId);
      }
    }

    revalidateTag('plans');
    revalidatePath('/plans');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Удаление записи интервала цены тарифа (plans.manage)
 */
export async function deletePlanPrice(
  priceId: string,
  planId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePermission('plans.manage');
    const supabase = createAdminClient();

    // Проверяем, не является ли это единственной ценой тарифа
    const { count } = await supabase
      .from('plan_prices')
      .select('price_id', { count: 'exact', head: true })
      .eq('plan_id', planId);

    if (count && count <= 1) {
      return {
        success: false,
        error: 'Нельзя удалить единственную запись стоимости для этого тарифа',
      };
    }

    const { error } = await supabase
      .from('plan_prices')
      .delete()
      .eq('price_id', priceId);

    if (error) {
      return { success: false, error: error.message };
    }

    revalidateTag('plans');
    revalidatePath('/plans');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Получение истории изменений цен тарифа из plans_history (plans.menu или connections.menu)
 */
export async function getPlanHistory(planId: string): Promise<PlanHistoryItem[]> {
  try {
    await requireAnyPermission(PLAN_READ_PERMISSIONS);
  } catch {
    return [];
  }

  const { data, error } = await createAdminClient()
    .from('plans_history')
    .select(
      `
      *,
      changer:users!plans_history_changed_by_fkey(full_name, role)
    `
    )
    .eq('plan_id', planId)
    .order('changed_at', { ascending: false });

  if (error || !data) return [];
  return data as unknown as PlanHistoryItem[];
}
