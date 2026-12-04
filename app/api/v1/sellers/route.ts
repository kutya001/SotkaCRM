import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { listSellersRegistryPage } from '@/lib/services/sellers-registry';
import { PG_UUID_REGEX } from '@/lib/validations';
import { formatSellerPhone } from '@/lib/sotka/normalizers';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('sellers.menu');
    const { searchParams } = new URL(req.url);

    // Консультант из фильтра: свой, без консультанта или идентификатор сотрудника
    const manager = searchParams.get('manager');
    if (manager && !['all', 'my', 'unassigned'].includes(manager) && !PG_UUID_REGEX.test(manager)) {
      return apiError('Неверный идентификатор консультанта', 'VALIDATION_ERROR', 400);
    }

    // Права роли могут превышать базовую RLS-роль: сервисный клиент + область данных в сервисе
    const page = await listSellersRegistryPage({
      scopeUserId: ctx.canViewAll('sellers') ? null : ctx.profile.user_id,
      meId: ctx.profile.user_id,
      params: searchParams,
    });
    return apiSuccess(page);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requirePermission('sellers.create');
    const supabase = createAdminClient();
    const body = await req.json();

    // Ключ продавца — единый формат «+996XXXXXXXXX», как у синхронизации Sotka
    const cleanPhone = formatSellerPhone(body.seller_phone || '');
    if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 6) {
      return apiError('Укажите корректный номер телефона продавца', 'INVALID_PHONE', 422);
    }

    const insertPayload = {
      seller_phone: cleanPhone,
      seller_name: (body.seller_name || 'Без имени').trim(),
      store: (body.store || 'Без названия').trim(),
      balance: Number(body.balance) || 0,
      plan_name: body.plan_name || '',
      plan_id: body.plan_id || null,
      moderation: body.moderation || 'pending',
      is_active: body.is_active ?? true,
      outlets_count: Number(body.outlets_count) || 1,
      employees_count: Number(body.employees_count) || 1,
      brands: body.brands || null,
      manager_id: body.manager_id || null,
      synced_at: new Date().toISOString(),
      registered_at: new Date().toISOString(),
    };

    const { data: newSeller, error } = await supabase
      .from('sellers')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error) throw error;

    return apiSuccess(newSeller, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
