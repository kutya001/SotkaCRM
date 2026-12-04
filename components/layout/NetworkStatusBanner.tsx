'use client';

import * as React from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

/** Сколько показывается «Связь восстановлена» */
const RESTORED_VISIBLE_MS = 4000;

/**
 * Плашка о связи: пропал интернет — «Нет подключения к интернету» (держится, пока связи нет),
 * связь вернулась — «Связь восстановлена» на несколько секунд. Сверху по центру, над содержимым.
 */
export function NetworkStatusBanner() {
  const [state, setState] = React.useState<'online' | 'offline' | 'restored'>('online');

  React.useEffect(() => {
    let timer: number | undefined;
    const goOffline = () => {
      window.clearTimeout(timer);
      setState('offline');
    };
    const goOnline = () => {
      setState((prev) => (prev === 'offline' ? 'restored' : prev));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setState((prev) => (prev === 'restored' ? 'online' : prev)), RESTORED_VISIBLE_MS);
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) setState('offline');
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  if (state === 'online') return null;
  const offline = state === 'offline';
  const Icon = offline ? WifiOff : Wifi;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 inset-x-0 z-toast flex justify-center px-4 pointer-events-none"
    >
      <div
        className={cn(
          'pointer-events-auto max-w-md flex items-start gap-2 px-4 py-2.5 rounded-2xl border shadow-lg backdrop-blur-xl text-xs font-semibold',
          offline
            ? 'bg-rose-50/95 dark:bg-rose-950/90 border-rose-500/30 text-rose-800 dark:text-rose-200'
            : 'bg-emerald-50/95 dark:bg-emerald-950/90 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
        )}
      >
        <Icon className="w-4 h-4 flex-shrink-0 mt-px" strokeWidth={2} />
        <span>
          {offline
            ? 'Нет подключения к интернету. Изменения не сохранятся, пока связь не вернется.'
            : 'Связь восстановлена. Если данные устарели — обновите таблицу кнопкой обновления.'}
        </span>
      </div>
    </div>
  );
}
