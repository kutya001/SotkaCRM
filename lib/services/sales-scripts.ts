/**
 * Шаблоны скриптов продаж и тарифы для них с правками администратора (миграция 053).
 * Объединение с шаблонами из кода — lib/sales/catalog.ts. Права проверяет вызывающий код:
 * чтение — leads.scripts, изменения — leads.scripts_manage.
 *
 * До миграции 053 таблиц нет: каталог отдается по умолчанию (storage_ready: false), изменения недоступны.
 */
import { randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isMissingRelationError } from '@/lib/supabase/missing';
import { buildDefaultScripts } from '@/lib/sales/scripts';
import { buildSalesCatalog, type SalesCatalog, type ScriptRow, type TariffRow } from '@/lib/sales/catalog';

export class SalesScriptsStorageError extends Error {
  code = 'MIGRATION_REQUIRED';
  constructor() {
    super('Редактирование шаблонов включится после обновления базы: примените миграцию 053_sales_scripts_editable.sql');
  }
}

/** Каталог: тарифы и шаблоны с правками; скрытые — только по запросу (для администратора) */
export async function loadSalesCatalog(options: { includeHidden?: boolean } = {}): Promise<SalesCatalog> {
  const admin = createAdminClient();
  const [scriptsRes, tariffsRes] = await Promise.all([
    admin
      .from('sales_scripts')
      .select('script_id, category, stage, title, body, tags, sort_order, is_active, is_custom, updated_at, updated_by'),
    admin
      .from('sales_tariffs')
      .select('tariff_id, name, price, period_days, points, employees, messages_per_month, modules, features, updated_at'),
  ]);

  const missing = isMissingRelationError(scriptsRes.error) || isMissingRelationError(tariffsRes.error);
  if (missing) return buildSalesCatalog([], [], { includeHidden: options.includeHidden, storageReady: false });
  if (scriptsRes.error) throw scriptsRes.error;
  if (tariffsRes.error) throw tariffsRes.error;

  return buildSalesCatalog((scriptsRes.data || []) as ScriptRow[], (tariffsRes.data || []) as TariffRow[], {
    includeHidden: options.includeHidden,
  });
}

function rethrow(error: unknown): never {
  if (isMissingRelationError(error)) throw new SalesScriptsStorageError();
  throw error;
}

export interface ScriptInput {
  category: string;
  stage: string;
  title: string;
  body: string;
  tags: string[];
  is_active: boolean;
}

/** Сохранить шаблон: стандартный — как правку с тем же id, свой — по его id */
export async function saveSalesScript(scriptId: string, input: ScriptInput, userId: string): Promise<void> {
  const isDefault = buildDefaultScripts().some((s) => s.id === scriptId);
  const admin = createAdminClient();
  if (!isDefault) {
    const { data: existing, error } = await admin
      .from('sales_scripts')
      .select('script_id, is_custom')
      .eq('script_id', scriptId)
      .maybeSingle();
    if (error) rethrow(error);
    if (!existing) throw Object.assign(new Error('Шаблон не найден'), { code: 'NOT_FOUND' });
  }
  const { error } = await admin.from('sales_scripts').upsert(
    {
      script_id: scriptId,
      ...input,
      is_custom: !isDefault,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'script_id' }
  );
  if (error) rethrow(error);
}

/** Новый свой шаблон в конце раздела */
export async function createSalesScript(input: ScriptInput, userId: string): Promise<string> {
  const admin = createAdminClient();
  const scriptId = `custom-${randomBytes(5).toString('hex')}`;
  const { data: last, error: orderError } = await admin
    .from('sales_scripts')
    .select('sort_order')
    .eq('is_custom', true)
    .order('sort_order', { ascending: false })
    .limit(1);
  if (orderError) rethrow(orderError);
  const { error } = await admin.from('sales_scripts').insert({
    script_id: scriptId,
    ...input,
    is_custom: true,
    sort_order: (last?.[0]?.sort_order ?? 0) + 10,
    updated_by: userId,
  });
  if (error) rethrow(error);
  return scriptId;
}

/** Вернуть стандартный шаблон к исходному тексту или удалить свой шаблон */
export async function resetSalesScript(scriptId: string): Promise<void> {
  const { error } = await createAdminClient().from('sales_scripts').delete().eq('script_id', scriptId);
  if (error) rethrow(error);
}

export interface TariffInput {
  name: string;
  price: number;
  period_days: number;
  points: number;
  employees: number;
  messages_per_month: number | null;
  modules: string[];
  features: string[];
}

/** Сохранить параметры тарифа (basic / premium / business) */
export async function saveSalesTariff(tariffId: string, input: TariffInput, userId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from('sales_tariffs')
    .upsert(
      { tariff_id: tariffId, ...input, updated_by: userId, updated_at: new Date().toISOString() },
      { onConflict: 'tariff_id' }
    );
  if (error) rethrow(error);
}

/** Вернуть тариф к значениям по умолчанию */
export async function resetSalesTariff(tariffId: string): Promise<void> {
  const { error } = await createAdminClient().from('sales_tariffs').delete().eq('tariff_id', tariffId);
  if (error) rethrow(error);
}
