'use client';

import * as React from 'react';
import { useUser } from '@/components/auth/AuthProvider';
import { api } from '@/lib/api/client';
import { setOperatorPrefixes, type OperatorPrefixLists } from '@/lib/utils/phone';

interface OperatorPrefixesValue {
  /** Растет при каждой смене кодов: зависимость для мемо, где оператор вычисляется по номеру */
  version: number;
  /** Сотрудник может править коды (право leads.operators) */
  canManage: boolean;
  /** Применить сохраненные коды сразу во всем приложении (после правки в окне «Коды операторов») */
  apply: (lists: OperatorPrefixLists) => void;
  reload: () => void;
}

const OperatorPrefixesContext = React.createContext<OperatorPrefixesValue>({
  version: 0,
  canManage: false,
  apply: (lists) => setOperatorPrefixes(lists),
  reload: () => undefined,
});

/**
 * Коды мобильных операторов (миграция 060) для всего приложения: после входа загружаются правки
 * администратора (GET /api/v1/settings/operators) и подменяют коды по умолчанию в detectMobileOperator.
 * Метки операторов (OperatorBadge) подписаны на version и перерисовываются после загрузки или правки.
 */
export function OperatorPrefixesProvider({ children }: { children: React.ReactNode }) {
  const user = useUser();
  const userId = user.profile?.user_id;
  const [version, setVersion] = React.useState(0);
  const [canManage, setCanManage] = React.useState(false);

  const apply = React.useCallback((lists: OperatorPrefixLists) => {
    setOperatorPrefixes(lists);
    setVersion((v) => v + 1);
  }, []);

  const load = React.useCallback(async () => {
    try {
      const res = await api.settings.operators({ bypassCache: true });
      const lists = Object.fromEntries(res.operators.map((o) => [o.id, o.prefixes])) as OperatorPrefixLists;
      setCanManage(Boolean(res.can_manage));
      apply(lists);
    } catch {
      // Без ответа сервера остаются коды по умолчанию
    }
  }, [apply]);

  React.useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  const value = React.useMemo(() => ({ version, canManage, apply, reload: load }), [version, canManage, apply, load]);
  return <OperatorPrefixesContext.Provider value={value}>{children}</OperatorPrefixesContext.Provider>;
}

export function useOperatorPrefixes(): OperatorPrefixesValue {
  return React.useContext(OperatorPrefixesContext);
}
