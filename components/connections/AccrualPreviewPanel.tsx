'use client';

import * as React from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { ModalCallout } from '@/components/ui/Modal';
import { useEmployeeNames } from '@/components/employees/EmployeeNamesProvider';
import { formatMoney } from '@/lib/utils/money';
import { formatMonth } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import { groupAccrualPreview, previewTotal, type PreviewAccrualRow } from '@/lib/payroll/accrual-preview';

export interface AccrualPreviewData {
  rows: PreviewAccrualRow[];
  maintenanceSkipped: number;
}

/**
 * Предпросмотр начисления (065): кому и сколько будет начислено — по сотрудникам, со списком строк.
 * Суммы посчитаны базой тем же начислением с откатом, поэтому совпадают с запуском.
 */
export function AccrualPreviewPanel({ preview, month }: { preview: AccrualPreviewData; month: string }) {
  const { nameOf } = useEmployeeNames();
  const groups = React.useMemo(() => groupAccrualPreview(preview.rows), [preview.rows]);
  const total = React.useMemo(() => previewTotal(preview.rows), [preview.rows]);
  const [openId, setOpenId] = React.useState<string | null>(null);

  if (preview.rows.length === 0) {
    return (
      <ModalCallout tone="info">
        <span className="flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 mt-px flex-shrink-0" strokeWidth={2} />
          <span>
            За {formatMonth(month)} начислять нечего: начисления уже есть, срок сопровождения закончился или подключения не
            подходят под условия.
            {preview.maintenanceSkipped > 0 &&
              ` Сопровождение пропущено у ${preview.maintenanceSkipped} подкл.: в месяце бонуса за подключение оно не начисляется.`}
          </span>
        </span>
      </ModalCallout>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-zinc-700 dark:text-zinc-200">
          Будет начислено: {preview.rows.length} {preview.rows.length === 1 ? 'строка' : 'строк'} · {groups.length} сотр.
        </span>
        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">+{formatMoney(total)}</span>
      </div>
      <div className="rounded-xl border border-zinc-200/70 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800/60 max-h-72 overflow-y-auto">
        {groups.map((g) => {
          const isOpen = openId === g.employee_id;
          return (
            <div key={g.employee_id}>
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : g.employee_id)}
                aria-expanded={isOpen}
                className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 cursor-pointer"
              >
                <ChevronDown
                  className={cn('w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 transition-transform flex-shrink-0', isOpen && 'rotate-180')}
                  strokeWidth={2}
                />
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">{nameOf(g.employee_id)}</span>
                  <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                    {[
                      g.connectionCount > 0 ? `за подключение: ${g.connectionCount} · ${formatMoney(g.connectionAmount)}` : null,
                      g.maintenanceCount > 0 ? `сопровождение: ${g.maintenanceCount} · ${formatMoney(g.maintenanceAmount)}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">+{formatMoney(g.total)}</span>
              </button>
              {isOpen && (
                <ul className="px-3 pb-2 pl-8 space-y-1">
                  {g.rows.map((r, i) => (
                    <li key={i} className="flex items-start justify-between gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                      <span className="min-w-0 truncate" title={r.note}>
                        {r.note || (r.operation_type === 'accrual_maintenance' ? 'Сопровождение' : 'Бонус за подключение')}
                        <span className="text-zinc-500 dark:text-zinc-400"> · {formatMonth(r.settlement_month)}</span>
                      </span>
                      <span className="font-mono flex-shrink-0">+{formatMoney(r.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {preview.maintenanceSkipped > 0 && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">
          Сопровождение пропущено у {preview.maintenanceSkipped} подкл.: в месяце бонуса за подключение оно не начисляется, начнется
          со следующего месяца.
        </p>
      )}
    </div>
  );
}
