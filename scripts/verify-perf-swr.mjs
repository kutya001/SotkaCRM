import fs from 'fs';
import { readApiClientSource } from './lib/api-client-source.mjs';
import { readDataJournalSource } from './lib/data-journal-source.mjs';

async function runPerfSwrVerification() {
  console.log('=== STARTING DEEP PERF, ATOMIC RPC & SWR CACHE VERIFICATION ===\n');

  // --- ТЕСТ 1: Проверка миграции 014_trgm_search_and_atomic_linking.sql ---
  console.log('--- ТЕСТ 1: Валидация миграции 014 (pg_trgm, GIN-индексы, RPC) ---');
  const migrationPath = 'supabase/migrations/014_trgm_search_and_atomic_linking.sql';
  if (!fs.existsSync(migrationPath)) {
    throw new Error('Файл миграции 014 не найден!');
  }
  const migrationContent = fs.readFileSync(migrationPath, 'utf8');

  const requiredTokens = [
    'CREATE EXTENSION IF NOT EXISTS pg_trgm',
    'idx_leads_client_name_trgm',
    'idx_leads_phone_trgm',
    'idx_leads_comment_trgm',
    'idx_leads_composite_search_trgm',
    'idx_sellers_seller_name_trgm',
    'idx_sellers_seller_phone_trgm',
    'idx_sellers_store_trgm',
    'idx_sellers_composite_search_trgm',
    'CREATE OR REPLACE FUNCTION public.link_lead_to_seller',
    'FOR UPDATE',
    'CREATE OR REPLACE FUNCTION public.get_dashboard_kpi',
    'CREATE OR REPLACE FUNCTION public.calculate_payout_accruals',
    'GRANT EXECUTE ON FUNCTION public.link_lead_to_seller',
    'GRANT EXECUTE ON FUNCTION public.get_dashboard_kpi',
    'GRANT EXECUTE ON FUNCTION public.calculate_payout_accruals',
  ];

  for (const token of requiredTokens) {
    if (!migrationContent.includes(token)) {
      throw new Error(`В миграции 014 отсутствует обязательный элемент: "${token}"`);
    }
  }
  console.log('✓ Миграция 014 содержит pg_trgm, 8 GIN-индексов, FOR UPDATE и все 3 RPC процедуры\n');

  // --- ТЕСТ 2: Проверка синхронизации документации DB.md ---
  console.log('--- ТЕСТ 2: Проверка актуализации манифеста DB.md ---');
  const dbMdContent = fs.readFileSync('DB.md', 'utf8');
  if (!dbMdContent.includes('014_trgm_search_and_atomic_linking.sql')) {
    throw new Error('В DB.md отсутствует упоминание миграции 014');
  }
  if (!dbMdContent.includes('pg_trgm') || !dbMdContent.includes('get_dashboard_kpi') || !dbMdContent.includes('calculate_payout_accruals')) {
    throw new Error('В DB.md не зафиксированы новые индексы или RPC-функции');
  }
  console.log('✓ Манифест DB.md синхронизирован с разделом 14\n');

  // --- ТЕСТ 3: Проверка вызовов RPC в роутах API ---
  console.log('--- ТЕСТ 3: Валидация серверных роутов API v1 ---');
  // RPC вызываются через service_role клиент после серверной проверки прав (миграция 029)
  const linkHelper = fs.readFileSync('lib/services/lead-linking.ts', 'utf8');
  if (!linkHelper.includes(".rpc('link_lead_to_seller'")) {
    throw new Error('Хелпер lead-linking не вызывает link_lead_to_seller RPC!');
  }

  const linkSellerRoute = fs.readFileSync('app/api/v1/leads/[id]/link-seller/route.ts', 'utf8');
  if (!linkSellerRoute.includes('linkLeadToSellerAtomic(')) {
    throw new Error('Роут leads/[id]/link-seller не вызывает link_lead_to_seller RPC!');
  }

  const linkLeadRoute = fs.readFileSync('app/api/v1/sellers/[id]/link-lead/route.ts', 'utf8');
  if (!linkLeadRoute.includes('linkLeadToSellerAtomic(')) {
    throw new Error('Роут sellers/[id]/link-lead не вызывает link_lead_to_seller RPC!');
  }

  // Показатели главной считаются в области данных сотрудника (view_all → все записи, иначе — свои)
  const kpiRoute = fs.readFileSync('app/api/v1/dashboard/kpi/route.ts', 'utf8');
  if (!kpiRoute.includes("canViewAll('leads')") || !kpiRoute.includes("scope.leads === 'all' ? null : me")) {
    throw new Error('Роут dashboard/kpi не ограничивает показатели областью данных сотрудника!');
  }

  // Старый расчет начислений с запасным движком в TypeScript удален (пакет 9): начисляет только crm_accrue_connections
  if (fs.existsSync('app/api/v1/payouts/calculate/route.ts')) {
    throw new Error('Роут payouts/calculate с запасным расчетом в TypeScript вернулся!');
  }
  console.log('✓ Целевые эндпоинты вызывают специализированные серверные RPC\n');

  // --- ТЕСТ 4: Проверка SWR-кэширования и инвалидации в клиенте API ---
  console.log('--- ТЕСТ 4: Проверка логики SWR-кэширования и инвалидации в клиенте API (lib/api) ---');
  const clientContent = readApiClientSource();
  const clientTokens = [
    'memoryCache',
    'DEFAULT_TTL = 30_000',
    'invalidateCache',
    'invalidateNamespaces',
    'bypassCache',
    'cache:',
    'api = {',
  ];

  for (const token of clientTokens) {
    if (!clientContent.includes(token)) {
      throw new Error(`В клиенте API (lib/api) отсутствует обязательный компонент: "${token}"`);
    }
  }

  // Проверяем паттерны инвалидации мутаций
  if (!clientContent.includes("invalidateNamespaces('leads', 'dashboard', 'analytics')")) {
    throw new Error('Отсутствует автоинвалидация при мутациях лидов');
  }
  if (!clientContent.includes("invalidateNamespaces('sellers', 'leads', 'connections', 'dashboard', 'analytics')")) {
    throw new Error('Отсутствует автоинвалидация при мутациях продавцов');
  }
  console.log('✓ In-Memory SWR-кэширование и автоматическая инвалидация реализованы корректно\n');

  // Слои: client.ts — только точка входа, методы разделов — в lib/api/modules, маршруты не импортируют серверные действия
  const clientEntry = fs.readFileSync('lib/api/client.ts', 'utf8');
  if (clientEntry.includes('request<') || clientEntry.split('\n').length > 80) {
    throw new Error('lib/api/client.ts должен только собирать api из lib/api/modules/*');
  }
  const walkRoutes = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walkRoutes(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []
    );
  for (const file of [...walkRoutes('app/api'), ...walkRoutes('lib')]) {
    const src = fs.readFileSync(file, 'utf8');
    if (/from '@\/app\/[^']*actions'/.test(src)) {
      throw new Error(`${file}: импорт серверного действия — общую логику держите в lib/services`);
    }
  }
  console.log('✓ Клиент API разбит на модули, маршруты и сервисы не зависят от серверных действий\n');

  // --- ТЕСТ 5: Проверка оптимизации рендера DataJournal.tsx ---
  console.log('--- ТЕСТ 5: Валидация мемоизации и изоляции DataJournal ---');
  const dataJournalContent = readDataJournalSource();

  const djTokens = [
    'onAssignedChange?: (row: T, newAssigned: string | null) => void',
    'onContextMenuOpen?: (row: T) => void',
    'onRowClickStable',
    'onStatusChangeStable',
    'onAssignedChangeStable',
    'onContextMenuOpenStable',
    'areCardPropsEqual',
    'useContextMenuController',
  ];

  for (const token of djTokens) {
    if (!dataJournalContent.includes(token)) {
      throw new Error(`В DataJournal (components/ui/DataJournal.tsx и data-journal/*) отсутствует оптимизационный компонент: "${token}"`);
    }
  }
  // Мемоизированные строки и карточки перерисовываются при перестановке колонок (а не только при смене их числа)
  const sameColumnsCalls = dataJournalContent.match(/sameColumns\(prevProps\.orderedColumns, nextProps\.orderedColumns\)/g) || [];
  if (sameColumnsCalls.length !== 2) {
    throw new Error('DataJournal: строки и карточки должны сравнивать порядок колонок через sameColumns');
  }
  if (/orderedColumns\.length !== nextProps\.orderedColumns\.length\) return false;\s*\}/.test(dataJournalContent)) {
    throw new Error('DataJournal: сравнение колонок только по числу — после перестановки ячейки не совпадут с заголовком');
  }
  console.log('✓ DataJournal: стабилизация коллбэков, memo для карточек и изоляция контекстного меню ПКМ подтверждены\n');

  console.log('=== ВСЕ 5 БЛОКОВ ПРОВЕРКИ ПРОИЗВОДИТЕЛЬНОСТИ УСПЕШНО ПРОЙДЕНЫ (EXIT 0) ===');
}

runPerfSwrVerification().catch((err) => {
  console.error('ОШИБКА:', err);
  process.exit(1);
});
