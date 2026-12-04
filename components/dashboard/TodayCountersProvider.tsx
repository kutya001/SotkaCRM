'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { useUser } from '@/components/auth/AuthProvider';
import { api, DATA_CHANGED_EVENT } from '@/lib/api/client';
import { navBadgeCounts, TODAY_NAMESPACES, type TodayCountersDto } from '@/lib/dashboard/today';

interface TodayCountersValue {
  /** Ответ сервера; null — еще не загружено или ошибка первой загрузки */
  data: TodayCountersDto | null;
  status: 'loading' | 'ready' | 'error';
  /** Числа для пунктов меню по href раздела */
  badges: Record<string, number>;
  refresh: () => void;
}

const TodayCountersContext = React.createContext<TodayCountersValue>({
  data: null,
  status: 'loading',
  badges: {},
  refresh: () => undefined,
});

/** Не чаще: после перехода между разделами и возврата во вкладку */
const STALE_MS = 30_000;
/** Фоновое обновление, пока вкладка открыта */
const POLL_MS = 5 * 60_000;
/** Несколько мутаций подряд — одно обновление */
const DEBOUNCE_MS = 800;

/**
 * Счетчики «Мои дела на сегодня» для всего приложения (GET /api/v1/dashboard/today): числа в меню
 * (боковое, нижняя панель, «Еще») и блок на главной. Перечитываются после мутаций через клиент API
 * (событие «sotka:data-changed» из invalidateNamespaces), при смене раздела и возврате во вкладку,
 * если данные старше 30 с, и раз в 5 минут.
 */
export function TodayCountersProvider({ children }: { children: React.ReactNode }) {
  const user = useUser();
  const userId = user.profile?.user_id;
  const pathname = usePathname();
  const [data, setData] = React.useState<TodayCountersDto | null>(null);
  const [status, setStatus] = React.useState<TodayCountersValue['status']>('loading');
  const loadedAtRef = React.useRef(0);
  const seqRef = React.useRef(0);
  const timerRef = React.useRef<number | null>(null);

  const load = React.useCallback(async () => {
    if (!userId) return;
    const seq = ++seqRef.current;
    try {
      const res = await api.dashboard.getToday({ bypassCache: true });
      if (seq !== seqRef.current) return;
      setData(res || {});
      setStatus('ready');
      loadedAtRef.current = Date.now();
    } catch {
      if (seq !== seqRef.current) return;
      // Прежние числа остаются; без них — значки не показываются, на главной — «—»
      setStatus((prev) => (prev === 'ready' ? prev : 'error'));
    }
  }, [userId]);

  const scheduleLoad = React.useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void load();
    }, DEBOUNCE_MS);
  }, [load]);

  // Вход и смена пользователя
  React.useEffect(() => {
    setData(null);
    setStatus('loading');
    loadedAtRef.current = 0;
    if (userId) void load();
  }, [userId, load]);

  // Смена раздела: устаревшие числа обновляются
  React.useEffect(() => {
    if (userId && loadedAtRef.current && Date.now() - loadedAtRef.current > STALE_MS) void load();
  }, [pathname, userId, load]);

  // Мутации через клиент API
  React.useEffect(() => {
    const onChange = (e: Event) => {
      const namespaces: string[] = (e as CustomEvent<{ namespaces?: string[] }>).detail?.namespaces || [];
      if (namespaces.some((ns) => TODAY_NAMESPACES.some((key) => ns.includes(key)))) scheduleLoad();
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onChange);
  }, [scheduleLoad]);

  // Возврат во вкладку и фоновое обновление
  React.useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAtRef.current > STALE_MS) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(interval);
    };
  }, [userId, load]);

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    []
  );

  const value = React.useMemo<TodayCountersValue>(
    () => ({ data, status, badges: navBadgeCounts(data), refresh: () => void load() }),
    [data, status, load]
  );

  return <TodayCountersContext.Provider value={value}>{children}</TodayCountersContext.Provider>;
}

export function useTodayCounters(): TodayCountersValue {
  return React.useContext(TodayCountersContext);
}
