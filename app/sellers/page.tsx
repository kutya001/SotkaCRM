'use client';

import { useEmployeeNames } from '@/components/employees/EmployeeNamesProvider';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AppLayout } from '@/components/layout/AppLayout';
import {
  DataJournal,
  JournalMenuItem,
  PIPELINE_STATUS_OPTIONS,
  type ColumnDef,
  type StatusOption,
  type DataJournalTab,
  type JournalExternalFilter,
} from '@/components/ui/DataJournal';
import { OperatorBadge } from '@/components/ui/OperatorBadge';
import { EntityModal, type EntityFieldConfig } from '@/components/ui/EntityModal';
import { FormattedDate } from '@/components/ui/FormattedDate';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog, useConfirm } from '@/components/ui/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { formatPhoneDisplay } from '@/lib/utils/phone';
import { formatDateTime } from '@/lib/utils/format';
import { api } from '@/lib/api/client';
import { loadAllPages } from '@/lib/api/load-pages';
import {
  getSellersStats,
  getManagersList,
  deleteSellerPermanently,
  type SellerItem,
  type SellersStats,
} from './actions';
import {
  Store,
  UserCheck,
  ShieldAlert,
  Wallet,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Link2,
  Trash2,
  Users,
  UserMinus,
  Receipt,
  UserPlus,
  Hourglass,
  XCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  BadgeCheck,
  BadgeX,
  CircleHelp,
} from 'lucide-react';
import { SellerTransactionsTab } from '@/components/sellers/SellerTransactionsTab';
import { createClient } from '@/lib/supabase/client';
import dynamic from 'next/dynamic';
import { useUser } from '@/components/auth/AuthProvider';
import type { UserRole } from '@/types/database.types';
import { EmployeeBadge, EmployeeColorDot } from '@/components/ui/EmployeeBadge';
import { ConnectionStaffModal, type StaffSelection } from '@/components/connections/ConnectionStaffModal';
import type { ConnectionItem } from '@/app/connections/actions';

const LinkSellerLeadModal = dynamic(
  () => import('@/components/sellers/LinkSellerLeadModal').then((m) => m.LinkSellerLeadModal),
  { ssr: false }
);

const SELLER_MODERATION_OPTIONS: StatusOption[] = [
  {
    value: 'approved',
    label: 'Одобрен',
    colorClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    dotColor: 'bg-emerald-500',
  },
  {
    value: 'pending',
    label: 'На модерации',
    colorClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
    dotColor: 'bg-amber-500',
  },
  {
    value: 'rejected',
    label: 'Отклонен',
    colorClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
    dotColor: 'bg-rose-500',
  },
  {
    value: 'blocked',
    label: 'Заблокирован',
    colorClass: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30',
    dotColor: 'bg-zinc-500',
  },
];

type SubscriptionFilter = 'all' | 'active' | 'inactive' | 'unknown';

/** Подписка организации в Sotka HQ (047): метка в шапке карточки, колонке, группировке и фильтре */
const SUBSCRIPTION_OPTIONS: StatusOption[] = [
  {
    value: 'active',
    label: 'Подписка активна',
    colorClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    dotColor: 'bg-emerald-500',
    icon: BadgeCheck,
  },
  {
    value: 'inactive',
    label: 'Без подписки',
    colorClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
    dotColor: 'bg-rose-500',
    icon: BadgeX,
  },
  {
    value: 'unknown',
    label: 'Не проверено',
    colorClass: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30',
    dotColor: 'bg-zinc-400',
    icon: CircleHelp,
  },
];

/** Строка реестра: вложенные значения продублированы плоскими полями — у каждой колонки своя сортировка и фильтр */
type SellerRow = SellerItem & {
  /** Статус связанного лида (колонка «Статус лида») */
  linked_lead_status: string | null;
  /** Подтверждение текущего подключения (колонка «Подтверждение») */
  connection_confirmation: string | null;
};

const CONNECTION_CONFIRMATION_FILTER_OPTIONS = [
  { value: 'pending', label: 'Ожидает подтверждения' },
  { value: 'confirmed', label: 'Подтверждено' },
  { value: 'rejected', label: 'Отклонено' },
];

const LEAD_STATUS_FILTER_OPTIONS = PIPELINE_STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
/** После правки до стольких продавцов обновляются точечно, больше — перезагрузка реестра */
const POINT_REFRESH_LIMIT = 25;

function subscriptionStateOf(seller: Pick<SellerItem, 'subscription_state'>): 'active' | 'inactive' | 'unknown' {
  return seller.subscription_state === 'active' || seller.subscription_state === 'inactive'
    ? seller.subscription_state
    : 'unknown';
}

/** Подсказка к метке подписки: статус и тариф в Sotka HQ, срок, время проверки */
function subscriptionHint(seller: SellerItem): string {
  const parts: string[] = [];
  if (seller.hq_tariff) parts.push(`Тариф: ${seller.hq_tariff}`);
  if (seller.hq_subscription_status) parts.push(`Статус в Sotka HQ: ${seller.hq_subscription_status}`);
  if (seller.hq_subscription_until) parts.push(`Оплачено до: ${formatDateTime(seller.hq_subscription_until)}`);
  parts.push(
    seller.hq_subscription_synced_at
      ? `Проверено: ${formatDateTime(seller.hq_subscription_synced_at)}`
      : 'Подписка еще не сверялась с Sotka HQ'
  );
  return parts.join('\n');
}

/** Бейдж статуса подтверждения подключения администратором (миграция 037); showConfirmed — метка и для подтвержденного */
function ConnectionConfirmationBadge({
  status,
  reason,
  size = 'sm',
  showConfirmed = false,
}: {
  status?: string | null;
  reason?: string | null;
  size?: 'xs' | 'sm';
  showConfirmed?: boolean;
}) {
  if (status === 'confirmed' && showConfirmed) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 ${
          size === 'xs' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[11px]'
        }`}
        title="Подключение подтверждено администратором"
      >
        <CheckCircle2 className="w-3 h-3" strokeWidth={2} />
        Подтверждено
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 ${
          size === 'xs' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[11px]'
        }`}
        title="Подключение ожидает подтверждения администратора"
      >
        <Hourglass className="w-3 h-3" strokeWidth={2} />
        Ожидает подтверждения
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 ${
          size === 'xs' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[11px]'
        }`}
        title={reason ? `Причина: ${reason}` : 'Подключение отклонено администратором'}
      >
        <XCircle className="w-3 h-3" strokeWidth={2} />
        Отклонено
      </span>
    );
  }
  return null;
}

export default function SellersPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const user = useUser();
  const { nameOf } = useEmployeeNames();
  const currentUserId = user.profile?.user_id || '';
  // Права назначенной роли
  const canTake = user.can('sellers.take');
  const canLinkLead = user.can('sellers.link_lead');
  const canUnlinkLead = user.can('sellers.unlink_lead');
  const canDeleteSeller = user.can('sellers.delete');
  const canBulk = user.can('sellers.bulk');
  const canSync = user.can('sellers.sync');
  const canViewAllSellers = user.canViewAll('sellers');

  const [sellers, setSellers] = React.useState<SellerItem[]>([]);
  const [totalCount, setTotalCount] = React.useState(0);
  const [isLoading, setIsLoading] = React.useState(true);
  const [currentUserRole, setCurrentUserRole] = React.useState<UserRole>(user.role);
  const [userName, setUserName] = React.useState(user.userName);
  const [userLogin, setUserLogin] = React.useState(user.userLogin);

  // Статистика базы продавцов; null — не загружена или не посчиталась: в карточках «—», а не нули
  const [stats, setStats] = React.useState<SellersStats | null>(null);

  // Список консультантов для фильтрации и назначения
  const [managers, setManagers] = React.useState<
    { user_id: string; full_name: string; role: string; login: string; color?: string }[]
  >([]);

  // Состояние модального окна EntityModal (строго режим просмотра)
  const [modalState, setModalState] = React.useState<{
    isOpen: boolean;
    mode: 'view';
    selectedSeller: SellerItem | null;
  }>({
    isOpen: false,
    mode: 'view',
    selectedSeller: null,
  });

  // Состояние модального окна связывания с лидом
  const [linkLeadModal, setLinkLeadModal] = React.useState<{
    isOpen: boolean;
    seller: SellerItem | null;
  }>({
    isOpen: false,
    seller: null,
  });

  // Состояние активной вкладки модального окна продавца
  const [sellerModalTab, setSellerModalTab] = React.useState<string>('main');

  // Состояние диалога отвязки лида от продавца
  const [sellerToUnlink, setSellerToUnlink] = React.useState<SellerItem | null>(null);
  const [isUnlinkingLead, setIsUnlinkingLead] = React.useState(false);

  // Состояние диалога безвозвратного удаления продавца (Admin Only)
  const [sellerToDelete, setSellerToDelete] = React.useState<SellerItem | null>(null);
  const [isDeletingSeller, setIsDeletingSeller] = React.useState(false);

  const handleConfirmUnlinkLead = async () => {
    if (!sellerToUnlink) return;
    setIsUnlinkingLead(true);
    try {
      await api.sellers.unlinkLead(sellerToUnlink.seller_phone);
      showToast('Лид успешно отвязан от продавца', 'success');
      setSellerToUnlink(null);
      setModalState({ isOpen: false, mode: 'view', selectedSeller: null });
      await refreshSellers([sellerToUnlink.seller_phone]);
    } catch (err: any) {
      showToast(err.message || 'Ошибка при отвязке лида', 'error');
    } finally {
      setIsUnlinkingLead(false);
    }
  };

  const handleConfirmDeleteSeller = async () => {
    if (!sellerToDelete) return;
    setIsDeletingSeller(true);
    try {
      const res = await deleteSellerPermanently(sellerToDelete.seller_phone);
      if (!res.success) {
        throw new Error(res.error || 'Ошибка при удалении');
      }
      showToast('Продавец навсегда удален из базы', 'success');
      setSellerToDelete(null);
      if (modalState.selectedSeller?.seller_phone === sellerToDelete.seller_phone) {
        setModalState({ isOpen: false, mode: 'view', selectedSeller: null });
      }
      await refreshSellers([sellerToDelete.seller_phone]);
    } catch (err: any) {
      showToast(err.message || 'Ошибка удаления продавца', 'error');
    } finally {
      setIsDeletingSeller(false);
    }
  };

  // Поиск и Фильтры (ЯРУС 1)
  const [searchQuery, setSearchQuery] = React.useState('');
  const [curatorTab, setCuratorTab] = React.useState<string>(
    user.canViewAll('sellers') ? 'all' : 'my'
  );
  const [filterActive, setFilterActive] = React.useState<string>('all');
  const [filterManager, setFilterManager] = React.useState<string>('all');
  const [filterSubscription, setFilterSubscription] = React.useState<SubscriptionFilter>('all');
  const [hasAvailableLeads, setHasAvailableLeads] = React.useState<boolean>(false);

  const formatPhone = (p?: string | null) => formatPhoneDisplay(p);

  // Массовые действия для администратора
  const [selectedSellerIds, setSelectedSellerIds] = React.useState<string[]>([]);
  const [isBatchLoading, setIsBatchLoading] = React.useState(false);

  // Загрузка данных: весь доступный реестр постранично за один раз.
  // Вкладки и фильтры (консультант, активность, поиск) работают на клиенте без повторных запросов.
  // bypassCache — принудительное обновление из тулбара (мимо SWR-кэша клиента API)
  // Номер загрузки: результат устаревшей (запущенной до новой) не перезаписывает свежие данные
  const loadSeqRef = React.useRef(0);
  const fetchSellersData = React.useCallback(
    async (_page = 1, _search = '', silent = false, bypassCache = false) => {
      const seq = ++loadSeqRef.current;
      const isCurrent = () => seq === loadSeqRef.current;
      if (!silent) {
        setIsLoading(true);
      }
      try {
        // Каждая страница дополняется консультантами, лидами и подключениями (фильтры .in() по номерам)
        const PAGE_SIZE = 200;
        const pageParams = { pageSize: PAGE_SIZE, moderation: 'all', isActive: 'all', managerId: 'all', bypassCache } as const;
        const [sellersRes, leadsCheckRes, statsRes, managersRes] = await Promise.all([
          api.sellers.getAll({ page: 1, ...pageParams }),
          api.sellers.checkAvailableLeads({ bypassCache }).catch(() => ({ has_available_leads: false, available_count: 0 })),
          // Счетчики не ломают загрузку реестра: при ошибке в карточках «—»
          getSellersStats().catch(() => null),
          getManagersList(),
        ]);
        if (!isCurrent()) return;
        setStats(statsRes);
        setManagers(managersRes);
        setHasAvailableLeads(Boolean(leadsCheckRes.has_available_leads));

        // Первая страница — сразу на экран, остальные — параллельно (lib/api/load-pages.ts)
        const { items, total } = await loadAllPages<SellerItem>({
          pageSize: PAGE_SIZE,
          first: sellersRes,
          fetchPage: (page) => api.sellers.getAll({ page, ...pageParams }),
          keyOf: (seller) => seller.seller_phone,
          onFirstPage: (firstItems, firstTotal) => {
            if (!isCurrent()) return;
            setSellers(firstItems);
            setTotalCount(firstTotal);
            if (!silent) setIsLoading(false);
          },
        });
        if (!isCurrent()) return;
        setSellers(items);
        setTotalCount(total);
      } catch (err: any) {
        console.error(err);
        if (!isCurrent()) return;
        if (err.status === 403 || err.message?.includes('SMM')) {
          showToast('Доступ к базе продавцов закрыт для SMM-специалистов', 'error');
          router.push('/leads');
          return;
        }
        showToast(err.message || 'Ошибка при загрузке базы продавцов', 'error');
      } finally {
        if (!silent && isCurrent()) {
          setIsLoading(false);
        }
      }
    },
    [router, showToast]
  );

  /**
   * После правки обновляются только затронутые продавцы (тем же запросом реестра с поиском по номеру —
   * с консультантом, лидом и подключением), счетчики и признак свободных лидов — без загрузки всего реестра.
   * Продавец, которого сотрудник больше не видит или который удален, убирается из списка.
   * Большой пакет или сбой — полная перезагрузка.
   */
  const refreshSellers = React.useCallback(
    async (phones: string[]) => {
      const unique = Array.from(new Set(phones.filter(Boolean)));
      if (unique.length === 0) return;
      if (unique.length > POINT_REFRESH_LIMIT) {
        await fetchSellersData(1, '', true, true);
        return;
      }
      try {
        const fresh = await Promise.all(
          unique.map((phone) =>
            api.sellers
              .getAll({ page: 1, pageSize: 20, search: phone, moderation: 'all', isActive: 'all', managerId: 'all', bypassCache: true })
              .then((res: { items?: SellerItem[] }) => ({
                phone,
                seller: (res.items || []).find((s) => s.seller_phone === phone) || null,
              }))
          )
        );
        const updated = new Map(fresh.filter((f) => f.seller).map((f) => [f.phone, f.seller as SellerItem]));
        const removed = new Set(fresh.filter((f) => !f.seller).map((f) => f.phone));
        setSellers((prev) => {
          const known = new Set(prev.map((s) => s.seller_phone));
          const added = Array.from(updated.values()).filter((s) => !known.has(s.seller_phone));
          const next = prev
            .filter((s) => !removed.has(s.seller_phone))
            .map((s) => updated.get(s.seller_phone) || s);
          return added.length > 0 ? [...added, ...next] : next;
        });
        setModalState((prev) => {
          const phone = prev.selectedSeller?.seller_phone;
          if (!phone) return prev;
          if (removed.has(phone)) return { isOpen: false, mode: 'view', selectedSeller: null };
          const seller = updated.get(phone);
          return seller ? { ...prev, selectedSeller: seller } : prev;
        });
        getSellersStats().then(setStats, () => setStats(null));
        api.sellers
          .checkAvailableLeads({ bypassCache: true })
          .then((res) => setHasAvailableLeads(Boolean(res.has_available_leads)))
          .catch(() => {});
      } catch {
        await fetchSellersData(1, '', true, true);
      }
    },
    [fetchSellersData]
  );

  // Клиентская фильтрация: вкладка (все / мои / без консультанта), консультант и активность
  // По умолчанию в реестре только продавцы, прошедшие модерацию; остальные («другие организации»:
  // на модерации, отклонённые, заблокированные) выбираются полем «Организации» в окне «Фильтры и сортировка»
  const [showOthers, setShowOthers] = React.useState(false);
  const baseSellers = React.useMemo(
    () => sellers.filter((s) => (showOthers ? s.moderation !== 'approved' : s.moderation === 'approved')),
    [sellers, showOthers]
  );
  const othersCount = React.useMemo(() => sellers.filter((s) => s.moderation !== 'approved').length, [sellers]);

  const visibleSellers = React.useMemo(() => {
    return baseSellers.filter((s) => {
      if (curatorTab === 'my' && s.manager_id !== currentUserId) return false;
      if (curatorTab === 'unassigned' && s.manager_id) return false;
      if (filterActive !== 'all' && String(Boolean(s.is_active)) !== filterActive) return false;
      if (filterManager === 'my' && s.manager_id !== currentUserId) return false;
      if (filterManager === 'unassigned' && s.manager_id) return false;
      if (filterManager !== 'all' && filterManager !== 'my' && filterManager !== 'unassigned' && s.manager_id !== filterManager) return false;
      if (filterSubscription !== 'all' && subscriptionStateOf(s) !== filterSubscription) return false;
      return true;
    });
  }, [baseSellers, curatorTab, currentUserId, filterActive, filterManager, filterSubscription]);

  // Строки реестра: плоские поля для колонок «Статус лида» и «Подтверждение» (сортировка и фильтры)
  const sellerRows: SellerRow[] = React.useMemo(
    () =>
      visibleSellers.map((s) => ({
        ...s,
        linked_lead_status: s.linked_lead?.status ?? null,
        connection_confirmation: s.connection?.confirmation_status ?? null,
      })),
    [visibleSellers]
  );

  // Разделение по подписке Sotka HQ в текущей выборке (модерация): для показателей и фильтра
  const subscriptionCounts = React.useMemo(() => {
    const counts = { active: 0, inactive: 0, unknown: 0 };
    for (const s of baseSellers) counts[subscriptionStateOf(s)]++;
    return counts;
  }, [baseSellers]);

  // Итоги транзакций Sotka HQ: дозаполняются в фоне для продавцов без итогов или с устаревшими (> 24 ч)
  const hqRefreshRef = React.useRef<Promise<void> | null>(null);
  const refreshHqTotals = React.useCallback(
    async (force = false) => {
      if (hqRefreshRef.current) return hqRefreshRef.current;
      const run = (async () => {
        try {
          const res = await api.sellers.refreshHqTotals(force ? { stale_hours: 1 } : {});
          if (res.refreshed > 0) await fetchSellersData(1, '', true);
        } catch (err: any) {
          console.warn('[sellers] Итоги транзакций Sotka HQ не обновлены:', err?.message);
        } finally {
          hqRefreshRef.current = null;
        }
      })();
      hqRefreshRef.current = run;
      return run;
    },
    [fetchSellersData]
  );
  const hqAutoRequestedRef = React.useRef(false);
  React.useEffect(() => {
    if (hqAutoRequestedRef.current || sellers.length === 0 || !user.can('sellers.transactions')) return;
    const staleBefore = Date.now() - 24 * 3_600_000;
    // Итоги транзакций устарели или подписка организации еще не сверялась с Sotka HQ (047)
    const needsRefresh = sellers.some(
      (s) =>
        s.organization_id &&
        !s.is_deleted_from_source &&
        (!s.hq_tx_synced_at || new Date(s.hq_tx_synced_at).getTime() < staleBefore || !s.hq_subscription_synced_at)
    );
    if (!needsRefresh) return;
    hqAutoRequestedRef.current = true;
    void refreshHqTotals();
  }, [sellers, user, refreshHqTotals]);

  // Синхронизация реестра с Sotka HQ API (только из модуля «Продавцы»)
  const [isSyncing, setIsSyncing] = React.useState(false);
  const [lastSyncedAt, setLastSyncedAt] = React.useState<string | null>(null);
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem('crm_last_sotka_sync');
      if (saved) setLastSyncedAt(saved);
    } catch {}
  }, []);

  // Стандартная кнопка «Обновить список» тулбара DataJournal: тихое обновление (реестр не размонтируется)
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const handleRefresh = React.useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await fetchSellersData(1, '', true, true);
      if (user.can('sellers.transactions')) await refreshHqTotals(true);
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, fetchSellersData, user, refreshHqTotals]);

  const handleSyncApi = React.useCallback(async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const data = await api.sellers.syncSotka();
      const syncedAtIso = new Date().toISOString();
      setLastSyncedAt(syncedAtIso);
      try {
        localStorage.setItem('crm_last_sotka_sync', syncedAtIso);
      } catch {}
      if (data.done === false) {
        showToast(
          `Синхронизировано ${data.synced_count} продавцов, пройдено ${data.next_offset ?? 0} из ${data.total_available}. Нажмите еще раз — синхронизация продолжится с этого места.`,
          'info'
        );
      } else {
        showToast(`Синхронизация завершена: ${data.synced_count} продавцов (всего ${data.total_available})`, 'success');
      }
      await fetchSellersData(1, '', true);
    } catch (err: any) {
      showToast(err.message || 'Сбой при обращении к API Sotka', 'error');
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, showToast, fetchSellersData]);

  // Итог массового действия: сколько выполнено и первая причина отказа (например, выплаты по подключению)
  const showBatchResult = (res: { affected_count: number; errors?: string[] }, total: number, doneLabel: string) => {
    const done = Number(res?.affected_count ?? 0);
    const errors = res?.errors || [];
    if (errors.length === 0) {
      showToast(`${doneLabel}: ${done} из ${total}`, 'success');
      return;
    }
    const reason = errors[0].replace(/^[^:]*:\s*/, '');
    showToast(`${doneLabel}: ${done} из ${total}. Не выполнено: ${errors.length} — ${reason}`, done > 0 ? 'info' : 'error');
  };

  const handleBatchManager = async (managerId: string | null, clearSelection: () => void) => {
    if (selectedSellerIds.length === 0) return;
    setIsBatchLoading(true);
    try {
      const res = await api.sellers.batch({
        seller_ids: selectedSellerIds,
        action: 'change_manager',
        manager_id: managerId,
      });
      showBatchResult(res, selectedSellerIds.length, managerId ? 'Консультант назначен' : 'Консультант снят');
      clearSelection();
      await refreshSellers(selectedSellerIds);
    } catch (err: any) {
      showToast(err.message || 'Ошибка массового назначения консультанта', 'error');
    } finally {
      setIsBatchLoading(false);
    }
  };

  const handleBatchDelete = async (clearSelection: () => void) => {
    if (selectedSellerIds.length === 0) return;
    const ok = await confirm({
      title: 'Удалить выбранных продавцов?',
      subtitle: `Выбрано продавцов: ${selectedSellerIds.length}`,
      description: 'Записи будут удалены из локальной базы SotkaCRM, привязанные лиды — отвязаны.',
      tone: 'danger',
      icon: Trash2,
      confirmLabel: 'Удалить',
    });
    if (!ok) return;
    setIsBatchLoading(true);
    try {
      const res = await api.sellers.batch({
        seller_ids: selectedSellerIds,
        action: 'delete',
      });
      showBatchResult(res, selectedSellerIds.length, 'Удалено');
      clearSelection();
      await refreshSellers(selectedSellerIds);
    } catch (err: any) {
      showToast(err.message || 'Ошибка массового удаления', 'error');
    } finally {
      setIsBatchLoading(false);
    }
  };

  // Вкладки по консультантам для DataJournal
  const sellerTabs: DataJournalTab[] = React.useMemo(() => {
    return [
      { id: 'all', label: 'Все', icon: Users, count: baseSellers.length },
      { id: 'my', label: 'Мои продавцы', icon: UserCheck, count: baseSellers.filter((s) => s.manager_id === currentUserId).length },
      { id: 'unassigned', label: 'Без консультанта', icon: UserMinus, count: baseSellers.filter((s) => !s.manager_id).length },
    ];
  }, [baseSellers, currentUserId]);

  // Вкладка — чистый клиентский фильтр: данные не перезапрашиваются
  const handleTabChange = (tabId: string) => {
    setCuratorTab(tabId);
  };

  React.useEffect(() => {
    if (user.profile) {
      if (!user.can('sellers.menu')) {
        showToast('Доступ к реестру продавцов не предусмотрен вашей ролью', 'error');
        router.push('/leads');
        return;
      }
      setCurrentUserRole(user.role);
      setUserName(user.userName);
      setUserLogin(user.userLogin);
    }
  }, [user, router, showToast]);

  React.useEffect(() => {
    fetchSellersData();
  }, [fetchSellersData]);

  // Консультант берет свободного одобренного продавца себе (подключение ждет подтверждения администратора)
  const canTakeSeller = React.useCallback(
    (seller: SellerItem) =>
      canTake &&
      !seller.manager_id &&
      seller.moderation === 'approved' &&
      !seller.is_deleted_from_source,
    [canTake]
  );

  const [takingPhone, setTakingPhone] = React.useState<string | null>(null);
  // Быстрое действие «Подключить…»: окно выбора участников и сопровождающих (043)
  const [connectModal, setConnectModal] = React.useState<{ open: boolean; seller: SellerItem | null }>({ open: false, seller: null });
  const canConfirmConnections = user.can('connections.confirm');

  const handleTakeSelf = React.useCallback(
    (seller: SellerItem) => {
      if (!canTakeSeller(seller)) return;
      setConnectModal({ open: true, seller });
    },
    [canTakeSeller]
  );

  const handleConnectSubmit = async (selection: StaffSelection) => {
    const seller = connectModal.seller;
    if (!seller) return;
    const participants = selection.participants && selection.participants.length > 0 ? selection.participants : [currentUserId];
    setTakingPhone(seller.seller_phone);
    const previousSellers = sellers;
    const me = managers.find((m) => m.user_id === currentUserId);
    const confirmation: 'pending' | 'confirmed' = canConfirmConnections ? 'confirmed' : 'pending';
    // Оптимистичное обновление: консультант — создающий сотрудник
    setSellers((prev) =>
      prev.map((s) =>
        s.seller_phone === seller.seller_phone
          ? {
              ...s,
              manager_id: currentUserId,
              manager_user: me
                ? { user_id: me.user_id, full_name: me.full_name, role: me.role, login: me.login, color: me.color }
                : { user_id: currentUserId, full_name: user.userName || 'Вы', role: 'consultant', login: user.userLogin || '' },
              connection: { connection_id: s.connection?.connection_id || '', manager_id: currentUserId, confirmation_status: confirmation },
            }
          : s
      )
    );

    try {
      const res = await api.sellers.connect(seller.seller_phone, { participants, maintenance: selection.maintenance });
      showToast(res.message || 'Продавец подключен', confirmation === 'confirmed' ? 'success' : 'info');
      if (res.skipped && res.skipped.length > 0) showToast(res.skipped.join('; '), 'info');
      setConnectModal({ open: false, seller: null });
      setModalState((prev) =>
        prev.selectedSeller?.seller_phone === seller.seller_phone
          ? {
              ...prev,
              selectedSeller: {
                ...prev.selectedSeller,
                manager_id: currentUserId,
                manager_user: me
                  ? { user_id: me.user_id, full_name: me.full_name, role: me.role, login: me.login, color: me.color }
                  : prev.selectedSeller.manager_user,
                connection: { connection_id: res.connection_id || '', manager_id: currentUserId, confirmation_status: res.confirmation_status || confirmation },
              },
            }
          : prev
      );
      await refreshSellers([seller.seller_phone]);
    } catch (err: any) {
      setSellers(previousSellers);
      showToast(err.message || 'Не удалось подключить продавца', 'error');
      if (err.code === 'SELLER_ALREADY_TAKEN') {
        setConnectModal({ open: false, seller: null });
        await refreshSellers([seller.seller_phone]);
      }
    } finally {
      setTakingPhone(null);
    }
  };

  // Сотрудники существующего подключения продавца: окно из модуля «Подключения» (админ — любой состав, участник — исключение)
  const canEditConnections = user.can('connections.edit');
  const [staffEdit, setStaffEdit] = React.useState<{ open: boolean; connection: ConnectionItem | null; loadingPhone: string | null }>({
    open: false,
    connection: null,
    loadingPhone: null,
  });
  const [isStaffSaving, setIsStaffSaving] = React.useState(false);

  const isParticipantOfSeller = React.useCallback(
    (seller: SellerItem) => {
      if (!currentUserId || !seller.connection) return false;
      if (seller.manager_id === currentUserId) return true;
      return (seller.connection.participants || []).some((p) => p.user_id === currentUserId);
    },
    [currentUserId]
  );
  const canManageSellerStaff = React.useCallback(
    (seller: SellerItem) =>
      Boolean(seller.connection?.connection_id) && seller.connection?.confirmation_status !== 'rejected' && (canEditConnections || isParticipantOfSeller(seller)),
    [canEditConnections, isParticipantOfSeller]
  );

  const openSellerStaff = React.useCallback(
    async (seller: SellerItem) => {
      const connectionId = seller.connection?.connection_id;
      if (!connectionId) return;
      setStaffEdit((prev) => ({ ...prev, loadingPhone: seller.seller_phone }));
      try {
        const conn = (await api.connections.getById(connectionId, { bypassCache: true })) as ConnectionItem;
        setStaffEdit({ open: true, connection: conn, loadingPhone: null });
      } catch (err: any) {
        showToast(err.message || 'Не удалось загрузить подключение', 'error');
        setStaffEdit({ open: false, connection: null, loadingPhone: null });
      }
    },
    [showToast]
  );

  const handleStaffEditSubmit = async (selection: StaffSelection) => {
    const conn = staffEdit.connection;
    if (!conn) return;
    setIsStaffSaving(true);
    try {
      const res = await api.connections.assignStaff(conn.connection_id, selection);
      const parts: string[] = [];
      if (res.participantsChanged) parts.push('состав участников изменен');
      if (res.confirmed) parts.push('подключение подтверждено');
      if (res.maintenanceUpdated > 0) parts.push(`сопровождение: ${res.maintenanceUpdated} мес.`);
      showToast(parts.length > 0 ? `Сотрудники назначены: ${parts.join(', ')}` : 'Изменений нет', 'success');
      if (res.skipped.length > 0) showToast(res.skipped.join('; '), 'info');
      setStaffEdit({ open: false, connection: null, loadingPhone: null });
      await refreshSellers([conn.seller_phone]);
    } catch (err: any) {
      showToast(err.message || 'Не удалось назначить сотрудников', 'error');
    } finally {
      setIsStaffSaving(false);
    }
  };

  /**
   * Консультант продавца для не-администратора: бейдж и статус подтверждения.
   * В ячейке реестра (inCell) — только участники одной строкой: подтверждение — отдельная колонка,
   * «Взять себе» — в контекстном меню строки; кнопка «Взять себе» остается только в карточке продавца (allowTake).
   */
  const renderCuratorReadOnly = React.useCallback(
    (seller: SellerItem, size: 'xs' | 'sm' = 'sm', allowTake = false, inCell = false) => {
      if (canTakeSeller(seller)) {
        if (allowTake) {
          return (
            <Button
              variant="info"
              size="xs"
              loading={takingPhone === seller.seller_phone}
              onClick={(e) => {
                e.stopPropagation();
                handleTakeSelf(seller);
              }}
              leftIcon={<UserPlus className="w-3 h-3" strokeWidth={2} />}
              title="Подключить продавца: вы — обязательный участник, можно добавить коллег"
            >
              Подключить…
            </Button>
          );
        }
        return (
          <span
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-md"
            title="Свободный продавец: «Подключить…» — в меню строки (ПКМ / «⋯»)"
          >
            {takingPhone === seller.seller_phone ? 'Подключаем…' : 'Свободен'}
          </span>
        );
      }
      const people =
        seller.connection?.participants && seller.connection.participants.length > 0
          ? seller.connection.participants
          : seller.manager_user
          ? [seller.manager_user]
          : [];
      if (people.length === 0) {
        return <span className="text-[11px] text-zinc-500 dark:text-zinc-400 italic">— Не назначен —</span>;
      }
      if (inCell) {
        return (
          <div className="flex items-center gap-1 min-w-0 overflow-hidden">
            {people.map((p) => (
              <EmployeeBadge key={p.user_id} name={p.full_name} color={p.color} size={people.length > 1 ? 'xs' : size} />
            ))}
            {people.length > 1 && <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 flex-shrink-0">1/{people.length}</span>}
          </div>
        );
      }
      return (
        <div className="flex flex-col items-start gap-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1">
            {people.map((p) => (
              <EmployeeBadge key={p.user_id} name={p.full_name} color={p.color} size={people.length > 1 ? 'xs' : size} />
            ))}
            {people.length > 1 && <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">1/{people.length}</span>}
          </div>
          <ConnectionConfirmationBadge
            status={seller.connection?.confirmation_status}
            reason={seller.connection?.rejection_reason}
            size="xs"
          />
        </div>
      );
    },
    [canTakeSeller, takingPhone, handleTakeSelf]
  );

  // Конфигурация колонок DataJournal (мемоизирована для стабилизации виртуализатора)
  // Одна колонка — один параметр в одну строку: магазин, тариф подписки, списания, сотрудники,
  // подтверждение и статус лида — отдельными колонками со своей сортировкой и фильтром
  const columns: ColumnDef<SellerRow>[] = React.useMemo(
    () => [
      {
        key: 'seller_name',
        label: 'Продавец',
        minWidth: 180,
        sortable: true,
        filterable: true,
        cardTitle: true,
        textValue: (row: SellerRow) => row.seller_name || row.store || 'Без имени',
        renderCell: (row: SellerRow) => (
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-6 h-6 rounded-lg flex items-center justify-center font-medium text-xs flex-shrink-0 ${
              row.is_deleted_from_source
                ? 'bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                : 'bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400'
            }`}>
              <Store className="w-3.5 h-3.5" strokeWidth={1.75} />
            </div>
            <span
              className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate"
              title={row.seller_name || undefined}
            >
              {row.seller_name || 'Не указано'}
            </span>
            {row.is_deleted_from_source && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 flex-shrink-0">
                Удален в HQ
              </span>
            )}
          </div>
        ),
      },
      {
        // Статусная колонка: в карточке метка подписки выводится в шапке; тариф — колонка «Тариф подписки»
        key: 'subscription_state',
        label: 'Подписка',
        type: 'status',
        width: 170,
        minWidth: 140,
        sortable: true,
        filterable: true,
        groupable: true,
        statusOptions: SUBSCRIPTION_OPTIONS,
        renderCell: (row: SellerRow) => {
          const opt = SUBSCRIPTION_OPTIONS.find((o) => o.value === subscriptionStateOf(row)) || SUBSCRIPTION_OPTIONS[2];
          const Icon = opt.icon;
          return (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${opt.colorClass}`}
              title={subscriptionHint(row)}
            >
              {Icon && <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} />}
              {opt.label}
            </span>
          );
        },
      },
      {
        key: 'hq_tariff',
        label: 'Тариф подписки',
        width: 150,
        minWidth: 120,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        renderCell: (row: SellerRow) =>
          row.hq_tariff ? (
            <span className="text-xs text-zinc-700 dark:text-zinc-300 truncate" title={row.hq_tariff}>
              {row.hq_tariff}
            </span>
          ) : (
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">—</span>
          ),
      },
      {
        key: 'store',
        label: 'Магазин',
        minWidth: 140,
        sortable: true,
        filterable: true,
        renderCell: (row: SellerItem) => (
          <span className="text-xs text-zinc-700 dark:text-zinc-300 font-medium truncate">
            {row.store || '—'}
          </span>
        ),
      },
      {
        key: 'seller_phone',
        label: 'Телефон',
        type: 'phone',
        width: 170,
        minWidth: 140,
        sortable: true,
        filterable: true,
        phoneAccessor: (row: SellerItem) => row.seller_phone,
        renderCell: (row: SellerItem) => (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-mono text-zinc-800 dark:text-zinc-200 truncate">{formatPhone(row.seller_phone)}</span>
            <OperatorBadge phone={row.seller_phone} />
          </span>
        ),
      },
      {
        key: 'balance',
        label: 'Баланс',
        type: 'currency',
        width: 130,
        minWidth: 110,
        sortable: true,
        filterable: true,
        renderCell: (row: SellerItem) => {
          const bal = Number(row.balance) || 0;
          return (
            <span
              className={`text-xs font-semibold font-mono ${
                bal > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {bal.toLocaleString('ru-RU')} сом
            </span>
          );
        },
      },
      {
        key: 'hq_topups_total',
        label: 'Пополнения HQ',
        type: 'number',
        width: 140,
        minWidth: 120,
        sortable: true,
        filterable: true,
        renderCell: (row: SellerRow) => {
          if (!row.hq_tx_synced_at) {
            return <span className="text-[11px] text-zinc-500 dark:text-zinc-400 italic">нет данных</span>;
          }
          return (
            <span
              className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-600 dark:text-emerald-400"
              title={`Транзакции Sotka HQ на ${formatDateTime(row.hq_tx_synced_at)}`}
            >
              <ArrowDownToLine className="w-3 h-3 flex-shrink-0" strokeWidth={2} />
              +{(Number(row.hq_topups_total) || 0).toLocaleString('ru-RU')}
            </span>
          );
        },
      },
      {
        key: 'hq_charges_total',
        label: 'Списания HQ',
        type: 'number',
        width: 140,
        minWidth: 120,
        sortable: true,
        filterable: true,
        renderCell: (row: SellerRow) => {
          if (!row.hq_tx_synced_at) {
            return <span className="text-[11px] text-zinc-500 dark:text-zinc-400 italic">нет данных</span>;
          }
          return (
            <span
              className="inline-flex items-center gap-1 font-mono text-[11px] text-rose-600 dark:text-rose-400"
              title={`Транзакции Sotka HQ на ${formatDateTime(row.hq_tx_synced_at)}`}
            >
              <ArrowUpFromLine className="w-3 h-3 flex-shrink-0" strokeWidth={2} />
              −{(Number(row.hq_charges_total) || 0).toLocaleString('ru-RU')}
            </span>
          );
        },
      },
      {
        key: 'plan_name',
        label: 'Тариф',
        width: 120,
        minWidth: 100,
        sortable: true,
        filterable: true,
        groupable: true,
        renderCell: (row: SellerItem) => (
          <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/60 dark:border-zinc-700/60">
            {row.plan_name || 'Базовый'}
          </span>
        ),
      },
      {
        key: 'moderation',
        label: 'Модерация',
        width: 140,
        minWidth: 120,
        sortable: true,
        filterable: true,
        groupable: true,
        renderCell: (row: SellerItem) => {
          const modOpt =
            SELLER_MODERATION_OPTIONS.find((o) => o.value === row.moderation) ||
            SELLER_MODERATION_OPTIONS[0];
          return (
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${modOpt.colorClass}`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${modOpt.dotColor || 'bg-current'}`}
              />
              {modOpt.label}
            </span>
          );
        },
      },
      {
        key: 'is_active',
        label: 'Статус',
        width: 110,
        minWidth: 90,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        filterOptions: [
          { value: 'true', label: 'Активен' },
          { value: 'false', label: 'Неактивен' },
        ],
        renderCell: (row: SellerItem) => (
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] font-medium ${
              row.is_active
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                : 'bg-zinc-200/60 dark:bg-zinc-800 text-zinc-500 border border-zinc-300/40 dark:border-zinc-700/40'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                row.is_active ? 'bg-emerald-500' : 'bg-zinc-400'
              }`}
            />
            {row.is_active ? 'Активен' : 'Неактивен'}
          </span>
        ),
      },
      {
        key: 'outlets_count',
        label: 'Точек',
        type: 'number',
        width: 100,
        minWidth: 80,
        sortable: true,
        filterable: true,
        renderCell: (row: SellerRow) => (
          <span className="text-xs text-zinc-600 dark:text-zinc-400 font-mono">{row.outlets_count}</span>
        ),
      },
      {
        key: 'employees_count',
        label: 'Сотрудников',
        type: 'number',
        width: 120,
        minWidth: 90,
        sortable: true,
        filterable: true,
        renderCell: (row: SellerRow) => (
          <span className="text-xs text-zinc-600 dark:text-zinc-400 font-mono">{row.employees_count}</span>
        ),
      },
      {
        key: 'registered_at',
        label: 'Регистрация',
        width: 120,
        minWidth: 100,
        sortable: true,
        filterable: false,
        renderCell: (row: SellerItem) => (
          <span className="text-xs text-zinc-600 dark:text-zinc-400 font-mono whitespace-nowrap">
            <FormattedDate date={row.registered_at} type="dateTime" fallback="—" />
          </span>
        ),
      },
      {
        key: 'manager_id',
        label: 'Участники подключения',
        width: 210,
        minWidth: 170,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        filterOptions: [
          { value: '', label: '— Не назначен —' },
          ...managers.map((m) => ({ value: m.user_id, label: m.full_name })),
        ],
        // Назначение сотрудников — в меню строки («Подключить…» / «Сотрудники подключения…»); ячейка — только отображение
        renderCell: (row: SellerRow) => renderCuratorReadOnly(row, 'sm', false, true),
      },
      {
        key: 'connection_confirmation',
        label: 'Подтверждение',
        width: 190,
        minWidth: 160,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        filterOptions: CONNECTION_CONFIRMATION_FILTER_OPTIONS,
        renderCell: (row: SellerRow) =>
          row.connection_confirmation ? (
            <ConnectionConfirmationBadge
              status={row.connection_confirmation}
              reason={row.connection?.rejection_reason}
              showConfirmed
            />
          ) : (
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">—</span>
          ),
      },
      {
        key: 'linked_lead',
        label: 'Лид',
        width: 175,
        minWidth: 145,
        sortable: false,
        filterable: false,
        renderCell: (row: SellerRow) => {
          if (row.linked_lead) {
            return (
              <div className="flex items-center gap-1.5 min-w-0" title={`Лид: ${row.linked_lead.client_name}`}>
                <span className="w-5 h-5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                  <UserCheck className="w-3 h-3" strokeWidth={2} />
                </span>
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {row.linked_lead.client_name}
                </span>
              </div>
            );
          }

          // Привязка лида — в контекстном меню строки (ПКМ / «⋯»); ячейка — только отображение
          if (hasAvailableLeads && canLinkLead && (!row.manager_id || canViewAllSellers || isParticipantOfSeller(row))) {
            return (
              <span
                className="text-[11px] text-blue-600 dark:text-blue-400 italic"
                title={row.manager_id ? 'Лид привяжется к подключению продавца (меню строки: ПКМ / «⋯»)' : 'Привязать свободный лид можно из меню строки (ПКМ / «⋯»)'}
              >
                Можно связать с лидом
              </span>
            );
          }

          return <span className="text-[11px] text-zinc-500 dark:text-zinc-400">—</span>;
        },
      },
      {
        key: 'linked_lead_status',
        label: 'Статус лида',
        width: 150,
        minWidth: 120,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        filterOptions: LEAD_STATUS_FILTER_OPTIONS,
        renderCell: (row: SellerRow) =>
          row.linked_lead_status ? (
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium truncate">
              {row.linked_lead_status}
            </span>
          ) : (
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">—</span>
          ),
      },
    ],
    [canLinkLead, managers, hasAvailableLeads, renderCuratorReadOnly, canViewAllSellers, isParticipantOfSeller]
  );

  // Конфигурация полей для EntityModal
  const modalFields: EntityFieldConfig<SellerItem>[] = [
    {
      name: 'seller_name',
      label: 'ФИО продавца',
      type: 'text',
      immutable: true,
      helperText: 'Синхронизируется из Sotka API',
    },
    {
      name: 'store',
      label: 'Название магазина',
      type: 'text',
      immutable: true,
    },
    {
      name: 'linked_lead',
      label: 'Связанный лид из воронки',
      type: 'text',
      immutable: true,
      renderCustomView: (_val: any, data: SellerItem) => {
        if (!data.linked_lead) {
          return (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Прямое подключение (без лида)</span>
          );
        }
        return (
          <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                {data.linked_lead.client_name}
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                ID: {data.linked_lead.lead_id.slice(0, 8)}...
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              Лид: {data.linked_lead.status}
            </span>
          </div>
        );
      },
    },
    {
      name: 'seller_phone',
      label: 'Телефон',
      type: 'phone',
      immutable: true,
      helperText: 'Формат: 996XXXXXXXXX (12 цифр)',
    },
    {
      name: 'balance',
      label: 'Баланс (сом)',
      type: 'currency',
      immutable: true,
    },
    {
      name: 'plan_name',
      label: 'Тарифный план',
      type: 'text',
      immutable: true,
    },
    {
      name: 'subscription_state',
      label: 'Подписка в Sotka HQ',
      type: 'text',
      immutable: true,
      renderCustomView: (_val: any, data: SellerItem) => {
        const opt = SUBSCRIPTION_OPTIONS.find((o) => o.value === subscriptionStateOf(data)) || SUBSCRIPTION_OPTIONS[2];
        const Icon = opt.icon;
        return (
          <div className="space-y-1 text-right">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold border ${opt.colorClass}`}>
              {Icon && <Icon className="w-3.5 h-3.5" strokeWidth={2} />}
              {opt.label}
            </span>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 space-y-0.5">
              {data.hq_tariff && <div>Тариф: {data.hq_tariff}</div>}
              {data.hq_subscription_status && <div>Статус в Sotka HQ: {data.hq_subscription_status}</div>}
              {data.hq_subscription_until && (
                <div>
                  Оплачено до: <FormattedDate date={data.hq_subscription_until} type="dateTime" />
                </div>
              )}
              <div>
                {data.hq_subscription_synced_at ? (
                  <>
                    Проверено: <FormattedDate date={data.hq_subscription_synced_at} type="dateTime" />
                  </>
                ) : (
                  'Подписка еще не сверялась с Sotka HQ'
                )}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      name: 'moderation',
      label: 'Статус модерации',
      type: 'text',
      immutable: true,
    },
    {
      name: 'is_active',
      label: 'Активность',
      type: 'text',
      immutable: true,
      renderCustomView: (val: any) => (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium ${
            val
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-500'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${val ? 'bg-emerald-500' : 'bg-zinc-400'}`}
          />
          {val ? 'Аккаунт активен' : 'Аккаунт отключен'}
        </span>
      ),
    },
    {
      name: 'outlets_count',
      label: 'Количество торговых точек',
      type: 'number',
      immutable: true,
    },
    {
      name: 'employees_count',
      label: 'Количество сотрудников',
      type: 'number',
      immutable: true,
    },
    {
      name: 'brands',
      label: 'Бренды',
      type: 'text',
      immutable: true,
      helperText: 'Список брендов продавца',
    },
    {
      name: 'registered_at',
      label: 'Дата регистрации в Sotka',
      type: 'text',
      immutable: true,
      renderCustomView: (val: any) => (
        <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
          <FormattedDate date={val} type="dateTime" fallback="Нет данных" />
        </span>
      ),
    },
    {
      name: 'last_activity',
      label: 'Последняя активность',
      type: 'text',
      immutable: true,
      renderCustomView: (val: any) => (
        <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
          <FormattedDate date={val} type="dateTime" fallback="Нет активности" />
        </span>
      ),
    },
    {
      name: 'synced_at',
      label: 'Последняя синхронизация',
      type: 'text',
      immutable: true,
      renderCustomView: (val: any) => (
        <span className="text-xs font-mono text-zinc-500">
          <FormattedDate date={val} type="dateTime" fallback="Не синхронизировался" />
        </span>
      ),
    },
    {
      name: 'manager_id',
      label: 'Участники подключения',
      type: 'text',
      immutable: true,
      renderCustomView: (_val: any, data: SellerItem) => (
        <div className="w-full space-y-2">
          {renderCuratorReadOnly(data, 'sm', true)}
          {canManageSellerStaff(data) && (
            <Button
              variant="outline"
              size="xs"
              loading={staffEdit.loadingPhone === data.seller_phone}
              onClick={(e) => {
                e.stopPropagation();
                openSellerStaff(data);
              }}
              leftIcon={<Users className="w-3 h-3" strokeWidth={2} />}
              title={canEditConnections ? 'Участники и сопровождающие по месяцам' : 'Исключить себя или коллегу из подключения / сопровождения'}
            >
              Сотрудники подключения…
            </Button>
          )}
        </div>
      ),
    },
  ];

  // Поля фильтров страницы — верх окна «Фильтры» реестра
  const filterFields = (
    <div className="space-y-3.5">
      <div>
        <label
          htmlFor="sellers-filter-moderation"
          className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5"
        >
          Организации
        </label>
        <select
          id="sellers-filter-moderation"
          value={showOthers ? 'others' : 'approved'}
          onChange={(e) => setShowOthers(e.target.value === 'others')}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          <option value="approved">Прошедшие модерацию ({sellers.length - othersCount})</option>
          <option value="others">Другие: не прошли модерацию ({othersCount})</option>
        </select>
        <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
          Другие — на модерации, отклоненные и заблокированные
        </p>
      </div>

      <div>
        <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5">
          Подписка в Sotka HQ
        </label>
        <select
          value={filterSubscription}
          onChange={(e) => setFilterSubscription(e.target.value as SubscriptionFilter)}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          <option value="all">Все организации</option>
          <option value="active">С активной подпиской ({subscriptionCounts.active})</option>
          <option value="inactive">Без подписки ({subscriptionCounts.inactive})</option>
          <option value="unknown">Не проверено ({subscriptionCounts.unknown})</option>
        </select>
      </div>

      <div>
        <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5">
          Активность
        </label>
        <select
          value={filterActive}
          onChange={(e) => setFilterActive(e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          <option value="all">Все статусы активности</option>
          <option value="true">● Только активные</option>
          <option value="false">● Только неактивные</option>
        </select>
      </div>

      <div>
        <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5">
          Консультант
        </label>
        <select
          value={filterManager}
          onChange={(e) => setFilterManager(e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          {!canViewAllSellers ? (
            <>
              <option value="all">Все доступные</option>
              <option value="my">● Мои продавцы</option>
              <option value="unassigned">— Свободные (без консультанта) —</option>
            </>
          ) : (
            <>
              <option value="all">Все консультанты</option>
              <option value="unassigned">— Без консультанта —</option>
              {managers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  ● {nameOf(m.user_id, m.full_name)}
                </option>
              ))}
            </>
          )}
        </select>
      </div>
    </div>
  );

  // Организации (не по умолчанию), подписка, активность и консультант — чипами в строке «Активные фильтры»
  // реестра (снять — крестиком; чип «Организации» возвращает к прошедшим модерацию)
  const externalFilters: JournalExternalFilter[] = React.useMemo(() => {
    const chips: JournalExternalFilter[] = [];
    if (showOthers) {
      chips.push({
        key: 'moderation',
        label: 'Организации',
        value: 'Не прошли модерацию',
        dotClassName: 'bg-amber-500',
        onRemove: () => setShowOthers(false),
      });
    }
    if (filterSubscription !== 'all') {
      const option = SUBSCRIPTION_OPTIONS.find((o) => o.value === filterSubscription);
      chips.push({
        key: 'subscription',
        label: 'Подписка',
        value: filterSubscription === 'active' ? 'Активна' : option?.label || filterSubscription,
        dotClassName: option?.dotColor,
        onRemove: () => setFilterSubscription('all'),
      });
    }
    if (filterActive !== 'all') {
      chips.push({
        key: 'active',
        label: 'Активность',
        value: filterActive === 'true' ? 'Только активные' : 'Только неактивные',
        dotClassName: filterActive === 'true' ? 'bg-emerald-500' : 'bg-zinc-400',
        onRemove: () => setFilterActive('all'),
      });
    }
    if (filterManager !== 'all') {
      const managerId = filterManager === 'my' ? currentUserId : filterManager;
      const manager = managers.find((m) => m.user_id === managerId);
      chips.push({
        key: 'manager',
        label: 'Консультант',
        value:
          filterManager === 'my'
            ? 'Мои продавцы'
            : filterManager === 'unassigned'
              ? 'Без консультанта'
              : nameOf(filterManager, manager?.full_name),
        dotColor: filterManager === 'unassigned' ? '#9CA3AF' : manager?.color || undefined,
        onRemove: () => setFilterManager('all'),
      });
    }
    return chips;
  }, [showOthers, filterSubscription, filterActive, filterManager, managers, currentUserId, nameOf]);

  // Контекстные действия тулбара реестра продавцов (ЯРУС 3); «Обновить» — стандартная кнопка DataJournal.
  // Выбор «прошедшие модерацию / другие организации» — поле «Организации» в окне «Фильтры и сортировка»
  const sellerActions = canSync ? (
    <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
      <button
        type="button"
        onClick={handleSyncApi}
        disabled={isSyncing}
        data-tour="sellers-sync"
        className={`h-9 md:h-11 w-9 md:w-auto p-0 md:px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center md:gap-2 transition-all active:scale-95 shadow-sm border island-interactive flex-shrink-0 ${
          isSyncing
            ? 'bg-blue-500/10 text-blue-600 border-blue-500/30 cursor-wait'
            : 'bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-zinc-900 border-transparent'
        }`}
        title={lastSyncedAt ? `Синхронизация API Sotka HQ. Последняя: ${formatDateTime(lastSyncedAt)}` : 'Запустить синхронизацию с платформой Sotka HQ'}
        aria-label="Синхронизация API"
      >
        <RefreshCw className={`w-4 h-4 flex-shrink-0 ${isSyncing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
        <span className="hidden md:inline">{isSyncing ? 'Синхронизация...' : 'Синхронизация API'}</span>
      </button>
    </div>
  ) : null;

  // Действия строки: только в контекстном меню DataJournal (ПКМ / «⋯» / карточка)
  const renderCustomRowActions = React.useCallback(
    (row: SellerItem) => {
      const canTakeRow = canTakeSeller(row);
      const canStaff = canManageSellerStaff(row);
      // Привязка лида (046): свободный продавец — любой с правом; подключенный — администратор или участник подключения
      const canLink =
        hasAvailableLeads &&
        canLinkLead &&
        !row.linked_lead &&
        (!row.manager_id || canViewAllSellers || isParticipantOfSeller(row));

      if (!canTakeRow && !canStaff && !canLink && !canDeleteSeller) {
        return null;
      }

      return (
        <>
          {canStaff && (
            <JournalMenuItem
              icon={Users}
              label={staffEdit.loadingPhone === row.seller_phone ? 'Загрузка…' : 'Сотрудники подключения…'}
              tone="info"
              disabled={staffEdit.loadingPhone === row.seller_phone}
              title={canEditConnections ? 'Участники и сопровождающие по месяцам' : 'Исключить себя или коллегу из подключения / сопровождения'}
              onClick={() => openSellerStaff(row)}
            />
          )}
          {canTakeRow && (
            <JournalMenuItem
              icon={UserPlus}
              label={takingPhone === row.seller_phone ? 'Подключаем…' : 'Подключить…'}
              tone="info"
              disabled={takingPhone === row.seller_phone}
              title="Подключить продавца: вы — обязательный участник, можно добавить коллег и сопровождающих"
              onClick={() => handleTakeSelf(row)}
            />
          )}
          {canLink && (
            <JournalMenuItem
              icon={Link2}
              label="Связать с лидом"
              tone="info"
              title="Привязать свободный лид"
              onClick={() => setLinkLeadModal({ isOpen: true, seller: row })}
            />
          )}
          {canDeleteSeller && (
            <JournalMenuItem
              icon={Trash2}
              label={row.is_deleted_from_source ? 'Удалить навсегда (в HQ удален)' : 'Удалить навсегда'}
              tone="danger"
              title="Удалить продавца из базы SotkaCRM навсегда"
              onClick={() => setSellerToDelete(row)}
            />
          )}
        </>
      );
    },
    [canTakeSeller, canManageSellerStaff, canEditConnections, staffEdit.loadingPhone, openSellerStaff, hasAvailableLeads, canLinkLead, canViewAllSellers, isParticipantOfSeller, canDeleteSeller, takingPhone, handleTakeSelf]
  );

  // Статистика модуля: показывается над тулбаром DataJournal и сворачивается его кнопкой
  const sellersStats = (
    <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2 sm:gap-3">
      {/* Всего продавцов */}
      <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl island-glass border border-white/20 dark:border-zinc-800/40 flex items-center gap-2.5 sm:gap-3">
        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
          <Store className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 truncate">Всего продавцов</div>
          <div className="text-base sm:text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100">{stats ? stats.total : '—'}</div>
        </div>
      </div>

      {/* Подписка Sotka HQ: плитки — переключатели фильтра по подписке (в текущей выборке модерации) */}
      {(
        [
          { state: 'active' as const, label: 'С подпиской', tone: 'text-emerald-600 dark:text-emerald-400', iconBg: 'bg-emerald-500/10', ring: 'ring-emerald-500/60', Icon: BadgeCheck },
          { state: 'inactive' as const, label: 'Без подписки', tone: 'text-rose-600 dark:text-rose-400', iconBg: 'bg-rose-500/10', ring: 'ring-rose-500/60', Icon: BadgeX },
        ]
      ).map(({ state, label, tone, iconBg, ring, Icon }) => {
        const selected = filterSubscription === state;
        return (
          <button
            key={state}
            type="button"
            onClick={() => setFilterSubscription(selected ? 'all' : state)}
            aria-pressed={selected}
            title={
              (selected ? 'Показать всех продавцов' : `Показать только: ${label.toLowerCase()}`) +
              (subscriptionCounts.unknown > 0 ? `\nНе проверено в Sotka HQ: ${subscriptionCounts.unknown}` : '')
            }
            className={`p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl island-glass border border-white/20 dark:border-zinc-800/40 flex items-center gap-2.5 sm:gap-3 text-left transition-all ${
              selected ? `ring-2 ${ring}` : 'hover:border-zinc-300 dark:hover:border-zinc-700'
            }`}
          >
            <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl ${iconBg} ${tone} flex items-center justify-center flex-shrink-0`}>
              <Icon className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{label}</div>
              <div className={`text-base sm:text-lg font-bold font-mono ${tone}`}>{subscriptionCounts[state]}</div>
              {state === 'inactive' && subscriptionCounts.unknown > 0 && (
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">не проверено: {subscriptionCounts.unknown}</div>
              )}
            </div>
          </button>
        );
      })}

      {/* Активных */}
      <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl island-glass border border-white/20 dark:border-zinc-800/40 flex items-center gap-2.5 sm:gap-3">
        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
          <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 truncate">Активные</div>
          <div className="text-base sm:text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400">{stats ? stats.active : '—'}</div>
        </div>
      </div>

      {/* Без консультанта */}
      <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl island-glass border border-white/20 dark:border-zinc-800/40 flex items-center gap-2.5 sm:gap-3">
        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0">
          <UserMinus className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 truncate">Без консультанта</div>
          <div className="text-base sm:text-lg font-bold font-mono text-amber-600 dark:text-amber-400">
            {stats ? Math.max(0, stats.total - stats.assigned) : '—'}
          </div>
        </div>
      </div>

      {/* Закреплено */}
      <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl island-glass border border-white/20 dark:border-zinc-800/40 flex items-center gap-2.5 sm:gap-3">
        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center flex-shrink-0">
          <UserCheck className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 truncate">С консультантом</div>
          <div className="text-base sm:text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100">
            {stats ? stats.assigned : '—'}
            {stats && <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-normal"> / {stats.total}</span>}
          </div>
        </div>
      </div>

      {/* Общий баланс */}
      <div className="col-span-2 xl:col-span-1 p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl island-glass border border-white/20 dark:border-zinc-800/40 flex items-center gap-2.5 sm:gap-3">
        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center flex-shrink-0">
          <Wallet className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 truncate">Общий баланс</div>
          <div className="text-sm sm:text-base lg:text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100 truncate">
            {stats ? `${stats.totalBalance.toLocaleString('ru-RU')} сом` : '—'}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <AppLayout
      userRole={currentUserRole}
      userName={userName}
      userLogin={userLogin}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Поиск по имени, телефону или магазину..."
    >
      <div className="space-y-4">
        {/* УНИВЕРСАЛЬНЫЙ РЕЕСТР DATAJOURNAL (ЯРУС 3) */}
        {/* Пока база грузится, таблица показывает каркас строк (refreshing без строк) */}
        {(
          <DataJournal
            data={sellerRows}
            columns={columns}
            keyField="seller_phone"
            storageKey="sotka_sellers_journal"
            searchPlaceholder="Поиск по имени, телефону или магазину..."
            emptyMessage={showOthers ? 'Продавцов, не прошедших модерацию, нет' : canSync ? 'Продавцы не найдены. Выполните синхронизацию с Sotka.' : 'Продавцы не найдены'}
            totalCount={visibleSellers.length}
            externalSearchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            tabs={sellerTabs}
            activeTab={curatorTab}
            onTabChange={handleTabChange}
            externalFilters={externalFilters}
            externalFiltersPanel={filterFields}
            onResetAllFilters={() => {
              setCuratorTab(canViewAllSellers ? 'all' : 'my');
              setShowOthers(false);
            }}
            enableSelection={canBulk}
            selectedIds={selectedSellerIds}
            onSelectionChange={setSelectedSellerIds}
            renderBulkActions={(ids, clearSelection) => (
              <div className="flex items-center gap-2">
                <select
                  disabled={isBatchLoading}
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value !== '') {
                      const val = e.target.value === 'null' ? null : e.target.value;
                      handleBatchManager(val, clearSelection);
                      e.target.value = '';
                    }
                  }}
                  className="h-8 px-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer max-w-[170px] truncate"
                >
                  <option value="" disabled className="text-zinc-900 bg-white">Назначить консультанта...</option>
                  <option value="null" className="text-zinc-900 bg-white">Без консультанта</option>
                  {managers.map((m) => (
                    <option key={m.user_id} value={m.user_id} className="text-zinc-900 bg-white">
                      {nameOf(m.user_id, m.full_name)}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={isBatchLoading}
                  onClick={() => handleBatchDelete(clearSelection)}
                  className="h-8 px-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-semibold border border-rose-500/30 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Удалить выбранных продавцов"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Удалить ({ids.length})</span>
                </button>
              </div>
            )}
            stats={sellersStats}
            onRefresh={handleRefresh}
            refreshing={isLoading || isRefreshing}
            customActions={sellerActions}
            customRowActions={renderCustomRowActions}
            onRowClick={(seller) => {
              setSellerModalTab('main');
              setModalState({
                isOpen: true,
                mode: 'view',
                selectedSeller: seller,
              });
            }}
          />
        )}

        {/* МОДАЛЬНОЕ ОКНО ДЕТАЛЬНОГО ПРОСМОТРА КАРТОЧКИ ПРОДАВЦА */}
        {modalState.isOpen && (
          <EntityModal
            isOpen={modalState.isOpen}
            onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
            title={modalState.selectedSeller?.seller_name || 'Карточка продавца'}
            data={modalState.selectedSeller}
            fields={modalFields}
            keyField="seller_phone"
            phoneField="seller_phone"
            initialMode="view"
            tabs={[
              { id: 'main', label: 'Основная информация', icon: Store },
              { id: 'transactions', label: 'Транзакции Sotka HQ', icon: Receipt },
            ]}
            activeTab={sellerModalTab}
            onTabChange={setSellerModalTab}
            renderTabContent={(tabId) =>
              tabId === 'transactions' && modalState.selectedSeller ? (
                <SellerTransactionsTab
                  sellerPhoneOrId={
                    modalState.selectedSeller.organization_id
                      ? String(modalState.selectedSeller.organization_id)
                      : modalState.selectedSeller.seller_phone
                  }
                />
              ) : null
            }
            linkedBanner={
              modalState.selectedSeller?.linked_lead
                ? {
                    title: `Привлечен через лид: ${modalState.selectedSeller.linked_lead.client_name}`,
                    description: `Статус воронки: ${modalState.selectedSeller.linked_lead.status}`,
                    navigateLabel: 'К лиду',
                    onNavigate: () => {
                      router.push(
                        `/leads?search=${encodeURIComponent(
                          modalState.selectedSeller?.linked_lead?.client_name || ''
                        )}`
                      );
                    },
                    unlinkLabel: canUnlinkLead ? 'Отвязать лид' : undefined,
                    onUnlink: canUnlinkLead ? () => setSellerToUnlink(modalState.selectedSeller) : undefined,
                  }
                : undefined
            }
            onDelete={
              canDeleteSeller && modalState.selectedSeller?.is_deleted_from_source
                ? (seller) => setSellerToDelete(seller as SellerItem)
                : undefined
            }
            deleteLabel="Удалить навсегда (удален в HQ)"
          />
        )}

        {/* Подключить продавца: участники (создающий обязателен) и сопровождение по месяцам (043) */}
        <ConnectionStaffModal
          open={connectModal.open}
          onClose={() => !takingPhone && setConnectModal({ open: false, seller: null })}
          mode="create"
          connections={[]}
          employees={managers.map((m) => ({ user_id: m.user_id, full_name: m.full_name, login: m.login, role: m.role, color: m.color ?? null }))}
          canEdit
          canConfirm={canConfirmConnections}
          currentUserId={currentUserId}
          lockedUserIds={currentUserId ? [currentUserId] : []}
          subtitle={
            connectModal.seller
              ? `${connectModal.seller.seller_name || connectModal.seller.store} · ${formatPhoneDisplay(connectModal.seller.seller_phone)}`
              : undefined
          }
          busy={Boolean(takingPhone)}
          onSubmit={handleConnectSubmit}
        />

        {/* Сотрудники существующего подключения (участники / сопровождение по месяцам) */}
        <ConnectionStaffModal
          open={staffEdit.open}
          onClose={() => !isStaffSaving && setStaffEdit({ open: false, connection: null, loadingPhone: null })}
          connections={staffEdit.connection ? [staffEdit.connection] : []}
          employees={managers.map((m) => ({ user_id: m.user_id, full_name: m.full_name, login: m.login, role: m.role, color: m.color ?? null }))}
          canEdit={canEditConnections}
          canConfirm={canConfirmConnections}
          currentUserId={currentUserId}
          busy={isStaffSaving}
          onSubmit={handleStaffEditSubmit}
        />

        {/* МОДАЛЬНОЕ ОКНО ПРИВЯЗКИ ПРОДАВЦА К ЛИДУ */}
        {linkLeadModal.isOpen && (
          <LinkSellerLeadModal
            isOpen={linkLeadModal.isOpen}
            onClose={() => setLinkLeadModal({ isOpen: false, seller: null })}
            seller={linkLeadModal.seller}
            onSuccess={() =>
              linkLeadModal.seller?.seller_phone
                ? refreshSellers([linkLeadModal.seller.seller_phone])
                : fetchSellersData(1, '', true)
            }
            employees={managers.map((m) => ({ user_id: m.user_id, full_name: m.full_name, login: m.login, role: m.role, color: m.color ?? null }))}
            currentUserId={currentUserId}
            canConfirm={canConfirmConnections}
          />
        )}

        {/* Диалог подтверждения отвязки лида от продавца */}
        <ConfirmDialog
          open={sellerToUnlink !== null}
          onClose={() => !isUnlinkingLead && setSellerToUnlink(null)}
          onConfirm={handleConfirmUnlinkLead}
          title="Отвязать лид от продавца?"
          subtitle={
            sellerToUnlink
              ? `${sellerToUnlink.seller_name || sellerToUnlink.store} (${formatPhoneDisplay(sellerToUnlink.seller_phone)})`
              : undefined
          }
          tone="warning"
          icon={RotateCcw}
          confirmLabel="Подтвердить отвязку"
          level={2}
          description={
            <>
              При отвязке связанный лид вернется в статус <b>«Назначен»</b>, а у данного продавца будет сброшен назначенный консультант.
            </>
          }
        />

        {/* Диалог подтверждения безвозвратного удаления продавца */}
        <ConfirmDialog
          open={sellerToDelete !== null}
          onClose={() => !isDeletingSeller && setSellerToDelete(null)}
          onConfirm={handleConfirmDeleteSeller}
          title="Удалить продавца навсегда?"
          subtitle={
            sellerToDelete
              ? `${sellerToDelete.seller_name || sellerToDelete.store} (${formatPhoneDisplay(sellerToDelete.seller_phone)})`
              : undefined
          }
          tone="danger"
          icon={Trash2}
          confirmLabel="Удалить навсегда"
          level={2}
          description={
            <div className="space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                <span>Внимание: действие необратимо</span>
              </div>
              <p className="text-[11px] leading-relaxed">
                Продавец будет удален из SotkaCRM вместе с подключениями и начислениями сотрудников за них. Привязанный лид вернется в «Назначен». Если по подключениям уже есть выплаты, удалить продавца нельзя.
              </p>
            </div>
          }
        />
      </div>
    </AppLayout>
  );
}
