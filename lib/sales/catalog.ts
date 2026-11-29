/**
 * Каталог скриптов продаж с правками администратора (миграция 053):
 * - тарифы: значения по умолчанию из lib/sales/tariffs.ts, поверх — строки sales_tariffs;
 * - шаблоны: стандартные строятся из итоговых тарифов (buildDefaultScripts), поверх — строки sales_scripts:
 *   правка стандартного шаблона (тот же id), скрытие (is_active = false) и свои шаблоны (is_custom).
 * Файл чистый: используется сервисом lib/services/sales-scripts.ts, окнами в браузере и проверками.
 */
import { PLATFORM_TARIFFS, type PlatformTariff } from './tariffs.ts';
import { SALES_SCRIPT_CATEGORIES, buildDefaultScripts, type SalesScript, type SalesScriptCategory } from './scripts.ts';

export const SALES_SCRIPT_STAGES = ['Открыт', 'Обработан', 'Назначен', 'Подписан'] as const;
export type SalesScriptStage = (typeof SALES_SCRIPT_STAGES)[number];

/** Ограничения полей шаблона и тарифа — те же стоят в CHECK миграции 053 */
export const SCRIPT_LIMITS = { title: 200, body: 4000, tags: 20, tag: 40 } as const;
export const TARIFF_LIMITS = { name: 60, modules: 10, module: 40, features: 20, feature: 200 } as const;

/** Строка sales_scripts */
export interface ScriptRow {
  script_id: string;
  category: string;
  stage: string;
  title: string;
  body: string;
  tags: string[] | null;
  sort_order: number | null;
  is_active: boolean;
  is_custom: boolean;
  updated_at?: string | null;
  updated_by?: string | null;
}

/** Строка sales_tariffs */
export interface TariffRow {
  tariff_id: string;
  name: string;
  price: number | string;
  period_days: number;
  points: number;
  employees: number;
  messages_per_month: number | null;
  modules: string[] | null;
  features: string[] | null;
  updated_at?: string | null;
}

/** Откуда шаблон: стандартный, стандартный с правками администратора, добавленный администратором */
export type ScriptSource = 'default' | 'edited' | 'custom';

export interface CatalogScript extends SalesScript {
  source: ScriptSource;
  is_active: boolean;
  updated_at: string | null;
}

export interface CatalogTariff extends PlatformTariff {
  /** Тариф изменен администратором */
  edited: boolean;
  updated_at: string | null;
}

export interface SalesCatalog {
  scripts: CatalogScript[];
  tariffs: CatalogTariff[];
  categories: SalesScriptCategory[];
  stages: readonly SalesScriptStage[];
  /** false — миграция 053 не применена: показываются шаблоны по умолчанию, редактирование недоступно */
  storage_ready: boolean;
}

const isCategory = (c: string): c is SalesScriptCategory => (SALES_SCRIPT_CATEGORIES as string[]).includes(c);
const isStage = (s: string): s is SalesScriptStage => (SALES_SCRIPT_STAGES as readonly string[]).includes(s);

/** Тарифы: по умолчанию из кода, поверх — правки администратора (только известные id) */
export function mergeTariffs(rows: TariffRow[], defaults: PlatformTariff[] = PLATFORM_TARIFFS): CatalogTariff[] {
  const byId = new Map(rows.map((r) => [r.tariff_id, r]));
  return defaults.map((d) => {
    const r = byId.get(d.id);
    if (!r) return { ...d, edited: false, updated_at: null };
    return {
      ...d,
      name: r.name || d.name,
      price: Number(r.price),
      periodDays: r.period_days,
      points: r.points,
      employees: r.employees,
      messages: r.messages_per_month ?? null,
      modules: r.modules ?? d.modules,
      features: r.features ?? d.features,
      edited: true,
      updated_at: r.updated_at ?? null,
    };
  });
}

/**
 * Шаблоны: стандартные (из итоговых тарифов) в порядке каталога, правки — на месте стандартного,
 * свои — в конце раздела по sort_order. Скрытые остаются в списке с is_active = false (видны администратору).
 */
export function mergeScripts(rows: ScriptRow[], defaults: SalesScript[] = buildDefaultScripts()): CatalogScript[] {
  const byId = new Map(rows.map((r) => [r.script_id, r]));
  const items: { script: CatalogScript; order: number }[] = [];

  defaults.forEach((d, index) => {
    const r = byId.get(d.id);
    if (!r || r.is_custom) {
      items.push({ script: { ...d, source: 'default', is_active: true, updated_at: null }, order: index });
      return;
    }
    items.push({
      script: {
        id: d.id,
        category: isCategory(r.category) ? r.category : d.category,
        stage: isStage(r.stage) ? r.stage : d.stage,
        title: r.title,
        text: r.body,
        tags: r.tags ?? [],
        source: 'edited',
        is_active: r.is_active,
        updated_at: r.updated_at ?? null,
      },
      order: index,
    });
  });

  const defaultIds = new Set(defaults.map((d) => d.id));
  for (const r of rows) {
    if (!r.is_custom || defaultIds.has(r.script_id) || !isCategory(r.category)) continue;
    items.push({
      script: {
        id: r.script_id,
        category: r.category,
        stage: isStage(r.stage) ? r.stage : 'Открыт',
        title: r.title,
        text: r.body,
        tags: r.tags ?? [],
        source: 'custom',
        is_active: r.is_active,
        updated_at: r.updated_at ?? null,
      },
      order: 10_000 + (r.sort_order ?? 0),
    });
  }

  const categoryIndex = (c: SalesScriptCategory) => SALES_SCRIPT_CATEGORIES.indexOf(c);
  return items
    .sort((a, b) => categoryIndex(a.script.category) - categoryIndex(b.script.category) || a.order - b.order)
    .map((i) => i.script);
}

/** Весь каталог: сначала тарифы, из них — стандартные шаблоны, затем правки шаблонов */
export function buildSalesCatalog(
  scriptRows: ScriptRow[],
  tariffRows: TariffRow[],
  options: { includeHidden?: boolean; storageReady?: boolean } = {}
): SalesCatalog {
  const tariffs = mergeTariffs(tariffRows);
  const scripts = mergeScripts(scriptRows, buildDefaultScripts(tariffs));
  return {
    scripts: options.includeHidden ? scripts : scripts.filter((s) => s.is_active),
    tariffs,
    categories: [...SALES_SCRIPT_CATEGORIES],
    stages: SALES_SCRIPT_STAGES,
    storage_ready: options.storageReady !== false,
  };
}

/** Каталог без базы: значения по умолчанию (до загрузки и до миграции 053) */
export const DEFAULT_SALES_CATALOG: SalesCatalog = buildSalesCatalog([], [], { storageReady: true });

/** Теги из строки «цена, тариф , премиум» — без пустых и повторов */
export function parseTags(input: string | string[]): string[] {
  const list = Array.isArray(input) ? input : input.split(',');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const tag = raw.trim().replace(/^#/, '').toLowerCase();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag.slice(0, SCRIPT_LIMITS.tag));
  }
  return out.slice(0, SCRIPT_LIMITS.tags);
}

/** Строки списка («модули», «что входит») из текста по строкам или через запятую */
export function parseLines(input: string | string[], max: number, maxLength: number): string[] {
  const list = Array.isArray(input) ? input : input.split(/\n/);
  return list
    .map((l) => l.trim().replace(/^[•\-–]\s*/, ''))
    .filter(Boolean)
    .map((l) => l.slice(0, maxLength))
    .slice(0, max);
}
