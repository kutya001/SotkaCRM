/**
 * Порядок колонок таблицы (DataJournal): сохраненный пользователем порядок + колонки, которых в нем
 * еще нет (появились в новой версии). Новая колонка встает сразу после своей соседки слева по описанию
 * модуля — например, «Оператор» рядом с «Телефоном», а не в конец таблицы. Файл чистый.
 */
export function mergeColumnOrder(saved: readonly string[], columnKeys: readonly string[]): string[] {
  const known = new Set(columnKeys);
  const order = saved.filter((key, index) => known.has(key) && saved.indexOf(key) === index);
  columnKeys.forEach((key, index) => {
    if (order.includes(key)) return;
    // Ближайшая колонка слева по описанию, которая уже стоит в порядке
    let anchor = -1;
    for (let i = index - 1; i >= 0 && anchor === -1; i--) anchor = order.indexOf(columnKeys[i]);
    order.splice(anchor + 1, 0, key);
  });
  return order;
}
