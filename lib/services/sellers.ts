import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';

type SellerRow = Database['public']['Tables']['sellers']['Row'];

/**
 * Область видимости продавцов без права «sellers.view_all» (фильтр PostgREST для .or()):
 * свои (manager_id = я) и свободные одобренные (manager_id IS NULL AND moderation = 'approved').
 */
export function sellersOwnScopeFilter(userId: string): string {
  return `manager_id.eq.${userId},and(manager_id.is.null,moderation.eq.approved)`;
}

/** Попадает ли карточка продавца в область видимости сотрудника */
export function isSellerInScope(
  ctx: { canViewAll: (module: string) => boolean; profile: { user_id: string } },
  seller: { manager_id: string | null; moderation: string }
): boolean {
  if (ctx.canViewAll('sellers')) return true;
  if (seller.manager_id === ctx.profile.user_id) return true;
  return seller.manager_id === null && seller.moderation === 'approved';
}

/** Безопасно декодирует параметр маршрута (телефон «+996...» может прийти как «%2B996...») */
function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

/**
 * Поиск продавца по ключу из URL: ID организации Sotka HQ (organization_id) или телефон.
 *
 * В таблице sellers нет колонки seller_id, поэтому прежний фильтр
 * `.or('seller_id.eq.…,seller_phone.eq.…')` возвращал ошибку и продавец «не находился».
 * Фильтры через .eq, а не строковый .or(): значение из URL не попадает в синтаксис PostgREST.
 */
export async function findSellerByKey<K extends keyof SellerRow>(
  supabase: SupabaseClient<Database>,
  rawKey: string,
  columns: readonly K[]
): Promise<Pick<SellerRow, K> | null> {
  const key = decodeKey(rawKey);
  if (!key) return null;

  const select = columns.join(', ');

  for (const field of ['organization_id', 'seller_phone'] as const) {
    const { data, error } = await supabase
      .from('sellers')
      .select(select)
      .eq(field, key)
      .limit(1);

    if (error) throw error;
    if (data && data.length > 0) {
      return data[0] as unknown as Pick<SellerRow, K>;
    }
  }

  return null;
}
