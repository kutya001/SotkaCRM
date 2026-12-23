import { AlertTriangle, Clock } from 'lucide-react';
import { formatDateTime } from '@/lib/utils/format';
import { sellersSyncWarning, type SellersSyncInfo } from '@/lib/sellers/sync-status';

/** Строка над реестром продавцов: когда данные обновлены из Sotka, и предупреждение, если они устарели */
export function SellersSyncStatus({ info, canSync }: { info: SellersSyncInfo; canSync: boolean }) {
  const warning = sellersSyncWarning(info, Date.now());
  const updated = info.synced_at ? formatDateTime(info.synced_at) : null;

  if (!warning) {
    return (
      <p className="flex items-center gap-1.5 px-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        <Clock className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
        <span>Данные из Sotka обновлены: {updated}</span>
      </p>
    );
  }
  return (
    <div
      role="status"
      className="flex items-start gap-2 px-3.5 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300"
    >
      <AlertTriangle className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
      <p className="min-w-0">
        <span className="font-semibold">{warning}</span>
        {updated && <span> Последнее обновление: {updated}.</span>}
        <span>{canSync ? ' Нажмите «Синхронизация».' : ' Сообщите администратору.'}</span>
      </p>
    </div>
  );
}
