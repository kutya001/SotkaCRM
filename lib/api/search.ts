/**
 * Поиск по нескольким колонкам через фильтр PostgREST `.or()`.
 *
 * Запятая, точка, двоеточие и скобки в тексте поиска ломают разбор фильтра (ошибка 500),
 * поэтому значение берется в двойные кавычки. Кавычки и обратная косая черта внутри значения
 * заменяются пробелом: так строку нельзя «закрыть» и дописать свое условие.
 */
export function postgrestIlikeValue(query: string): string {
  const safe = query.replace(/["\\]/g, ' ').trim();
  return `"%${safe}%"`;
}

/** Условие «хотя бы одна колонка содержит текст» для `.or()` */
export function ilikeAnyFilter(columns: readonly string[], query: string): string {
  const value = postgrestIlikeValue(query);
  return columns.map((column) => `${column}.ilike.${value}`).join(',');
}
