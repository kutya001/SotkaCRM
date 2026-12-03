// Проверка порядка колонок канбана (lib/utils/kanban-order.ts): применение сохраненного порядка,
// перестановка и разбор значения из localStorage.
// Запуск: node --experimental-strip-types scripts/verify-kanban-order.mjs
import assert from 'node:assert/strict';
import { applyKanbanColumnOrder, moveKanbanColumn, parseKanbanColumnOrder } from '../lib/utils/kanban-order.ts';
import { mergeColumnOrder } from '../lib/utils/column-order.ts';
import { cycleHeaderSort, parsePageSize, parseSortRules, sortRows, DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../lib/utils/sort-rules.ts';

const cols = ['Открыт', 'Обработан', 'Назначен', 'Подписан', 'Отмена'].map((id) => ({ id }));
const ids = (list) => list.map((c) => c.id);

// Без сохранения — исходный порядок модуля
assert.deepEqual(ids(applyKanbanColumnOrder(cols, null)), ['Открыт', 'Обработан', 'Назначен', 'Подписан', 'Отмена']);
assert.deepEqual(ids(applyKanbanColumnOrder(cols, [])), ids(cols));

// Сохраненный порядок применяется полностью
const saved = ['Отмена', 'Подписан', 'Назначен', 'Обработан', 'Открыт'];
assert.deepEqual(ids(applyKanbanColumnOrder(cols, saved)), saved);

// Новая колонка (например, новый консультант) — в конец; удаленная и повторы — пропускаются
assert.deepEqual(
  ids(applyKanbanColumnOrder([...cols, { id: 'Новая' }], ['Назначен', 'Удаленная', 'Назначен', 'Открыт'])),
  ['Назначен', 'Открыт', 'Обработан', 'Подписан', 'Отмена', 'Новая']
);

// Перестановка вправо и влево, на то же место и с неизвестным id — без изменений
assert.deepEqual(moveKanbanColumn(['a', 'b', 'c', 'd'], 'a', 'c'), ['b', 'c', 'a', 'd']);
assert.deepEqual(moveKanbanColumn(['a', 'b', 'c', 'd'], 'd', 'b'), ['a', 'd', 'b', 'c']);
assert.deepEqual(moveKanbanColumn(['a', 'b'], 'a', 'a'), ['a', 'b']);
assert.deepEqual(moveKanbanColumn(['a', 'b'], 'x', 'a'), ['a', 'b']);

// Разбор значения из localStorage: поврежденное или чужое значение игнорируется
assert.deepEqual(parseKanbanColumnOrder('["a","b"]'), ['a', 'b']);
assert.equal(parseKanbanColumnOrder(null), null);
assert.equal(parseKanbanColumnOrder('мусор'), null);
assert.equal(parseKanbanColumnOrder('{"a":1}'), null);
assert.equal(parseKanbanColumnOrder('[1,2]'), null);

// --- Порядок колонок таблицы: новые колонки встают рядом с соседкой, а не в конец -----------------
{
  const keys = ['client_name', 'point_name', 'instagram', 'phone', 'operator', 'status', 'created_at'];
  // Пользователь переставил «Поступил» в начало до появления точки, Instagram и оператора
  assert.deepEqual(mergeColumnOrder(['created_at', 'client_name', 'phone', 'status'], keys), [
    'created_at', 'client_name', 'point_name', 'instagram', 'phone', 'operator', 'status',
  ]);
  // Пустой порядок — как в описании; удаленные и повторные ключи отбрасываются
  assert.deepEqual(mergeColumnOrder([], keys), keys);
  assert.deepEqual(mergeColumnOrder(['phone', 'old_column', 'phone'], ['phone', 'operator']), ['phone', 'operator']);
  // Новая первая колонка — в начало
  assert.deepEqual(mergeColumnOrder(['b', 'a'], ['x', 'a', 'b']), ['x', 'b', 'a']);
}

// --- Многоуровневая сортировка и размер страницы (lib/utils/sort-rules.ts) ------------------------
{
  const rows = [
    { id: 1, status: 'Встреча', created_at: '2026-11-28T10:00:00Z', price: 10 },
    { id: 2, status: 'Отмена', created_at: '2026-11-30T10:00:00Z', price: 2 },
    { id: 3, status: 'Встреча', created_at: '2026-11-30T09:00:00Z', price: null },
    { id: 4, status: null, created_at: '2026-11-29T10:00:00Z', price: 100 },
  ];
  const ids = (list) => list.map((r) => r.id);
  assert.deepEqual(ids(sortRows(rows, [])), [1, 2, 3, 4], 'без уровней — исходный порядок');
  assert.deepEqual(ids(sortRows(rows, [{ field: 'created_at', order: 'desc' }])), [2, 3, 4, 1], 'сначала новые');
  assert.deepEqual(ids(sortRows(rows, [{ field: 'created_at', order: 'asc' }])), [1, 4, 3, 2], 'сначала старые');
  // Два уровня: статус по алфавиту, внутри — новые сверху; пустой статус — в конце
  assert.deepEqual(ids(sortRows(rows, [{ field: 'status', order: 'asc' }, { field: 'created_at', order: 'desc' }])), [3, 1, 2, 4]);
  assert.deepEqual(ids(sortRows(rows, [{ field: 'status', order: 'desc' }, { field: 'created_at', order: 'desc' }])), [2, 3, 1, 4], 'пустые в конце и по убыванию');
  // Числа — как числа, пустое — в конце
  assert.deepEqual(ids(sortRows(rows, [{ field: 'price', order: 'asc' }])), [2, 1, 4, 3]);
  assert.deepEqual(ids(sortRows(rows, [{ field: 'price', order: 'desc' }])), [4, 1, 2, 3]);
  assert.deepEqual(ids(sortRows([{ id: 'a', n: '10' }, { id: 'b', n: '9' }], [{ field: 'n', order: 'asc' }])), ['b', 'a'], 'цифры в строках — по значению');
  // Заголовок колонки: по возрастанию → по убыванию → выключено; многоуровневая заменяется одной
  assert.deepEqual(cycleHeaderSort([], 'price'), [{ field: 'price', order: 'asc' }]);
  assert.deepEqual(cycleHeaderSort([{ field: 'price', order: 'asc' }], 'price'), [{ field: 'price', order: 'desc' }]);
  assert.deepEqual(cycleHeaderSort([{ field: 'price', order: 'desc' }], 'price'), []);
  assert.deepEqual(cycleHeaderSort([{ field: 'status', order: 'asc' }, { field: 'price', order: 'asc' }], 'price'), [{ field: 'price', order: 'asc' }]);
  // Сохраненные уровни: неизвестные поля, мусор и повторы отбрасываются
  assert.deepEqual(parseSortRules('[{"field":"a","order":"desc"},{"field":"x","order":"asc"},{"field":"a","order":"asc"},{"field":"b","order":"up"}]', ['a', 'b']), [{ field: 'a', order: 'desc' }]);
  assert.deepEqual(parseSortRules('not json'), []);
  assert.deepEqual(parseSortRules(null), []);
  // Размер страницы: 25, 50, 100, 200; по умолчанию 25
  assert.deepEqual([...PAGE_SIZE_OPTIONS], [25, 50, 100, 200]);
  assert.equal(DEFAULT_PAGE_SIZE, 25);
  assert.equal(parsePageSize('100'), 100);
  assert.equal(parsePageSize('10'), 25, 'старое значение 10 — по умолчанию');
  assert.equal(parsePageSize(null), 25);
}

console.log('verify-kanban-order: OK');
