/**
 * Синхронизация реестра продавцов из Sotka HQ — один путь для кнопки «Синхронизировать» (POST /api/v1/sellers/sync)
 * и ночного Vercel Cron (/api/sync/sotka). Вызывается только после проверки прав (sellers.sync или CRON_SECRET).
 *
 * Курсор (`sotka_sync_state`, миграция 067): если реестр не уложился в бюджет времени, следующий запуск продолжает
 * с той же позиции, а не начинает сначала; после последней страницы курсор возвращается в 0.
 * Поля продавца из Sotka (имя, магазин, тариф, баланс, модерация, активность, точки, сотрудники) CRM не правит —
 * их перезаписывает синхронизация. manager_id — локальное назначение CRM: в upsert не передается.
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchSellerDetail, fetchSellersOverview } from '@/lib/services/sotka-api';
import { refreshSellersHqTotals } from '@/lib/services/hq-totals';
import {
  extractSellerDetailRegisteredAt,
  normalizeSotkaSeller,
  parseDateToISO,
  resolveSotkaPlan,
  type SotkaSellerOverviewItem,
} from '@/lib/sotka';
import type { SellersSyncInfo } from '@/lib/sellers/sync-status';
import type { Database } from '@/types/database.types';

type SellerInsert = Database['public']['Tables']['sellers']['Insert'];
type PlanInsert = Database['public']['Tables']['plans']['Insert'];

/** Ключ курсора реестра продавцов */
const CURSOR_KEY = 'sellers';
/** Максимум API Sotka на страницу */
const PAGE_LIMIT = 200;
/** Сколько детальных карточек Sotka запрашивать за один запуск для дозаполнения даты регистрации */
const DETAIL_BACKFILL_LIMIT = 40;
const DETAIL_BACKFILL_CONCURRENCY = 5;
/** Обновление итогов транзакций Sotka HQ: сначала давно не обновлявшиеся, в пределах бюджета времени */
const HQ_TOTALS_REFRESH_LIMIT = 120;
const UPSERT_CHUNK = 50;

export interface SotkaSellersSyncOptions {
  /** Токен сессии Sotka HQ (authenticateSotkaAdmin) */
  token: string;
  /** Одна порция с этой позиции (без курсора); не задано — с позиции курсора */
  offset?: number;
  limit?: number;
  /** Начало запуска (Date.now()) и бюджет времени на продавцов */
  startedAt: number;
  timeBudgetMs: number;
}

export interface SotkaSellersSyncResult {
  /** Сохранено продавцов (уникальных по номеру) */
  syncedCount: number;
  /** Всего продавцов в Sotka HQ */
  total: number;
  /** С какой позиции начат и где остановлен этот запуск */
  startOffset: number;
  nextOffset: number;
  /** Пройден весь реестр до конца (курсор вернулся в 0) */
  done: boolean;
  /** Весь реестр выгружен одним запуском с начала — по нему помечены удаленные в Sotka */
  fullPass: boolean;
}

interface CursorRow {
  next_offset: number;
}

async function readCursor(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  const { data, error } = await admin.from('sotka_sync_state').select('next_offset').eq('key', CURSOR_KEY).maybeSingle();
  if (error) {
    // Таблица курсора еще не создана (миграция 067 не применена) — синхронизация с начала
    console.warn('[Sotka Sync] Курсор недоступен, синхронизация с начала:', error.message);
    return 0;
  }
  return Math.max(0, Number((data as CursorRow | null)?.next_offset) || 0);
}

/**
 * Когда продавцы обновлены из Sotka — для страницы «Продавцы». Пока курсор не записан (первый запуск после 067),
 * берется время последнего обновления самих продавцов; созданные в CRM вручную (без организации) не считаются.
 */
export async function readSellersSyncInfo(): Promise<SellersSyncInfo> {
  const admin = createAdminClient();
  const { data: state, error } = await admin
    .from('sotka_sync_state')
    .select('last_done_at, last_error, next_offset, total')
    .eq('key', CURSOR_KEY)
    .maybeSingle();
  if (error) throw error;

  let syncedAt = state?.last_done_at ?? null;
  if (!syncedAt) {
    const { data: latest, error: latestError } = await admin
      .from('sellers')
      .select('synced_at')
      .not('organization_id', 'is', null)
      .not('synced_at', 'is', null)
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestError) throw latestError;
    syncedAt = latest?.synced_at ?? null;
  }
  const passed = Number(state?.next_offset) || 0;
  return {
    synced_at: syncedAt,
    progress: passed > 0 ? { passed, total: Number(state?.total) || 0 } : null,
    failed: Boolean(state?.last_error),
  };
}

async function saveCursor(
  admin: ReturnType<typeof createAdminClient>,
  state: { nextOffset: number; total: number; done: boolean; fullPass: boolean; error?: string | null }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const row: Database['public']['Tables']['sotka_sync_state']['Insert'] = {
    key: CURSOR_KEY,
    next_offset: state.done ? 0 : state.nextOffset,
    total: state.total,
    last_run_at: nowIso,
    last_error: state.error ?? null,
    updated_at: nowIso,
    ...(state.done ? { last_done_at: nowIso } : {}),
    ...(state.fullPass ? { last_full_at: nowIso } : {}),
  };
  const { error } = await admin.from('sotka_sync_state').upsert(row, { onConflict: 'key' });
  if (error) console.warn('[Sotka Sync] Курсор не сохранен:', error.message);
}

/** Тарифы, впервые пришедшие из Sotka: создаются с ценой 0 — цену задает администратор (бонус до этого ждет, 066) */
async function registerUnknownPlans(
  admin: ReturnType<typeof createAdminClient>,
  items: SotkaSellerOverviewItem[],
  dbPlansMap: Map<string, string>,
  validPlanIds: Set<string>
): Promise<void> {
  const toUpsert = new Map<string, PlanInsert>();
  for (const item of items) {
    const rawPlan = item.plans?.[0];
    if (!rawPlan || typeof rawPlan !== 'string' || !rawPlan.trim() || rawPlan.trim().toLowerCase() === 'без тарифа') continue;
    const cleanName = rawPlan.trim();
    const resolved = resolveSotkaPlan(cleanName, dbPlansMap, validPlanIds);
    if (resolved.planId && validPlanIds.has(resolved.planId)) continue;
    const slug = cleanName
      .toUpperCase()
      .replace(/[^A-Z0-9А-ЯЁ]/gi, '')
      .slice(0, 16);
    const planId = `PLN-${slug || 'CUSTOM'}`;
    toUpsert.set(planId, {
      plan_id: planId,
      plan_name: cleanName,
      price: 0,
      billing_period: 'Месяц',
      description: 'Автоматически зарегистрирован при синхронизации Sotka API: укажите цену',
      is_active: true,
      updated_at: new Date().toISOString(),
    });
    validPlanIds.add(planId);
    dbPlansMap.set(planId.toLowerCase(), planId);
    dbPlansMap.set(cleanName.toLowerCase(), planId);
  }
  if (toUpsert.size === 0) return;
  // ignoreDuplicates: существующий тариф (и его цену) синхронизация не трогает
  const { error } = await admin.from('plans').upsert(Array.from(toUpsert.values()), { onConflict: 'plan_id', ignoreDuplicates: true });
  if (error) console.warn('[Sotka Sync] Не удалось зарегистрировать новые тарифы:', error.message);
}

/** Строки продавцов для upsert: без manager_id, дубли номера объединены */
function buildSellerRows(items: SotkaSellerOverviewItem[], dbPlansMap: Map<string, string>, validPlanIds: Set<string>): SellerInsert[] {
  const byPhone = new Map<string, SellerInsert>();
  for (const item of items) {
    const s = normalizeSotkaSeller(item, { dbPlansMap, validPlanIds, preservedManagerId: null });
    if (!s.seller_phone) continue;
    const row: SellerInsert = {
      seller_phone: s.seller_phone,
      seller_name: s.seller_name,
      store: s.store,
      plan_id: s.plan_id,
      plan_name: s.plan_name,
      balance: s.balance,
      moderation: s.moderation,
      is_active: s.is_active,
      registered_at: s.registered_at,
      last_activity: s.last_activity,
      employees_count: s.employees_count,
      outlets_count: s.outlets_count,
      brands: s.brands,
      organization_id: s.organization_id || null,
      synced_at: s.synced_at || new Date().toISOString(),
      is_deleted_from_source: false,
    };
    const existing = byPhone.get(s.seller_phone);
    byPhone.set(
      s.seller_phone,
      existing
        ? {
            ...existing,
            ...row,
            is_active: Boolean(existing.is_active || row.is_active),
            store: row.store || existing.store,
            organization_id: row.organization_id || existing.organization_id || null,
            brands: row.brands || existing.brands || null,
            registered_at: row.registered_at || existing.registered_at || null,
            last_activity: row.last_activity || existing.last_activity || null,
          }
        : row
    );
  }
  return Array.from(byPhone.values());
}

/**
 * Выгрузка продавцов Sotka HQ в sellers. Без offset/limit — с позиции курсора до конца реестра или бюджета времени;
 * с limit — одна порция с offset (курсор не меняется).
 */
export async function syncSotkaSellers(options: SotkaSellersSyncOptions): Promise<SotkaSellersSyncResult> {
  const { token, startedAt, timeBudgetMs } = options;
  const admin = createAdminClient();
  const partial = options.limit !== undefined;
  const pageLimit = partial ? Math.min(Math.max(Number(options.limit) || 1, 1), PAGE_LIMIT) : PAGE_LIMIT;
  const outOfTime = () => Date.now() - startedAt > timeBudgetMs;

  let startOffset = partial ? Math.max(0, Number(options.offset) || 0) : await readCursor(admin);

  // 1. Страницы реестра: одна порция или до конца / бюджета времени
  const items: SotkaSellerOverviewItem[] = [];
  let total = 0;
  let pageOffset = startOffset;
  let reachedEnd = false;
  for (;;) {
    const page = await fetchSellersOverview(token, pageOffset, pageLimit);
    total = page.total || 0;
    // Реестр сократился, и курсор оказался за концом — начинаем сначала
    if (page.items.length === 0 && pageOffset > 0 && items.length === 0 && !partial) {
      startOffset = 0;
      pageOffset = 0;
      continue;
    }
    items.push(...page.items);
    pageOffset += page.items.length;
    if (page.items.length < pageLimit || pageOffset >= total) {
      reachedEnd = true;
      break;
    }
    if (partial || outOfTime()) break;
  }

  const fullPass = !partial && startOffset === 0 && reachedEnd;
  const result = (syncedCount: number): SotkaSellersSyncResult => ({
    syncedCount,
    total,
    startOffset,
    nextOffset: reachedEnd ? 0 : pageOffset,
    done: reachedEnd,
    fullPass,
  });

  if (items.length === 0) {
    if (!partial) await saveCursor(admin, { nextOffset: 0, total, done: true, fullPass });
    return result(0);
  }

  // 2. Справочник тарифов (защита sellers_plan_id_fkey) и новые тарифы
  const { data: dbPlans } = await admin.from('plans').select('plan_id, plan_name');
  const dbPlansMap = new Map<string, string>();
  const validPlanIds = new Set<string>();
  for (const p of dbPlans || []) {
    validPlanIds.add(p.plan_id);
    dbPlansMap.set(p.plan_id.toLowerCase(), p.plan_id);
    dbPlansMap.set(p.plan_name.toLowerCase(), p.plan_id);
  }
  await registerUnknownPlans(admin, items, dbPlansMap, validPlanIds);

  // 3. Строки продавцов; если реестр не передал даты регистрации и активности — сохраняем известные
  const rows = buildSellerRows(items, dbPlansMap, validPlanIds);
  const phones = rows.map((r) => r.seller_phone);
  for (let i = 0; i < phones.length; i += 200) {
    const { data: known } = await admin
      .from('sellers')
      .select('seller_phone, registered_at, last_activity')
      .in('seller_phone', phones.slice(i, i + 200));
    const byPhone = new Map((known || []).map((k) => [k.seller_phone, k]));
    for (const r of rows) {
      const k = byPhone.get(r.seller_phone);
      if (!k) continue;
      if (!r.registered_at && k.registered_at) r.registered_at = k.registered_at;
      if (!r.last_activity && k.last_activity) r.last_activity = k.last_activity;
    }
  }

  // 3.1. Нет даты регистрации нигде — из детальной карточки (ограничено, остальные — в следующие запуски)
  const missing = rows.filter((r) => !r.registered_at && r.organization_id).slice(0, DETAIL_BACKFILL_LIMIT);
  for (let i = 0; i < missing.length; i += DETAIL_BACKFILL_CONCURRENCY) {
    if (outOfTime()) break;
    await Promise.all(
      missing.slice(i, i + DETAIL_BACKFILL_CONCURRENCY).map(async (r) => {
        try {
          const detail = await fetchSellerDetail(token, r.organization_id as string);
          r.registered_at = extractSellerDetailRegisteredAt(detail);
          if (!r.last_activity) r.last_activity = parseDateToISO(detail?.platform?.last_activity);
        } catch (err: any) {
          console.warn(`[Sotka Sync] Детальная карточка организации ${r.organization_id} недоступна:`, err?.message);
        }
      })
    );
  }

  // 4. Сохранение порциями
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { error } = await admin
      .from('sellers')
      .upsert(rows.slice(i, i + UPSERT_CHUNK), { onConflict: 'seller_phone', ignoreDuplicates: false });
    if (error) {
      if (!partial) await saveCursor(admin, { nextOffset: startOffset, total, done: false, fullPass: false, error: error.message });
      throw new Error(`Ошибка сохранения продавцов: ${error.message}`);
    }
  }

  // 5. Итоги транзакций Sotka HQ (пополнения / списания): без итогов и устаревшие — в пределах бюджета
  try {
    await refreshSellersHqTotals({
      token,
      phones,
      staleHours: 24,
      limit: HQ_TOTALS_REFRESH_LIMIT,
      timeBudgetMs,
      startedAt,
    });
  } catch (err: any) {
    console.warn('[Sotka Sync] Итоги транзакций Sotka HQ не обновлены:', err?.message);
  }

  // 6. Удаленные в Sotka (мягкое удаление) — только когда весь реестр выгружен одним запуском с начала:
  //    при частичной выгрузке продавцы вне порции ошибочно стали бы удаленными
  if (fullPass) {
    try {
      const seen = new Set(
        items.map((it) => (it.organization_id !== undefined && it.organization_id !== null ? String(it.organization_id) : '')).filter(Boolean)
      );
      const toMark: string[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: page, error } = await admin
          .from('sellers')
          .select('seller_phone, organization_id')
          .not('organization_id', 'is', null)
          .order('seller_phone')
          .range(from, from + 999);
        if (error) throw error;
        for (const s of page || []) {
          if (s.organization_id && !seen.has(String(s.organization_id))) toMark.push(s.seller_phone);
        }
        if (!page || page.length < 1000) break;
      }
      for (let i = 0; i < toMark.length; i += 200) {
        const { error } = await admin
          .from('sellers')
          .update({ is_deleted_from_source: true })
          .in('seller_phone', toMark.slice(i, i + 200));
        if (error) throw error;
      }
    } catch (err) {
      console.warn('[Sotka Sync] Не удалось отметить удаленных в Sotka продавцов:', err);
    }
  }

  if (!partial) await saveCursor(admin, { nextOffset: pageOffset, total, done: reachedEnd, fullPass });

  console.info(
    `[Sotka Sync] Продавцы: получено ${items.length} из ${total} (с ${startOffset}), сохранено ${rows.length}, ` +
      (reachedEnd ? 'реестр пройден до конца' : `продолжение с ${pageOffset}`)
  );
  return result(rows.length);
}
