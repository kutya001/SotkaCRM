/**
 * Автор текущего запроса для журнала изменений (lead_events, миграция 057).
 * requireAuth() заводит держатель в контексте запроса (AsyncLocalStorage) и записывает в него
 * сотрудника; createAdminClient() добавляет его в заголовок x-crm-actor — триггер базы берет
 * автора оттуда. Только сервер: используется маршрутами, серверными действиями и сервисами.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

interface ActorHolder {
  userId: string | null;
}

const storage = new AsyncLocalStorage<ActorHolder>();

/**
 * Новый держатель автора для текущего запроса. Вызывать синхронно, до первого await в requireAuth:
 * тогда держатель виден и в продолжении вызывающего кода (маршрута, серверного действия).
 */
export function beginActorScope(): ActorHolder {
  const holder: ActorHolder = { userId: null };
  storage.enterWith(holder);
  return holder;
}

/** Сотрудник, от имени которого идет запрос (null — система: крон, вебхук, до проверки входа) */
export function currentActorId(): string | null {
  return storage.getStore()?.userId ?? null;
}

/** Явно задать автора (фоновые задачи от имени сотрудника) */
export function runAsActor<T>(userId: string | null, fn: () => T): T {
  return storage.run({ userId }, fn);
}
