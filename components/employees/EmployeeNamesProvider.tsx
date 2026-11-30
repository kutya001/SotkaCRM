'use client';

import * as React from 'react';
import { useUser } from '@/components/auth/AuthProvider';

export interface EmployeeNameItem {
  user_id: string;
  full_name: string;
  short_name: string | null;
  color: string | null;
}

interface EmployeeNamesValue {
  /**
   * Имя сотрудника для интерфейса: короткое (если задано), иначе полное.
   * Ищет по id, а без id — по полному ФИО (для мест, где есть только имя).
   */
  nameOf: (userId?: string | null, fallback?: string | null) => string;
  reload: () => void;
}

const fallbackOnly: EmployeeNamesValue = {
  nameOf: (_id, fallback) => (fallback || '').trim() || 'Сотрудник',
  reload: () => undefined,
};

const EmployeeNamesContext = React.createContext<EmployeeNamesValue>(fallbackOnly);

/**
 * Справочник коротких имен сотрудников (users.short_name, миграция 057) для всего приложения:
 * загружается один раз после входа (GET /api/v1/employees/names), обновляется событием
 * «sotka:employee-names» после правки имени в профиле или в «Сотрудниках».
 */
export function EmployeeNamesProvider({ children }: { children: React.ReactNode }) {
  const user = useUser();
  const userId = user.profile?.user_id;
  const [items, setItems] = React.useState<EmployeeNameItem[]>([]);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch('/api/v1/employees/names', { cache: 'no-store', credentials: 'include' });
      if (!res.ok) return;
      const body = (await res.json()) as { items?: EmployeeNameItem[] };
      setItems(body.items || []);
    } catch {
      // Без справочника показываются полные имена
    }
  }, []);

  React.useEffect(() => {
    if (userId) void load();
  }, [userId, load]);

  React.useEffect(() => {
    const onChange = () => void load();
    window.addEventListener('sotka:employee-names', onChange);
    return () => window.removeEventListener('sotka:employee-names', onChange);
  }, [load]);

  const value = React.useMemo<EmployeeNamesValue>(() => {
    const byId = new Map(items.map((i) => [i.user_id, i]));
    const byFullName = new Map(items.map((i) => [i.full_name.trim().toLowerCase(), i]));
    return {
      nameOf: (id, fallback) => {
        const item = (id && byId.get(id)) || (fallback ? byFullName.get(fallback.trim().toLowerCase()) : undefined);
        return item?.short_name?.trim() || item?.full_name || (fallback || '').trim() || 'Сотрудник';
      },
      reload: () => void load(),
    };
  }, [items, load]);

  return <EmployeeNamesContext.Provider value={value}>{children}</EmployeeNamesContext.Provider>;
}

/** Имена сотрудников для интерфейса (короткие, если заданы) */
export function useEmployeeNames(): EmployeeNamesValue {
  return React.useContext(EmployeeNamesContext);
}

/** Сообщить приложению, что имена сотрудников изменились (после сохранения короткого имени) */
export function notifyEmployeeNamesChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('sotka:employee-names'));
}
