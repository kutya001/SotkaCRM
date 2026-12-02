/**
 * Имя клиента лида по умолчанию. Номер — главное в лиде, имя часто неизвестно при первом звонке:
 * пустое имя при создании или правке сохраняется как «Без имени». Скрипты продаж такое имя
 * не подставляют в {имя} — как будто имени нет. Файл чистый: используется сервером, окнами и проверками.
 */
export const UNNAMED_CLIENT = 'Без имени';

/** Имя для сохранения: обрезанное, пустое — «Без имени» */
export function clientNameOrDefault(value: string | null | undefined): string {
  const name = (value ?? '').trim();
  return name || UNNAMED_CLIENT;
}

/** Имя не указано: пусто или «Без имени» (в любом регистре) */
export function isUnnamedClient(name: string | null | undefined): boolean {
  const value = (name ?? '').trim().toLowerCase();
  return value === '' || value === UNNAMED_CLIENT.toLowerCase();
}
