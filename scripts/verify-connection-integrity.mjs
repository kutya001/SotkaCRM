// Проверка пакета «Целостность» (миграция 074): одно подключение на продавца, операции с подключениями —
// одной SQL-функцией (сбой отменяет все), план сопровождения по месяцам.
// Запуск: node --experimental-strip-types scripts/verify-connection-integrity.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planMaintenance } from '../lib/connections/maintenance-plan.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- План сопровождения ------------------------------------------------------------------------------------
{
  const base = { monthsTotal: 2, rows: [], previousParticipants: ['a'], maintenance: [], mode: 'admin' };
  const row = (month_index, user_id, status = 'planned') => ({ month_index, user_id, status });
  const writes = (p) => planMaintenance({ ...base, ...p }).writes;

  assert.deepEqual(writes({ participants: ['a', 'b'] }), [
    { month_index: 1, user_ids: ['a', 'b'] },
    { month_index: 2, user_ids: ['a', 'b'] },
  ], 'новое подключение: все месяцы — все участники');
  assert.deepEqual(writes({ participants: ['a', 'b'], rows: [row(1, 'a'), row(2, 'c')] }), [{ month_index: 1, user_ids: ['a', 'b'] }],
    'месяц, назначенный вручную, сохраняется');
  assert.deepEqual(writes({ participants: ['a', 'b'], rows: [row(1, 'a', 'accrued')] }), [{ month_index: 2, user_ids: ['a', 'b'] }],
    'начисленный месяц не меняется');
  assert.deepEqual(writes({ participants: ['a'], rows: [row(1, 'a'), row(2, 'a')] }), [], 'без изменений — без записи');
  assert.deepEqual(writes({ rows: [row(1, 'a')], maintenance: [{ month_index: 1, user_ids: [] }] }), [{ month_index: 1, user_ids: [] }],
    'пустой список снимает назначения месяца');
  assert.deepEqual(writes({ participants: ['a', 'b'], maintenance: [{ month_index: 1, user_ids: ['b', 'b'] }] }), [
    { month_index: 1, user_ids: ['b'] },
    { month_index: 2, user_ids: ['a', 'b'] },
  ]);

  const skipped = (p) => planMaintenance({ ...base, ...p }).skipped.length;
  assert.equal(skipped({ maintenance: [{ month_index: 1, user_ids: ['a', 'b', 'c', 'd'] }] }), 1, 'не более трех');
  assert.equal(skipped({ maintenance: [{ month_index: 25, user_ids: ['a'] }] }), 1);
  assert.equal(skipped({ rows: [row(1, 'a', 'accrued')], maintenance: [{ month_index: 1, user_ids: ['b'] }] }), 1);
  assert.equal(skipped({ mode: 'participant', maintenance: [{ month_index: 1, user_ids: ['b'] }] }), 1, 'участник не добавляет');
  assert.equal(skipped({ mode: 'participant', maintenance: [{ month_index: 1, user_ids: [] }] }), 1);
}

// --- Миграция ----------------------------------------------------------------------------------------------
const FUNCTIONS = [
  'crm_delete_seller_connection', 'crm_reject_connection', 'crm_save_connection_staff', 'crm_connect_seller',
  'crm_transfer_seller', 'crm_unlink_lead', 'crm_recalc_connection',
];
{
  const sql = read('supabase/migrations/074_connection_integrity.sql');
  assert.ok(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS uq_connections_seller_phone'));
  const types = read('types/database.types.ts');
  for (const fn of FUNCTIONS) {
    assert.ok(sql.includes(`FUNCTION public.${fn}(`), fn);
    assert.ok(sql.includes(`'${fn}'`), `${fn}: права только у service_role`);
    assert.ok(types.includes(`${fn}: {`), `${fn}: типы`);
  }
  // Коды отказов из HINT известны серверу
  const svc = read('lib/services/connections.ts');
  for (const [, hint] of sql.matchAll(/HINT = '(\w+)'/g)) assert.ok(svc.includes(`  ${hint}: `), `код ${hint} в RPC_ERROR_STATUS`);
}

// --- Сервер пишет подключения только функциями -------------------------------------------------------------
{
  const write = /from\('(connections|connection_participants|connection_maintenance_assignments|connection_accruals)'\)\s*\.(insert|update|delete|upsert)\(/;
  for (const f of ['lib/services/connections.ts', 'lib/services/lead-linking.ts', 'lib/services/seller-management.ts', 'app/connections/actions.ts', 'app/api/v1/sellers/[id]/route.ts']) {
    assert.ok(!write.test(read(f)), `${f}: запись в обход SQL-функций 074`);
  }
}

console.log('verify-connection-integrity: OK');
