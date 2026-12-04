'use client';

import * as React from 'react';
import { humanizeErrorMessage } from '@/lib/api/network-errors';
import { Check, AlertCircle, Info, X } from 'lucide-react';
import {
  STALE_DEPLOYMENT_MESSAGE,
  isStaleDeploymentError,
  recoverFromStaleDeployment,
} from '@/lib/utils/deployment';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  type?: ToastType;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType) => void;
}

const ToastContext = React.createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);

  const showToast = React.useCallback((message: string, type: ToastType = 'success') => {
    // Сообщение об устаревшем клиенте после деплоя: вместо технической ошибки
    // показываем понятный текст и перезагружаем страницу
    if (type === 'error' && isStaleDeploymentError(message) && recoverFromStaleDeployment()) {
      message = STALE_DEPLOYMENT_MESSAGE;
      type = 'info';
    }
    // «Failed to fetch», «Load failed» и т. п. из серверных действий и запросов — по-русски
    if (type === 'error') message = humanizeErrorMessage(message);

    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, message, type }]);

    // Ошибку нужно успеть прочитать: она держится дольше, длинный текст — еще дольше
    const ttl = type === 'error' ? Math.min(10000, Math.max(6000, message.length * 60)) : 3000;
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, ttl);
  }, []);

  // Ошибки загрузки чанков старой версии (next/dynamic) не проходят через showToast
  React.useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => {
      if (isStaleDeploymentError(event.reason) && recoverFromStaleDeployment()) {
        event.preventDefault();
        showToast(STALE_DEPLOYMENT_MESSAGE, 'info');
      }
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [showToast]);

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {/* До lg — над подвалом страниц и нижней навигацией, чтобы не закрывать их */}
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-[calc(var(--app-pager-bottom)+3.5rem)] lg:bottom-6 left-1/2 -translate-x-1/2 z-toast flex flex-col items-center gap-2 pointer-events-none px-4 w-full max-w-sm"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : undefined}
            className="pointer-events-auto flex items-center gap-2.5 px-4 py-2.5 rounded-2xl backdrop-blur-xl bg-zinc-900/90 dark:bg-zinc-100/90 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200/30 shadow-2xl text-xs font-medium animate-in fade-in slide-in-from-bottom-3 duration-200"
          >
            {toast.type === 'success' && (
              <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600 flex-shrink-0" strokeWidth={2} />
            )}
            {toast.type === 'error' && (
              <AlertCircle className="w-4 h-4 text-rose-400 dark:text-rose-600 flex-shrink-0" strokeWidth={2} />
            )}
            {toast.type === 'info' && (
              <Info className="w-4 h-4 text-sky-400 dark:text-sky-600 flex-shrink-0" strokeWidth={2} />
            )}
            <span className="flex-1">{toast.message}</span>
            <button
              type="button"
              onClick={() => removeToast(toast.id)}
              className="tap-target relative p-1 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-white dark:hover:text-zinc-900 transition-colors"
              aria-label="Закрыть уведомление"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = React.useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
