import * as React from 'react';
import { formatMoney } from '@/lib/utils/money';
import { formatMonth } from '@/lib/utils/format';
import { sumConfirmationShares, type ConnectionConfirmationPreview } from '@/lib/payroll/accrual-preview';

type NameOf = (userId?: string | null, fallback?: string | null) => string;

/**
 * Описание окна подтверждения (065): доли бонуса за подключение по участникам, месяц бонуса и начало
 * сопровождения. Окно подтверждения рисуется вне справочника имен, поэтому nameOf передает страница.
 */
export function ConfirmationSharesPreview({
  previews,
  nameOf,
}: {
  previews: ConnectionConfirmationPreview[] | null;
  nameOf: NameOf;
}) {
  if (!previews) {
    return (
      <p>
        Бонус за подключение начислится по правилам при подтверждении: поровну между участниками, в месяце подтверждения,
        если у продавца платный тариф. Сопровождение — со следующего месяца.
      </p>
    );
  }

  const pending = previews.filter((p) => p.wasPending);
  if (pending.length === 0) {
    return <p>Среди выбранных нет подключений, ожидающих подтверждения: ничего не изменится.</p>;
  }

  // Одно подключение: доли участников
  if (previews.length === 1) {
    const p = pending[0];
    return (
      <div className="space-y-2">
        {p.shares.length > 0 ? (
          <>
            <p>
              Бонус за подключение{p.bonusMonth ? ` за ${formatMonth(p.bonusMonth)}` : ''}: {formatMoney(p.total)}
              {p.shares.length > 1 ? ' — поровну между участниками:' : ':'}
            </p>
            <ul className="space-y-1">
              {p.shares.map((s) => (
                <li key={s.employee_id} className="flex items-center justify-between gap-3">
                  <span className="truncate">
                    {nameOf(s.employee_id)}
                    {s.share && <span className="text-zinc-500 dark:text-zinc-400"> · доля {s.share}</span>}
                  </span>
                  <span className="font-mono font-semibold flex-shrink-0">+{formatMoney(s.amount)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            Бонус за подключение сейчас не начислится: у продавца нет платного тарифа, он неактивен или у консультанта
            ставка 0%. Когда продавец перейдет на платный тариф, бонус доначислит процедура «Проверить бонусы за подключение».
          </p>
        )}
        {p.maintenanceStart && <p>Сопровождение — с {formatMonth(p.maintenanceStart)}, начисляется запуском «Начисления».</p>}
      </div>
    );
  }

  // Несколько подключений: итог по сотрудникам
  const perEmployee = sumConfirmationShares(previews);
  const total = perEmployee.reduce((sum, e) => sum + e.amount, 0);
  const skipped = previews.length - pending.length;
  return (
    <div className="space-y-2">
      <p>
        Подтвердится: {pending.length} подкл.
        {skipped > 0 ? `, пропущено (уже подтверждены или отклонены): ${skipped}` : ''}. Бонус за подключение
        {perEmployee.length > 0 ? ` — ${formatMoney(total)}:` : ' сейчас не начислится: у продавцов нет платного тарифа. Его доначислит «Проверить бонусы за подключение» после перехода на платный тариф.'}
      </p>
      {perEmployee.length > 0 && (
        <ul className="space-y-1 max-h-48 overflow-y-auto">
          {perEmployee.map((e) => (
            <li key={e.employee_id} className="flex items-center justify-between gap-3">
              <span className="truncate">
                {nameOf(e.employee_id)}
                <span className="text-zinc-500 dark:text-zinc-400"> · {e.count} подкл.</span>
              </span>
              <span className="font-mono font-semibold flex-shrink-0">+{formatMoney(e.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <p>Бонус — в месяце подтверждения, сопровождение — со следующего месяца.</p>
    </div>
  );
}
