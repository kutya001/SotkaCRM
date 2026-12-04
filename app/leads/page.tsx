'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppLayout } from '@/components/layout/AppLayout';
import {
  DataJournal,
  JournalMenuItem,
  type ColumnDef,
  type DataJournalTab,
  type JournalExternalFilter,
  type JournalListItemConfig,
  type RowTone,
  PIPELINE_STATUS_OPTIONS,
} from '@/components/ui/DataJournal';
import type { KanbanColumn, KanbanConfig } from '@/components/ui/KanbanBoard';
import dynamic from 'next/dynamic';
import { EntityModal, EntityQuickButton, type EntityFieldConfig } from '@/components/ui/EntityModal';
import { FormattedDate } from '@/components/ui/FormattedDate';
import { ConfirmDialog, useConfirm } from '@/components/ui/ConfirmDialog';
import { ModalCallout } from '@/components/ui/Modal';
import { FormField, Textarea } from '@/components/ui/Field';
import { LeadNextStep, LeadNextStepInline } from '@/components/leads/LeadNextStep';
import { nextStepIso, nextStepSummary, nextStepTime } from '@/lib/leads/next-step';
import { OperatorBadge } from '@/components/ui/OperatorBadge';
import { LeadStatusDialog, type LeadStatusDialogResult, type LeadStatusDialogState } from '@/components/leads/LeadStatusDialog';
import { CancelReasonPicker } from '@/components/leads/CancelReasonPicker';
import { PhoneDuplicateNotice, hasDuplicates, usePhoneDuplicates } from '@/components/leads/PhoneDuplicateNotice';
import { countPhoneKeys, leadPhoneKey } from '@/lib/leads/duplicates';
import { buildCancelReason } from '@/lib/leads/cancel-reasons';
import { STATUS_NOTE_MAX_LENGTH } from '@/lib/leads/status-comment';
import { dueTodayCount, isLeadDueToday as isDueToday, type LeadStatusCounts } from '@/lib/leads/stats';
import { UNNAMED_CLIENT, clientNameOrDefault, isUnnamedClient } from '@/lib/leads/client-name';
import { cn } from '@/lib/utils/cn';
import { formatDateTime } from '@/lib/utils/format';
import { KG_OPERATORS, KG_OPERATOR_IDS, detectMobileOperator, formatPhoneDisplay, type MobileOperatorId } from '@/lib/utils/phone';
import { useOperatorPrefixes } from '@/components/phone/OperatorPrefixesProvider';
import { OperatorPrefixesModal } from '@/components/phone/OperatorPrefixesModal';
import { LeadProfileDialog, type LeadProfileTarget } from '@/components/leads/LeadProfileDialog';
import { type LeadPlanOption, pickLeadProfile, planOptionLabel, planPriceLabel, planSelectOptions } from '@/lib/leads/profile';
import {
  LEAD_STATUSES,
  LINK_ONLY_STATUS,
  canLinkLeadToSeller,
  allowedLeadTransitions,
  canAssignLead,
  canChangeLeadStatus,
  canEditLeadFields,
  canEditLeadDetails,
  canEditLeadPhone,
  isCancelStatus,
  reassignBlockReason,
  canRescheduleLead,
  statusDateField,
  worksOwnLeads,
} from '@/lib/leads/status-rules';

/** Колонка канбана «Без ответственного» (раскладка по ответственным) */
const UNASSIGNED_COLUMN = '__unassigned__';
/** Размер страницы загрузки реестра (сервер отдает до 500) */
const LEADS_PAGE_SIZE = 500;
/** После правки до стольких лидов обновляются точечно, больше — перезагрузка реестра */
const POINT_REFRESH_LIMIT = 25;

const SalesScriptsSheet = dynamic(
  () => import('@/components/leads/SalesScriptsSheet').then((m) => m.SalesScriptsSheet),
  { ssr: false }
);

const WhatsAppScriptModal = dynamic(
  () => import('@/components/leads/WhatsAppScriptModal').then((m) => m.WhatsAppScriptModal),
  { ssr: false }
);

const LeadCommentsModal = dynamic(
  () => import('@/components/leads/LeadCommentsModal').then((m) => m.LeadCommentsModal),
  { ssr: false }
);

const LeadSellerMappingModal = dynamic(
  () => import('@/components/leads/LeadSellerMappingModal').then((m) => m.LeadSellerMappingModal),
  { ssr: false }
);
import { useToast } from '@/components/ui/Toast';
import type { WhatsAppTarget } from '@/components/leads/WhatsAppScriptModal';
import type { LeadCommentsTarget } from '@/components/leads/LeadCommentsModal';
import { Button } from '@/components/ui/Button';
import type { LeadCommentDto } from '@/lib/api/client';
import { api } from '@/lib/api/client';
import { loadAllPages } from '@/lib/api/load-pages';
import {
  getConsultantsList,
  getLeadsStats,
  type LeadItem,
} from './actions';
import {
  BookOpen,
  Ban,
  UserCheck,
  Instagram,
  RotateCcw,
  Link2,
  Store,
  Trash2,
  ShieldAlert,
  Inbox,
  CheckCircle2,
  BadgeCheck,
  XCircle,
  LayoutList,
  Workflow,
  Users,
  UserX,
  MessageSquareText,
  MessageSquarePlus,
  History,
  ClipboardList,
  PhoneOff,
  CalendarClock,
  PhoneCall,
  BellRing,
  MapPin,
  Hourglass,
  PauseCircle,
  RadioTower,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useUser } from '@/components/auth/AuthProvider';
import { useEmployeeNames } from '@/components/employees/EmployeeNamesProvider';
import type { LeadStatus, UserRole } from '@/types/database.types';
import { EmployeeBadge, EmployeeColorDot } from '@/components/ui/EmployeeBadge';

/** Дата статуса лида: встреча, звонок, возврат к клиенту или конец пробного периода */
function statusDateOf(lead: LeadItem): string | null | undefined {
  const field = statusDateField(lead.status);
  return field ? lead[field] : null;
}

/** Кнопка переноса даты без смены статуса */
function rescheduleLabel(status: string): string {
  if (status === 'Встреча') return 'Перенести встречу';
  if (status === 'Пробный период') return 'Продлить пробный период';
  if (status === 'Отложен') return 'Перенести возврат';
  return 'Перенести звонок';
}

function rescheduleIcon(status: string) {
  if (status === 'Встреча') return CalendarClock;
  if (status === 'Пробный период') return Hourglass;
  if (status === 'Отложен') return PauseCircle;
  return PhoneCall;
}

function LeadsContent() {
  const router = useRouter();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const searchParams = useSearchParams();
  const user = useUser();
  const { nameOf } = useEmployeeNames();

  const [leads, setLeads] = React.useState<LeadItem[]>([]);
  const [totalCount, setTotalCount] = React.useState(0);
  const [isLoading, setIsLoading] = React.useState(true);
  const [currentUserRole, setCurrentUserRole] = React.useState<UserRole>(user.role);
  // Права назначенной роли и актор для единых правил статусов
  const perms = user.permissions;
  const canCreateLeads = user.can('leads.create');
  const canAssignLeads = user.can('leads.assign');
  const canDeleteLeads = user.can('leads.delete');
  const canBulkLeads = user.can('leads.bulk');
  const canLinkSeller = user.can('leads.link_seller');
  const canUnlinkSeller = user.can('leads.unlink_seller');
  const canOpenScripts = user.can('leads.scripts');
  const canManageOperators = user.can('leads.operators');
  const canEditFullLead = user.can('leads.edit');
  // Имя клиента и анкета — полное редактирование или «Уточнять данные клиента»; номер — только «leads.edit_phone»
  const canEditDetails = canEditFullLead || user.can('leads.edit_details');
  const canEditPhone = user.can('leads.edit_phone');
  const canViewAllLeads = user.canViewAll('leads');
  // Консультант по правам, а не по названию роли: ведет свои лиды, назначать не может
  const worksOwn = worksOwnLeads({ permissions: user.permissions });
  const [userName, setUserName] = React.useState(user.userName);
  const [userLogin, setUserLogin] = React.useState(user.userLogin);

  // Статистика воронки
  // null — счетчики еще не загружены или не посчитались: вкладки без чисел, а не с нулями
  const [stats, setStats] = React.useState<LeadStatusCounts | null>(null);
  // Миграции 050/051 применены: новые статусы и даты доступны (до них — скрыты, данные не теряются)
  const [statusSchemaReady, setStatusSchemaReady] = React.useState(true);
  // Миграции 054/055 применены: статус «Пробный период» доступен
  const [trialSchemaReady, setTrialSchemaReady] = React.useState(true);
  // Миграции 058/059 применены: статус «Отложен» доступен
  const [postponedSchemaReady, setPostponedSchemaReady] = React.useState(true);
  const statusAvailable = React.useCallback(
    (status: string) =>
      (statusSchemaReady || !(['Нет ответа', 'Встреча', 'Перезвонить'] as string[]).includes(status)) &&
      (trialSchemaReady || status !== 'Пробный период') &&
      (postponedSchemaReady || status !== 'Отложен'),
    [statusSchemaReady, trialSchemaReady, postponedSchemaReady]
  );

  // Анкета лида (052): точка, владелец, адрес, желаемый тариф; до миграции поля скрыты
  const [profileSchemaReady, setProfileSchemaReady] = React.useState(true);
  const [planOptions, setPlanOptions] = React.useState<LeadPlanOption[]>([]);
  const planById = React.useMemo(() => new Map(planOptions.map((p) => [p.plan_id, p])), [planOptions]);

  // Список консультантов для назначения
  const [consultants, setConsultants] = React.useState<
    { user_id: string; full_name: string; role: string; login: string; color?: string }[]
  >([]);

  // Состояние шторки скриптов продаж
  const [isScriptsOpen, setIsScriptsOpen] = React.useState(false);
  // Окно «Коды операторов»
  const [isOperatorsOpen, setIsOperatorsOpen] = React.useState(false);
  const closeOperators = React.useCallback(() => setIsOperatorsOpen(false), []);
  // Окно WhatsApp с выбором скрипта (без права «Скрипты продаж» — прямая ссылка wa.me)
  const [waTarget, setWaTarget] = React.useState<WhatsAppTarget | null>(null);
  const openWhatsApp = React.useCallback((lead: LeadItem) => {
    setWaTarget({
      phone: lead.phone,
      countryCode: lead.country_code,
      clientName: lead.client_name,
      // Записан на встречу — день и время подставятся в поля шаблона (их можно поменять)
      appointmentAt: lead.status === 'Встреча' ? lead.meeting_at : null,
    });
  }, []);
  // История комментариев лида и быстрое добавление
  const [commentsTarget, setCommentsTarget] = React.useState<LeadCommentsTarget | null>(null);
  // Последний комментарий, добавленный при открытой карточке: читается при отрисовке поля, не меняя данные
  // карточки (иначе форма сбросилась бы вместе с несохраненными правками)
  const latestCommentRef = React.useRef<Record<string, string>>({});
  const openComments = React.useCallback(
    (lead: Pick<LeadItem, 'lead_id' | 'client_name'>, filter?: LeadCommentsTarget['filter']) => {
      setCommentsTarget({ lead_id: lead.lead_id, client_name: lead.client_name, filter });
    },
    []
  );
  // «Уточнить данные клиента» — быстрая кнопка карточки лида
  const [profileTarget, setProfileTarget] = React.useState<LeadProfileTarget | null>(null);

  // Единый поиск и фильтры верхней панели
  const [searchQuery, setSearchQuery] = React.useState('');
  // Начальные значения — из ссылки (?status=…&assigned=…), чтобы отбор из сводки на главной был виден сразу
  const [filterStatus, setFilterStatus] = React.useState<string>(() => searchParams.get('status') || 'all');
  const [filterConsultant, setFilterConsultant] = React.useState<string>(() => searchParams.get('assigned') || 'all');

  // Состояние модального окна EntityModal
  const [modalState, setModalState] = React.useState<{
    isOpen: boolean;
    mode: 'view' | 'edit' | 'create';
    selectedLead: LeadItem | null;
  }>({
    isOpen: false,
    mode: 'view',
    selectedLead: null,
  });

  // Диалог отмены лида (одного или нескольких) с обязательной причиной
  const [cancelDialog, setCancelDialog] = React.useState<{
    isOpen: boolean;
    leadIds: string[];
    clientName: string;
    reason: string;
    /** Причина из списка (051) */
    reasonCode: string;
    onDone?: () => void;
  }>({
    isOpen: false,
    leadIds: [],
    clientName: '',
    reason: '',
    reasonCode: '',
  });
  const closeCancelDialog = () => setCancelDialog({ isOpen: false, leadIds: [], clientName: '', reason: '', reasonCode: '' });
  const cancelReasonCheck = buildCancelReason(cancelDialog.reasonCode || null, cancelDialog.reason);

  // Окно смены статуса: комментарий в историю лида, для «Встреча» / «Перезвонить» — еще дата; перенос даты
  const [statusDialog, setStatusDialog] = React.useState<LeadStatusDialogState | null>(null);

  // Проверка дубликата номера в форме лида: предупреждение, сохранить можно
  const [phoneDraft, setPhoneDraft] = React.useState<{ phone: string; country_code: string }>({ phone: '', country_code: '' });
  const handleLeadFormChange = React.useCallback((data: Record<string, any>) => {
    const next = { phone: String(data.phone || ''), country_code: String(data.country_code || '') };
    setPhoneDraft((prev) => (prev.phone === next.phone && prev.country_code === next.country_code ? prev : next));
  }, []);
  const phoneDuplicates = usePhoneDuplicates(
    phoneDraft.phone,
    phoneDraft.country_code,
    modalState.mode === 'create' ? null : modalState.selectedLead?.lead_id,
    modalState.isOpen
  );

  // Состояние модального окна связывания «Лид -> Продавец»
  const [currentUserId, setCurrentUserId] = React.useState<string>('');
  const [mappingModal, setMappingModal] = React.useState<{
    isOpen: boolean;
    lead: LeadItem | null;
    /** Открыто выбором статуса «Подписан» */
    viaStatus?: boolean;
  }>({
    isOpen: false,
    lead: null,
  });

  // Диалог безвозвратного удаления лида (Admin Only)
  const [leadToDelete, setLeadToDelete] = React.useState<LeadItem | null>(null);
  const [isDeletingLead, setIsDeletingLead] = React.useState(false);

  const handleConfirmDeleteLead = async () => {
    if (!leadToDelete) return;
    if (!canDeleteLeads) {
      showToast('Удаление лидов не предусмотрено вашей ролью', 'error');
      return;
    }

    setIsDeletingLead(true);
    try {
      await api.leads.delete(leadToDelete.lead_id);
      showToast('Лид безвозвратно удален из базы', 'success');
      setLeads((prev) => prev.filter((l) => l.lead_id !== leadToDelete.lead_id));
      setLeadToDelete(null);
      if (modalState.selectedLead?.lead_id === leadToDelete.lead_id) {
        setModalState({ isOpen: false, mode: 'view', selectedLead: null });
      }
      getLeadsStats().then(setStats, () => setStats(null));
    } catch (err: any) {
      showToast(err.message || 'Ошибка удаления лида', 'error');
    } finally {
      setIsDeletingLead(false);
    }
  };

  // Диалог подтверждения отвязки продавца от лида
  const [leadToUnlink, setLeadToUnlink] = React.useState<LeadItem | null>(null);
  const [isUnlinkingSeller, setIsUnlinkingSeller] = React.useState(false);
  const [unlinkComment, setUnlinkComment] = React.useState('');

  const handleConfirmUnlinkSeller = async () => {
    if (!leadToUnlink) return;
    setIsUnlinkingSeller(true);
    try {
      await api.leads.unlinkSeller(leadToUnlink.lead_id, unlinkComment.trim());
      showToast('Продавец успешно отвязан. Лид переведен в статус «Назначен»', 'success');
      setLeadToUnlink(null);
      setModalState({ isOpen: false, mode: 'view', selectedLead: null });
      await refreshLeads([leadToUnlink.lead_id]);
    } catch (err: any) {
      showToast(err.message || 'Ошибка при отвязке продавца', 'error');
    } finally {
      setIsUnlinkingSeller(false);
    }
  };

  // Загрузка начальных данных и профиля (bypassCache — принудительное обновление из тулбара)
  // Номер загрузки: результат устаревшей (запущенной до новой) не перезаписывает свежие данные
  const loadSeqRef = React.useRef(0);
  const fetchInitialData = React.useCallback(async (opts?: { bypassCache?: boolean }) => {
    const bypassCache = Boolean(opts?.bypassCache);
    const seq = ++loadSeqRef.current;
    const isCurrent = () => seq === loadSeqRef.current;
    setIsLoading(true);
    try {
      const [leadsRes, statsRes, consultantsRes, plansRes] = await Promise.all([
        api.leads.getAll({ page: 1, limit: LEADS_PAGE_SIZE, bypassCache }),
        // Счетчики вкладок не ломают загрузку реестра: при ошибке вкладки без чисел
        getLeadsStats().catch(() => null),
        getConsultantsList(),
        // Справочник тарифов нужен только для поля «Желаемый тариф» — его ошибка не ломает реестр
        api.leads.getPlanOptions().catch(() => ({ items: [] as LeadPlanOption[] })),
      ]);
      if (!isCurrent()) return;

      setStatusSchemaReady(leadsRes.status_schema_ready !== false);
      setTrialSchemaReady(leadsRes.trial_schema_ready !== false);
      setPostponedSchemaReady(leadsRes.postponed_schema_ready !== false);
      setProfileSchemaReady(leadsRes.profile_schema_ready !== false);
      setPlanOptions(plansRes.items || []);
      setStats(statsRes);
      setConsultants(consultantsRes);

      // Весь реестр: вкладки и фильтры работают на клиенте. Первая страница — сразу на экран,
      // остальные — параллельно (lib/api/load-pages.ts)
      const { items, total } = await loadAllPages<LeadItem>({
        pageSize: LEADS_PAGE_SIZE,
        first: leadsRes,
        fetchPage: (page) => api.leads.getAll({ page, limit: LEADS_PAGE_SIZE, bypassCache }),
        keyOf: (lead) => lead.lead_id,
        onFirstPage: (firstItems, firstTotal) => {
          if (!isCurrent()) return;
          setLeads(firstItems);
          setTotalCount(firstTotal);
          setIsLoading(false);
        },
      });
      if (!isCurrent()) return;
      setLeads(items);
      setTotalCount(total);
    } catch (err) {
      console.error(err);
      if (isCurrent()) showToast('Ошибка при загрузке лидов', 'error');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [showToast]);

  /**
   * После правки обновляются только затронутые строки (и открытая карточка) плюс счетчики вкладок —
   * без повторной загрузки всего реестра. Большой пакет или сбой — полная перезагрузка.
   * Лид, который сотрудник больше не видит (403/404), из списка убирается.
   */
  const refreshLeads = React.useCallback(
    async (ids: string[]) => {
      const unique = Array.from(new Set(ids.filter(Boolean)));
      if (unique.length === 0) return;
      if (unique.length > POINT_REFRESH_LIMIT) {
        await fetchInitialData();
        return;
      }
      try {
        const fresh = await Promise.all(
          unique.map((id) =>
            api.leads.getById(id, { bypassCache: true }).then(
              (lead) => ({ id, lead: lead as LeadItem }),
              (err: any) => {
                if (err?.status === 403 || err?.status === 404) return { id, lead: null };
                throw err;
              }
            )
          )
        );
        const updated = new Map(fresh.filter((f) => f.lead).map((f) => [f.id, f.lead as LeadItem]));
        const removed = new Set(fresh.filter((f) => !f.lead).map((f) => f.id));
        setLeads((prev) => {
          const known = new Set(prev.map((l) => l.lead_id));
          const added = Array.from(updated.values()).filter((l) => !known.has(l.lead_id));
          const next = prev
            .filter((l) => !removed.has(l.lead_id))
            .map((l) => (updated.has(l.lead_id) ? { ...l, ...updated.get(l.lead_id)! } : l));
          return added.length > 0 ? [...added, ...next] : next;
        });
        setModalState((prev) => {
          const id = prev.selectedLead?.lead_id;
          if (!id) return prev;
          if (removed.has(id)) return { isOpen: false, mode: 'view', selectedLead: null };
          const lead = updated.get(id);
          return lead ? { ...prev, selectedLead: { ...prev.selectedLead!, ...lead } } : prev;
        });
        getLeadsStats().then(setStats, () => setStats(null));
      } catch {
        await fetchInitialData();
      }
    },
    [fetchInitialData]
  );

  const leadActor = React.useMemo(() => ({ userId: currentUserId, permissions: perms }), [currentUserId, perms]);

  React.useEffect(() => {
    if (user.profile) {
      setCurrentUserId(user.profile.user_id);
      setCurrentUserRole(user.role);
      setUserName(user.userName);
      setUserLogin(user.userLogin);
    }
  }, [user]);

  React.useEffect(() => {
    fetchInitialData();
  }, [fetchInitialData]);

  // Стандартная кнопка «Обновить список» тулбара DataJournal
  const handleRefresh = React.useCallback(() => fetchInitialData({ bypassCache: true }), [fetchInitialData]);

  // Автоматический расчет ответственного консультанта по умолчанию
  const defaultConsultantId = React.useMemo(() => {
    if (!canAssignLeads) {
      return currentUserId;
    }
    const currentInList = consultants.find((c) => c.user_id === currentUserId);
    if (currentInList) {
      return currentInList.user_id;
    }
    return consultants[0]?.user_id || '';
  }, [canAssignLeads, currentUserId, consultants]);

  // Фильтры и ссылка совпадают: ?status=…&assigned=<id|unassigned> (переход из сводки «Лиды по сотрудникам»
  // на главной) задает отбор, а смена вкладки или снятие фильтра переписывает ссылку — обновление страницы
  // не возвращает снятый фильтр. Своя запись в ссылку (syncedQueryRef) обратно в фильтры не применяется.
  const syncedQueryRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (searchParams.toString() === syncedQueryRef.current) return;
    setFilterStatus(searchParams.get('status') || 'all');
    setFilterConsultant(searchParams.get('assigned') || 'all');
  }, [searchParams]);
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted: Record<string, string | null> = {
      status: filterStatus === 'all' ? null : filterStatus,
      assigned: filterConsultant === 'all' ? null : filterConsultant,
    };
    let changed = false;
    for (const [key, value] of Object.entries(wanted)) {
      if (params.get(key) === value) continue;
      if (value) params.set(key, value);
      else params.delete(key);
      changed = true;
    }
    if (!changed) return;
    // ?action=create — разовая команда: после смены фильтра форма создания не открывается повторно
    params.delete('action');
    const query = params.toString();
    syncedQueryRef.current = query;
    window.history.replaceState(null, '', query ? `${window.location.pathname}?${query}` : window.location.pathname);
  }, [filterStatus, filterConsultant]);

  // Автоматическое открытие формы создания при переходе по ?action=create (ссылка «Создать лид» на главной)
  React.useEffect(() => {
    if (searchParams.get('action') === 'create') {
      if (!canCreateLeads) return;
      setModalState({
        isOpen: true,
        mode: 'create',
        selectedLead: {
          assigned_to: defaultConsultantId,
          status: 'Открыт',
        } as any,
      });
    }
  }, [searchParams, defaultConsultantId, canCreateLeads]);

  // Дубли номера среди видимых лидов: янтарная подсветка строки и метка «Дубль»
  const phoneCounts = React.useMemo(() => countPhoneKeys(leads), [leads]);
  const duplicateCount = React.useCallback(
    (row: Pick<LeadItem, 'phone' | 'country_code'>) => {
      const key = leadPhoneKey(row.phone, row.country_code);
      return key ? (phoneCounts.get(key) || 0) - 1 : 0;
    },
    [phoneCounts]
  );
  const getLeadRowTone = React.useCallback(
    (row: LeadItem): RowTone | null => {
      const others = duplicateCount(row);
      return others > 0 ? { tone: 'warning', label: others === 1 ? 'Дубль номера: еще 1 лид' : `Дубль номера: еще ${others} лида` } : null;
    },
    [duplicateCount]
  );

  // Конфигурация колонок DataJournal (мемоизирована для стабилизации виртуализатора)
  const columns: ColumnDef<LeadItem>[] = React.useMemo(
    () => [
      {
        key: 'lead_id',
        label: 'ID лида',
        width: 120,
        minWidth: 100,
        sortable: true,
        filterable: true,
        // Служебная колонка: в списке и карточках скрыта, включается в настройке колонок
        technical: true,
        renderCell: (row) => (
          <span className="font-mono text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
            {row.lead_id.substring(0, 8)}...
          </span>
        ),
      },
      {
        key: 'client_name',
        label: 'Клиент',
        width: 180,
        minWidth: 130,
        sortable: true,
        filterable: true,
        cardTitle: true,
        renderCell: (row) => (
          <span
            className={cn(
              'block font-semibold truncate',
              isUnnamedClient(row.client_name) ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-900 dark:text-zinc-100'
            )}
            title={row.client_name || UNNAMED_CLIENT}
          >
            {row.client_name || UNNAMED_CLIENT}
          </span>
        ),
      },
      // Каждый параметр — своей колонкой: точка и Instagram отдельно от имени (фильтр и сортировка по каждому)
      ...(profileSchemaReady
        ? ([
            {
              key: 'point_name',
              label: 'Торговая точка',
              width: 180,
              minWidth: 130,
              sortable: true,
              filterable: true,
              renderCell: (row) =>
                row.point_name ? (
                  <span className="flex items-center gap-1 min-w-0" title={row.point_name}>
                    <Store className="w-3 h-3 text-emerald-500 flex-shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{row.point_name}</span>
                  </span>
                ) : (
                  <span className="text-zinc-500 dark:text-zinc-400">—</span>
                ),
            },
          ] as ColumnDef<LeadItem>[])
        : []),
      {
        key: 'instagram',
        label: 'Instagram',
        width: 160,
        minWidth: 120,
        sortable: true,
        filterable: true,
        renderCell: (row) =>
          row.instagram ? (
            <span className="flex items-center gap-1 min-w-0" title={row.instagram}>
              <Instagram className="w-3 h-3 text-pink-500 flex-shrink-0" strokeWidth={1.75} />
              <span className="truncate">{row.instagram}</span>
            </span>
          ) : (
            <span className="text-zinc-500 dark:text-zinc-400">—</span>
          ),
      },
      {
        key: 'phone',
        label: 'Телефон',
        type: 'phone',
        width: 160,
        minWidth: 130,
        sortable: true,
        filterable: true,
        phoneAccessor: (row) => formatPhoneDisplay(row.phone, row.country_code),
        renderCell: (row) => {
          const others = duplicateCount(row);
          return (
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <span className="tabular-nums text-zinc-800 dark:text-zinc-200 truncate">{formatPhoneDisplay(row.phone, row.country_code)}</span>
              {others > 0 && (
                <span
                  className="flex-shrink-0 px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                  title={`Этот номер есть еще у ${others} ${others === 1 ? 'лида' : 'лидов'}`}
                >
                  Дубль
                </span>
              )}
            </span>
          );
        },
      },
      {
        key: 'operator',
        label: 'Оператор',
        width: 120,
        minWidth: 100,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        // Оператор по первым 3 цифрам номера; коды правит администратор («Коды операторов»)
        filterOptions: [
          ...KG_OPERATOR_IDS.map((id) => ({ value: id, label: KG_OPERATORS[id].name })),
          { value: '', label: 'Не определен' },
        ],
        textValue: (row) => (row.operator ? KG_OPERATORS[row.operator as MobileOperatorId]?.name || '' : ''),
        renderCell: (row) =>
          row.operator ? <OperatorBadge phone={row.phone} countryCode={row.country_code} /> : <span className="text-zinc-500 dark:text-zinc-400">—</span>,
      },
      {
        key: 'status',
        label: 'Статус воронки',
        type: 'status',
        width: 150,
        minWidth: 130,
        sortable: true,
        filterable: true,
        groupable: true,
        statusOptions: PIPELINE_STATUS_OPTIONS,
      },
      {
        key: 'next_step',
        label: 'Следующий шаг',
        width: 260,
        minWidth: 200,
        sortable: true,
        // По дате шага: просроченные и ближайшие — сверху; без шага — в конце
        sortValue: (row) => nextStepTime(row),
        textValue: (row) => nextStepSummary(row)?.text || '',
        renderCell: (row) => (
          <LeadNextStep
            status={row.status}
            meeting_at={row.meeting_at}
            next_contact_at={row.next_contact_at}
            postponed_until={row.postponed_until}
            trial_until={row.trial_until}
            singleLine
          />
        ),
      },
      {
        key: 'assigned_to',
        label: 'Ответственный',
        width: 190,
        minWidth: 160,
        sortable: true,
        filterable: true,
        groupable: true,
        filterType: 'select',
        filterOptions: [
          { value: '', label: '— Без ответственного —' },
          ...consultants.map((c) => ({ value: c.user_id, label: nameOf(c.user_id, c.full_name) })),
        ],
        renderCell: (row) => {
          if (canAssignLeads && !row.seller_phone) {
            const isUnassigned = !row.assigned_to;
            const currentConsultant = consultants.find((c) => c.user_id === row.assigned_to);
            return (
              <div className="flex items-center gap-1.5 min-w-0 max-w-full" onClick={(e) => e.stopPropagation()}>
                <EmployeeColorDot
                  color={currentConsultant?.color || (isUnassigned ? '#9CA3AF' : undefined)}
                  size="sm"
                />
                <select
                  title={currentConsultant?.full_name || 'Без ответственного'}
                  value={row.assigned_to || ''}
                  onChange={async (e) => {
                    const newConsultantId = e.target.value || null;
                    try {
                      await api.leads.updateAssigned(row.lead_id, newConsultantId);
                      showToast(newConsultantId ? 'Ответственный назначен' : 'Ответственный снят', 'success');
                      refreshLeads([row.lead_id]);
                    } catch (err: any) {
                      showToast(err.message || 'Ошибка при назначении консультанта', 'error');
                    }
                  }}
                  className={`h-7 px-2 min-w-0 max-w-[11rem] truncate text-xs font-semibold rounded-lg shadow-sm focus:outline-none cursor-pointer transition-all ${
                    isUnassigned
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 ring-1 ring-amber-500/20'
                      : 'bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 focus:ring-1 focus:ring-blue-500'
                  }`}
                >
                  <option value="">— Без ответственного —</option>
                  {consultants.map((c) => (
                    <option key={c.user_id} value={c.user_id}>
                      ● {nameOf(c.user_id, c.full_name)}
                    </option>
                  ))}
                </select>
              </div>
            );
          }
          if (!row.assigned_user) {
            return (
              <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800/60 px-2 py-0.5 rounded-md">
                — Без ответственного —
              </span>
            );
          }
          return (
            <EmployeeBadge
              name={row.assigned_user.full_name}
              color={row.assigned_user.color}
              size="sm"
            />
          );
        },
      },
      // Анкета лида (052): после миграции
      ...(profileSchemaReady
        ? ([
            {
              key: 'preferred_plan_id',
              label: 'Желаемый тариф',
              width: 170,
              minWidth: 140,
              sortable: false,
              filterable: true,
              filterType: 'select',
              filterOptions: [
                { value: '', label: '— Не выбран —' },
                ...planOptions.map((p) => ({ value: p.plan_id, label: p.plan_name })),
              ],
              renderCell: (row) => {
                const plan = row.preferred_plan_id ? planById.get(row.preferred_plan_id) : null;
                if (!row.preferred_plan_id) return <span className="text-zinc-500 dark:text-zinc-400">—</span>;
                // Одна строка: тариф и его цена
                return (
                  <span className="block truncate" title={plan ? `${plan.plan_name} · ${planPriceLabel(plan)}` : row.preferred_plan_id}>
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{plan?.plan_name || row.preferred_plan_id}</span>
                    {plan && <span className="text-zinc-500 dark:text-zinc-400 tabular-nums"> · {planPriceLabel(plan)}</span>}
                  </span>
                );
              },
            },
            {
              key: 'owner_name',
              label: 'Владелец',
              width: 160,
              minWidth: 120,
              sortable: true,
              filterable: true,
            },
            {
              key: 'address',
              label: 'Адрес',
              width: 220,
              minWidth: 150,
              sortable: true,
              filterable: true,
              renderCell: (row) =>
                row.address ? (
                  <span className="inline-flex items-center gap-1 min-w-0" title={row.address}>
                    <MapPin className="w-3 h-3 text-zinc-500 dark:text-zinc-400 flex-shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{row.address}</span>
                  </span>
                ) : (
                  <span className="text-zinc-500 dark:text-zinc-400">—</span>
                ),
            },
          ] as ColumnDef<LeadItem>[])
        : []),
      {
        key: 'created_at',
        label: 'Поступил',
        type: 'datetime',
        width: 170,
        minWidth: 150,
        sortable: true,
        filterable: true,
        renderCell: (row) => (
          <span className="text-zinc-500 dark:text-zinc-400 tabular-nums">
            <FormattedDate date={row.created_at} type="dateTime" />
          </span>
        ),
      },
      {
        key: 'comment',
        label: 'Последний комментарий',
        width: 220,
        minWidth: 160,
        sortable: false,
        filterable: true,
        renderCell: (row) => (
          <span className="text-zinc-500 dark:text-zinc-400 truncate max-w-xs block">
            {row.comment || '—'}
          </span>
        ),
      },
    ],
    [canAssignLeads, consultants, fetchInitialData, showToast, duplicateCount, profileSchemaReady, planOptions, planById, nameOf]
  );

  // Конфигурация полей EntityModal (мемоизирована для предотвращения сброса формы при ререндере)
  const entityFields: EntityFieldConfig<LeadItem>[] = React.useMemo(
    () => [
      // Сначала главное: номер, имя и ответственный (в форме и в карточке), затем остальное
      {
        name: 'phone',
        label: 'Номер телефона',
        type: 'phone',
        required: true,
        // В просмотре на всю ширину: номер и метка оператора в одну строку (остальные поля — по два в ряд)
        fullWidth: modalState.mode === 'view',
        // Номер при создании вводит автор лида, менять потом — только с правом «leads.edit_phone»
        immutable: modalState.mode !== 'create' && !canEditPhone,
        helperText: modalState.mode !== 'create' && !canEditPhone ? 'Номер меняет только администратор' : undefined,
      },
      {
        name: 'client_name',
        label: profileSchemaReady ? 'Имя клиента' : 'Имя клиента или название точки',
        immutable: !canEditDetails,
        placeholder: UNNAMED_CLIENT,
        // Имя часто неизвестно при первом звонке: пустое сохраняется как «Без имени»
        helperText: 'Необязательно: если оставить пустым, сохранится «Без имени»',
      },
      {
        name: 'assigned_to',
        label: 'Ответственный',
        type: 'select',
        disabled: !canAssignLeads,
        immutable: !canAssignLeads,
        isSystem: !canAssignLeads && !canViewAllLeads && !worksOwn,
        defaultValue: worksOwn ? currentUserId : '',
        helperText: canAssignLeads
          ? 'Назначение из «Открыт»/«Обработан» переводит лид в «Назначен»'
          : worksOwn
          ? 'Лид закреплен за вами'
          : 'Ответственного назначает сотрудник с правом назначения',
        options: [
          { value: '', label: '— Без ответственного —' },
          ...consultants.map((c) => ({
            value: c.user_id,
            label: `● ${nameOf(c.user_id, c.full_name)} (${c.role === 'admin' ? 'Администратор' : 'Консультант'})`,
          })),
        ],
        // В карточке — имя и цвет сотрудника вместо идентификатора
        renderCustomView: (_val, lead) =>
          lead.assigned_user ? (
            <EmployeeBadge name={lead.assigned_user.full_name} userId={lead.assigned_user.user_id} color={lead.assigned_user.color} size="sm" />
          ) : (
            <span className="text-zinc-500 dark:text-zinc-400">— Без ответственного —</span>
          ),
      },
      {
        name: 'status',
        label: 'Этап воронки',
        type: 'status',
        // Новый лид всегда «Открыт»; смена — только из панели быстрых действий по правилам ролей
        isSystem: true,
      },
      {
        name: 'meeting_at',
        label: 'Встреча',
        type: 'datetime',
        immutable: true,
        isSystem: true,
        // Дата задается при переводе в «Встреча» и переносится кнопкой «Перенести встречу»
        hidden: (lead) => lead.status !== 'Встреча',
        renderCustomView: (_val, lead) => <LeadNextStep status={lead.status} meeting_at={lead.meeting_at} />,
      },
      {
        name: 'next_contact_at',
        label: 'Перезвонить',
        type: 'datetime',
        immutable: true,
        isSystem: true,
        hidden: (lead) => lead.status !== 'Перезвонить',
        renderCustomView: (_val, lead) => <LeadNextStep status={lead.status} next_contact_at={lead.next_contact_at} />,
      },
      {
        name: 'postponed_until',
        label: 'Вернуться к клиенту',
        type: 'datetime',
        immutable: true,
        isSystem: true,
        // Дата задается при переводе в «Отложен», переносится кнопкой «Перенести возврат»
        hidden: (lead) => lead.status !== 'Отложен',
        renderCustomView: (_val, lead) => <LeadNextStep status={lead.status} postponed_until={lead.postponed_until} />,
      },
      {
        name: 'trial_until',
        label: 'Пробный период',
        type: 'datetime',
        immutable: true,
        isSystem: true,
        // Окончание задается при переводе в «Пробный период», продлевается кнопкой «Продлить пробный период»
        hidden: (lead) => lead.status !== 'Пробный период',
        renderCustomView: (_val, lead) => <LeadNextStep status={lead.status} trial_until={lead.trial_until} />,
      },
      // Анкета лида (052): до миграции поля скрыты
      {
        name: 'point_name',
        label: 'Название точки',
        immutable: !canEditDetails,
        hidden: () => !profileSchemaReady,
        placeholder: 'Например: Магазин «Береке»',
      },
      {
        name: 'owner_name',
        label: 'Имя владельца',
        immutable: !canEditDetails,
        hidden: () => !profileSchemaReady,
        placeholder: 'Если владелец — не тот, с кем общаетесь',
      },
      {
        name: 'address',
        label: 'Адрес',
        immutable: !canEditDetails,
        hidden: () => !profileSchemaReady,
        placeholder: 'Город, улица, дом, ориентир',
      },
      {
        name: 'preferred_plan_id',
        label: 'Желаемый тариф',
        type: 'select',
        immutable: !canEditDetails,
        disabled: !canEditDetails,
        hidden: () => !profileSchemaReady,
        helperText: 'Предварительно — какой тариф интересует клиента. Тарифы — из справочника «Тарифы»',
        options: [
          { value: '', label: '— Не выбран —' },
          ...planSelectOptions(planOptions, null).map((p) => ({ value: p.plan_id, label: planOptionLabel(p) })),
          // Выбранный ранее тариф, который больше не действует, остается в списке
          ...planOptions
            .filter((p) => !p.is_active)
            .map((p) => ({ value: p.plan_id, label: planOptionLabel(p) })),
        ],
        renderCustomView: (_val, lead) => {
          const plan = lead.preferred_plan_id ? planById.get(lead.preferred_plan_id) : null;
          return lead.preferred_plan_id ? (
            <span>{plan ? planOptionLabel(plan) : lead.preferred_plan_id}</span>
          ) : (
            <span className="text-zinc-500 dark:text-zinc-400">— Не выбран —</span>
          );
        },
      },
      {
        name: 'instagram',
        label: 'Instagram аккаунт',
        immutable: !canEditFullLead,
        placeholder: '@username или ссылка',
      },
      {
        name: 'comment',
        label: modalState.mode === 'create' ? 'Комментарий' : 'Последний комментарий',
        type: 'textarea',
        placeholder: 'Заметки по клиенту, детали разговора, пожелания...',
        // После создания комментарий не правится в форме: новые добавляются в историю («Комментарий»)
        immutable: modalState.mode !== 'create',
        renderCustomView:
          modalState.mode === 'create'
            ? undefined
            : (val, lead) => (
                <div className="w-full space-y-2 py-0.5">
                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    {latestCommentRef.current[lead.lead_id] ?? (val || '—')}
                  </p>
                  <button
                    type="button"
                    onClick={() => openComments(lead)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <MessageSquareText className="w-3.5 h-3.5" strokeWidth={1.75} />
                    История изменений и комментарии
                  </button>
                </div>
              ),
      },
      {
        name: 'cancel_reason',
        label: 'Причина отмены',
        type: 'textarea',
        immutable: true,
        isSystem: true,
        hidden: (lead) => !isCancelStatus(lead.status),
        renderCustomView: (val) => <span className="whitespace-pre-wrap text-rose-700 dark:text-rose-300">{val || '—'}</span>,
      },
      {
        name: 'cancelled_at',
        label: 'Дата отмены',
        type: 'datetime',
        immutable: true,
        isSystem: true,
        hidden: (lead) => !isCancelStatus(lead.status),
      },
      {
        name: 'created_at',
        label: 'Дата поступления',
        type: 'datetime',
        immutable: true,
        isSystem: true,
      },
      {
        name: 'lead_id',
        label: 'ID заявки (UUID)',
        immutable: true,
        isSystem: true,
      },
    ],
    [consultants, worksOwn, currentUserId, canAssignLeads, canEditFullLead, canEditDetails, canEditPhone, canViewAllLeads, modalState.mode, openComments, profileSchemaReady, planOptions, planById, nameOf]
  );

  // Права на редактирование полей текущего лида в EntityModal (единые правила по правам роли)
  // Комментарий в форме не правится (история — кнопка «Комментарий»), поэтому «Изменить» — только при
  // полном редактировании или праве назначения
  const canEditCurrentLead = React.useMemo(
    () =>
      Boolean(modalState.selectedLead) &&
      (canEditLeadFields(leadActor, modalState.selectedLead as LeadItem) || canAssignLeads),
    [leadActor, modalState.selectedLead, canAssignLeads]
  );

  /** «Подписан» в списке статусов, если лид можно привязать к организации (выбор открывает привязку) */
  const withSignedOption = React.useCallback(
    (lead: LeadItem, allowed: LeadStatus[]): LeadStatus[] =>
      canLinkLeadToSeller(leadActor, lead).ok && !allowed.includes(LINK_ONLY_STATUS)
        ? [...allowed, LINK_ONLY_STATUS]
        : allowed,
    [leadActor]
  );

  // Статусы, в которые текущий пользователь может перевести открытый в карточке лид
  const allowedStatusesForModal = React.useMemo(
    () =>
      modalState.selectedLead && modalState.mode !== 'create'
        ? withSignedOption(modalState.selectedLead, allowedLeadTransitions(leadActor, modalState.selectedLead).filter(statusAvailable))
        : [],
    [leadActor, modalState.selectedLead, modalState.mode, statusAvailable, withSignedOption]
  );

  // Варианты статуса для строки/карточки реестра: только разрешенные переходы (иначе — бейдж)
  const getLeadStatusOptions = React.useCallback(
    (row: LeadItem) => {
      const allowed = withSignedOption(row, allowedLeadTransitions(leadActor, row).filter(statusAvailable));
      if (allowed.length === 0) return null;
      return PIPELINE_STATUS_OPTIONS.filter((o) => o.value === row.status || allowed.includes(o.value as LeadStatus));
    },
    [leadActor, statusAvailable, withSignedOption]
  );

  // Обработчики строк DataJournal
  const handleRowClick = (lead: LeadItem) => {
    latestCommentRef.current = {};
    setModalState({
      isOpen: true,
      mode: 'view',
      selectedLead: lead,
    });
  };

  const handleCreateClick = () => {
    if (!canCreateLeads) {
      showToast('Создание лидов не предусмотрено вашей ролью', 'error');
      return;
    }
    setModalState({
      isOpen: true,
      mode: 'create',
      selectedLead: {
        assigned_to: null,
        status: 'Открыт',
      } as any,
    });
  };

  // Массовые действия для администратора
  const [selectedLeadIds, setSelectedLeadIds] = React.useState<string[]>([]);
  const [isBatchLoading, setIsBatchLoading] = React.useState(false);

  const handleBatchStatus = async (status: LeadStatus, clearSelection: () => void) => {
    if (selectedLeadIds.length === 0) return;

    // Массовая отмена — только с причиной
    if (isCancelStatus(status)) {
      setCancelDialog({
        isOpen: true,
        leadIds: [...selectedLeadIds],
        clientName: `Выбрано лидов: ${selectedLeadIds.length}`,
        reason: '',
        reasonCode: '',
        onDone: clearSelection,
      });
      return;
    }

    // Остальные статусы — окно с комментарием (для «Встреча» / «Перезвонить» — одна дата на все выбранные)
    setStatusDialog({
      status,
      leadIds: [...selectedLeadIds],
      clientName: `Выбрано лидов: ${selectedLeadIds.length}`,
      reschedule: false,
      onDone: clearSelection,
    });
  };

  const handleBatchAssign = async (assignedTo: string | null, clearSelection: () => void) => {
    if (selectedLeadIds.length === 0) return;
    setIsBatchLoading(true);
    try {
      await api.leads.batch({
        lead_ids: selectedLeadIds,
        action: 'change_assigned',
        assigned_to: assignedTo,
      });
      showToast(`Ответственный назначен для ${selectedLeadIds.length} лидов`, 'success');
      clearSelection();
      await refreshLeads(selectedLeadIds);
    } catch (err: any) {
      showToast(err.message || 'Ошибка массового назначения', 'error');
    } finally {
      setIsBatchLoading(false);
    }
  };

  const handleBatchDelete = async (clearSelection: () => void) => {
    if (selectedLeadIds.length === 0) return;
    const ok = await confirm({
      title: 'Удалить выбранные лиды навсегда?',
      subtitle: `Выбрано лидов: ${selectedLeadIds.length}`,
      description: 'Записи будут физически удалены из базы без возможности восстановления.',
      tone: 'danger',
      icon: Trash2,
      confirmLabel: 'Удалить навсегда',
    });
    if (!ok) return;
    setIsBatchLoading(true);
    try {
      const res = await api.leads.batch({
        lead_ids: selectedLeadIds,
        action: 'delete',
      });
      showToast(`Удалено лидов: ${(res as any)?.affected_count ?? selectedLeadIds.length}`, 'success');
      clearSelection();
      await refreshLeads(selectedLeadIds);
    } catch (err: any) {
      showToast(err.message || 'Ошибка массового удаления', 'error');
    } finally {
      setIsBatchLoading(false);
    }
  };

  /**
   * Смена статуса из реестра, карточки и канбана по единым правилам ролей.
   * Статус меняется после подтверждения окна (комментарий, дата или причина отмены),
   * поэтому функция возвращает false: вызывающий код не меняет статус и не показывает уведомление сам.
   */
  const changeLeadStatus = React.useCallback(
    async (lead: LeadItem, newStatus: string): Promise<boolean> => {
      // «Подписан» — привязка к зарегистрированной организации (продавцу платформы)
      if (newStatus === LINK_ONLY_STATUS) {
        const link = canLinkLeadToSeller(leadActor, lead);
        if (!link.ok) {
          showToast(link.reason, 'error');
          return false;
        }
        setMappingModal({ isOpen: true, lead, viaStatus: true });
        return false;
      }
      const check = canChangeLeadStatus(leadActor, lead, newStatus);
      if (!check.ok) {
        showToast(check.reason, 'error');
        return false;
      }

      if (isCancelStatus(newStatus)) {
        setCancelDialog({ isOpen: true, leadIds: [lead.lead_id], clientName: lead.client_name, reason: '', reasonCode: '' });
        return false;
      }
      // Остальные статусы — окно с комментарием, для встречи и звонка — еще и дата
      setStatusDialog({
        status: newStatus,
        leadIds: [lead.lead_id],
        clientName: lead.client_name,
        reschedule: false,
        // Встреча и звонок: можно уточнить точку, владельца, адрес и тариф (без права полного редактирования)
        profile: statusDateField(newStatus) && profileSchemaReady ? pickLeadProfile(lead) : null,
      });
      return false;
    },
    [leadActor, showToast, profileSchemaReady]
  );

  const handleStatusChangeInJournal = React.useCallback(
    (lead: LeadItem, newStatus: string) => changeLeadStatus(lead, newStatus),
    [changeLeadStatus]
  );

  // Обработчики формы EntityModal (статус через форму не меняется — только панель быстрых действий)
  /** Анкета лида для сохранения: пустые поля — null (сервер очистит) */
  const leadProfilePayload = (lead: Partial<LeadItem>) => ({
    point_name: lead.point_name?.trim() || null,
    owner_name: lead.owner_name?.trim() || null,
    address: lead.address?.trim() || null,
    preferred_plan_id: lead.preferred_plan_id || null,
  });

  const handleSaveLead = async (updated: LeadItem) => {
    try {
      // Только поля, которые роль может менять: иначе сервер отклоняет все сохранение (403)
      await api.leads.update(updated.lead_id, {
        // Instagram — полное редактирование; имя и анкета — «Уточнять данные клиента»; номер — «leads.edit_phone»
        ...(canEditLeadFields(leadActor, updated) ? { instagram: updated.instagram } : {}),
        ...(canEditLeadDetails(leadActor, updated)
          ? { client_name: updated.client_name, ...(profileSchemaReady ? leadProfilePayload(updated) : {}) }
          : {}),
        ...(canEditLeadPhone(leadActor, updated) ? { phone: updated.phone, country_code: updated.country_code } : {}),
        ...(canAssignLeads ? { assigned_to: updated.assigned_to || null } : {}),
      });
      await refreshLeads([updated.lead_id]);
    } catch (err: any) {
      throw new Error(err.message || 'Ошибка при сохранении лида');
    }
  };

  const handleCreateLead = async (newLeadData: Partial<LeadItem>) => {
    // Номер обязателен, имя — нет: пустое сохраняется как «Без имени»
    if (!newLeadData.phone) {
      throw new Error('Укажите номер телефона');
    }

    // Без права назначения лид либо закрепляется за собой (ведет свои лиды), либо остается свободным
    const assignedConsultant = canAssignLeads ? newLeadData.assigned_to || null : worksOwn ? currentUserId : null;

    try {
      const created = await api.leads.create({
        client_name: clientNameOrDefault(newLeadData.client_name),
        phone: newLeadData.phone,
        country_code: newLeadData.country_code || '996',
        instagram: newLeadData.instagram || undefined,
        comment: newLeadData.comment || undefined,
        assigned_to: assignedConsultant,
        ...(profileSchemaReady ? leadProfilePayload(newLeadData) : {}),
      });
      // Новый лид встает в начало списка; без идентификатора в ответе — перезагрузка реестра
      if (created?.lead_id) await refreshLeads([created.lead_id]);
      else await fetchInitialData();
    } catch (err: any) {
      throw new Error(err.message || 'Ошибка создания лида');
    }
  };

  const handleStatusChangeInModal = async (newStatus: string) => {
    if (!modalState.selectedLead) return false;
    try {
      return await changeLeadStatus(modalState.selectedLead, newStatus);
    } catch (err: any) {
      throw new Error(err.message || 'Ошибка при смене статуса');
    }
  };

  const handleConfirmCancelLead = async () => {
    if (cancelDialog.leadIds.length === 0 || !cancelReasonCheck.ok) {
      showToast(cancelReasonCheck.ok ? 'Не выбраны лиды' : cancelReasonCheck.message, 'error');
      return;
    }
    // Причина из списка и комментарий — сервер соберет текст причины сам
    const reasonFields = { cancel_reason: cancelDialog.reason.trim(), cancel_reason_code: cancelDialog.reasonCode };

    try {
      if (cancelDialog.leadIds.length === 1) {
        await api.leads.updateStatus(cancelDialog.leadIds[0], 'Отмена', reasonFields);
        showToast('Лид переведен в статус «Отмена»', 'info');
      } else {
        await api.leads.batch({
          lead_ids: cancelDialog.leadIds,
          action: 'change_status',
          status: 'Отмена',
          ...reasonFields,
        });
        showToast(`Отменено лидов: ${cancelDialog.leadIds.length}`, 'info');
      }
      cancelDialog.onDone?.();
      closeCancelDialog();
      setModalState((prev) =>
        prev.selectedLead && cancelDialog.leadIds.includes(prev.selectedLead.lead_id)
          ? { ...prev, isOpen: false }
          : prev
      );
      await refreshLeads(cancelDialog.leadIds);
    } catch (err: any) {
      showToast(err.message || 'Ошибка при отмене сделки', 'error');
    }
  };

  /** Подтверждение окна смены статуса: новый статус (или перенос даты), дата и комментарий */
  const handleConfirmStatus = async ({ date, comment, profile }: LeadStatusDialogResult) => {
    const dialog = statusDialog;
    if (!dialog) return;
    const status = dialog.status as LeadStatus;
    const field = statusDateField(status);
    // Уточненная анкета клиента — только изменившиеся поля и только для одного лида
    const profileChanged = dialog.leadIds.length === 1 && Object.keys(profile).length > 0;
    const extra = {
      ...(field && date ? { [field]: date } : {}),
      ...(comment ? { comment } : {}),
      ...(profileChanged ? profile : {}),
    };
    try {
      let commentSaved: boolean | null = null;
      const single = dialog.leadIds.length === 1;
      if (single) {
        const leadId = dialog.leadIds[0];
        const res = await api.leads.updateStatus(leadId, status, extra);
        const { id: _id, comment_saved, ...row } = (res || {}) as Record<string, any>;
        commentSaved = comment_saved ?? null;
        if (commentSaved && typeof row.comment === 'string') latestCommentRef.current[leadId] = row.comment;
        // Строка и открытая карточка получают новый статус, дату и последний комментарий
        const patch = (item: LeadItem): LeadItem => ({ ...item, status, cancel_reason: null, cancelled_at: null, ...row });
        setLeads((prev) => prev.map((item) => (item.lead_id === leadId ? patch(item) : item)));
        setModalState((prev) =>
          prev.selectedLead?.lead_id === leadId ? { ...prev, selectedLead: patch(prev.selectedLead) } : prev
        );
      } else {
        const res = await api.leads.batch({ lead_ids: dialog.leadIds, action: 'change_status', status, ...extra });
        commentSaved = res?.comment_saved ?? null;
      }

      const action = dialog.reschedule
        ? status === 'Встреча'
          ? 'Встреча перенесена'
          : status === 'Пробный период'
          ? 'Пробный период продлен'
          : status === 'Отложен'
          ? 'Возврат к клиенту перенесен'
          : 'Звонок перенесен'
        : status === 'Встреча'
        ? 'Встреча назначена'
        : status === 'Перезвонить'
        ? 'Звонок запланирован'
        : status === 'Пробный период'
        ? 'Пробный период отмечен'
        : status === 'Отложен'
        ? single
          ? 'Лид отложен'
          : `Отложено лидов: ${dialog.leadIds.length}`
        : single
        ? `Статус изменен на «${status}»`
        : `Статус «${status}» — лидов: ${dialog.leadIds.length}`;
      const done = profileChanged ? `${action}, данные клиента уточнены` : action;
      if (commentSaved === false) {
        showToast(`${done}, но комментарий не сохранился — добавьте его в «Комментарии»`, 'error');
      } else {
        showToast(commentSaved ? `${done}, комментарий сохранен` : done, 'success');
      }
      dialog.onDone?.();
      setStatusDialog(null);
      if (single) getLeadsStats().then(setStats, () => setStats(null));
      else await refreshLeads(dialog.leadIds);
    } catch (err: any) {
      showToast(err.message || 'Не удалось сменить статус', 'error');
    }
  };

  /** Перенос даты встречи или звонка без смены статуса */
  const openReschedule = React.useCallback(
    (lead: LeadItem) => {
      const status = lead.status;
      const check = canRescheduleLead(leadActor, lead);
      if (!check.ok) {
        showToast(check.reason, 'error');
        return;
      }
      setStatusDialog({
        status,
        leadIds: [lead.lead_id],
        clientName: lead.client_name,
        reschedule: true,
        initial: statusDateOf(lead),
        profile: profileSchemaReady ? pickLeadProfile(lead) : null,
      });
    },
    [leadActor, showToast, profileSchemaReady]
  );

  const handleLinkSeller = (lead: LeadItem) => {
    if (lead.seller_phone) {
      showToast(`Лид уже привязан к продавцу ${formatPhoneDisplay(lead.seller_phone)}`, 'info');
      return;
    }
    if (!canLinkSeller) {
      showToast('Привязка продавцов не предусмотрена вашей ролью', 'error');
      return;
    }
    setMappingModal({
      isOpen: true,
      lead,
    });
  };

  // Ответственный из ссылки может не входить в список консультантов (администратор, отключенный сотрудник)
  const consultantFilterOptions = React.useMemo(() => {
    const options = consultants.map((c) => ({ user_id: c.user_id, name: nameOf(c.user_id, c.full_name) }));
    if (filterConsultant !== 'all' && filterConsultant !== 'unassigned' && !options.some((o) => o.user_id === filterConsultant)) {
      options.unshift({ user_id: filterConsultant, name: nameOf(filterConsultant) });
    }
    return options;
  }, [consultants, filterConsultant, nameOf]);

  // Поля фильтров страницы: верх окна «Фильтры и сортировка» реестра (единственное место фильтров)
  const filterFields = (
    <div className="space-y-3.5">
      <div>
        <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5">
          Статус воронки
        </label>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          <option value="all">Все статусы воронки</option>
          {statusSchemaReady && <option value="today">На сегодня: все сроки</option>}
          {LEAD_STATUSES.filter(statusAvailable).map((status) => (
            <option key={status} value={status}>
              ● {status}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5">
          Ответственный
        </label>
        <select
          value={filterConsultant}
          onChange={(e) => setFilterConsultant(e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          <option value="all">Все</option>
          <option value="unassigned">— Без ответственного —</option>
          {consultantFilterOptions.map((c) => (
            <option key={c.user_id} value={c.user_id}>
              ● {c.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );

  // Статус и ответственный — чипами в строке «Активные фильтры» реестра (снять — крестиком)
  const externalFilters: JournalExternalFilter[] = React.useMemo(() => {
    const chips: JournalExternalFilter[] = [];
    if (filterStatus !== 'all') {
      const option = PIPELINE_STATUS_OPTIONS.find((o) => o.value === filterStatus);
      chips.push({
        key: 'status',
        label: 'Статус',
        value: filterStatus === 'today' ? 'На сегодня' : filterStatus,
        dotClassName: option?.dotColor,
        onRemove: () => setFilterStatus('all'),
      });
    }
    if (filterConsultant !== 'all') {
      const consultant = consultants.find((c) => c.user_id === filterConsultant);
      chips.push({
        key: 'assigned',
        label: 'Ответственный',
        value: filterConsultant === 'unassigned' ? 'Без ответственного' : nameOf(filterConsultant, consultant?.full_name),
        dotColor: filterConsultant === 'unassigned' ? '#9CA3AF' : consultant?.color || undefined,
        onRemove: () => setFilterConsultant('all'),
      });
    }
    return chips;
  }, [filterStatus, filterConsultant, consultants, nameOf]);

  // Канбан: колонки по статусам воронки или по ответственным; перенос — по тем же правилам, что и в реестре
  const leadsKanban: KanbanConfig<LeadItem> = React.useMemo(() => {
    const statusColumns: KanbanColumn[] = LEAD_STATUSES.filter(statusAvailable).map((status) => {
      const opt = PIPELINE_STATUS_OPTIONS.find((o) => o.value === status);
      return { id: status, label: status, icon: opt?.icon, colorClass: opt?.colorClass, dotColor: opt?.dotColor };
    });

    // Ответственные: «Без ответственного», консультанты и сотрудники, которые уже ведут лиды, но не в списке
    const assigneeColumns: KanbanColumn[] = [
      { id: UNASSIGNED_COLUMN, label: 'Без ответственного', icon: UserX, colorClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30' },
      ...consultants.map((c) => ({
        id: c.user_id,
        label: nameOf(c.user_id, c.full_name),
        marker: <EmployeeColorDot color={c.color} size="sm" />,
      })),
    ];
    const known = new Set(assigneeColumns.map((c) => c.id));
    for (const lead of leads) {
      if (lead.assigned_to && !known.has(lead.assigned_to)) {
        known.add(lead.assigned_to);
        assigneeColumns.push({
          id: lead.assigned_to,
          label: nameOf(lead.assigned_to, lead.assigned_user?.full_name),
          marker: <EmployeeColorDot color={lead.assigned_user?.color} size="sm" />,
        });
      }
    }

    const canMove = (row: LeadItem, groupingId: string, columnId: string): true | string => {
      if (groupingId === 'status') {
        if (row.seller_phone) return 'Лид привязан к продавцу: статус меняется только отвязкой';
        if (columnId === LINK_ONLY_STATUS) {
          if (!canLinkSeller) return 'Статус «Подписан» ставится привязкой к продавцу — у вашей роли нет такого права';
          if (row.status === 'Отмена') return 'Отмененный лид нельзя привязать к продавцу';
          return true;
        }
        const check = canChangeLeadStatus(leadActor, row, columnId);
        return check.ok ? true : check.reason;
      }
      if (!canAssignLead(leadActor)) return 'Назначение ответственного не предусмотрено вашей ролью';
      return reassignBlockReason(row) ?? true;
    };

    const onMove = async (row: LeadItem, groupingId: string, columnId: string) => {
      if (groupingId === 'status') {
        // «Подписан» — через окно привязки к продавцу; «Отмена» — через окно причины
        if (columnId === LINK_ONLY_STATUS) {
          setMappingModal({ isOpen: true, lead: row, viaStatus: true });
          return;
        }
        const changed = await changeLeadStatus(row, columnId);
        if (changed) showToast(`Статус изменен на «${columnId}»`, 'success');
        return;
      }
      const assignedTo = columnId === UNASSIGNED_COLUMN ? null : columnId;
      const res = await api.leads.updateAssigned(row.lead_id, assignedTo);
      setLeads((prev) =>
        prev.map((item) =>
          item.lead_id === row.lead_id
            ? {
                ...item,
                assigned_to: assignedTo,
                status: (res?.status as LeadStatus) || item.status,
                assigned_user: res?.assigned_user ?? null,
              }
            : item
        )
      );
      const name = assigneeColumns.find((c) => c.id === columnId)?.label;
      showToast(assignedTo ? `Ответственный: ${name}` : 'Ответственный снят', 'success');
      getLeadsStats().then(setStats, () => setStats(null));
    };

    return {
      groupings: [
        { id: 'status', label: 'По статусам', icon: Workflow, columns: statusColumns, getColumnId: (row) => row.status },
        {
          id: 'assigned',
          label: 'По ответственным',
          icon: Users,
          columns: assigneeColumns,
          getColumnId: (row) => row.assigned_to || UNASSIGNED_COLUMN,
        },
      ],
      canMove,
      onMove,
      renderCard: (row, groupingId) => {
        const name = row.client_name?.trim();
        const phone = formatPhoneDisplay(row.phone, row.country_code);
        const statusOpt = PIPELINE_STATUS_OPTIONS.find((o) => o.value === row.status);
        const StatusIcon = statusOpt?.icon;
        return (
          <div className="min-w-0 space-y-2 pr-4">
            <div className="min-w-0">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">{name || phone}</div>
              {row.point_name && (
                <div className="mt-0.5 flex items-center gap-1 min-w-0 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <Store className="w-3 h-3 text-emerald-500 flex-shrink-0" strokeWidth={1.75} />
                  <span className="truncate">{row.point_name}</span>
                </div>
              )}
              {name && (
                <div className="mt-0.5 flex items-center gap-1.5 min-w-0 tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span className="truncate">{phone}</span>
                  <OperatorBadge phone={row.phone} countryCode={row.country_code} />
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="min-w-0 overflow-hidden">
                {groupingId === 'status' ? (
                  row.assigned_user ? (
                    <EmployeeBadge name={row.assigned_user.full_name} userId={row.assigned_user.user_id} color={row.assigned_user.color} size="xs" />
                  ) : (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">Без ответственного</span>
                  )
                ) : (
                  statusOpt && (
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusOpt.colorClass}`}>
                      {StatusIcon && <StatusIcon className="w-3 h-3" strokeWidth={2} />}
                      {statusOpt.label}
                    </span>
                  )
                )}
              </div>
              <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 flex-shrink-0">
                <FormattedDate date={row.created_at} type="date" />
              </span>
            </div>
            {statusDateField(row.status) && (
              <LeadNextStep
            status={row.status}
            meeting_at={row.meeting_at}
            next_contact_at={row.next_contact_at}
            postponed_until={row.postponed_until}
            trial_until={row.trial_until}
          />
            )}
            {duplicateCount(row) > 0 && (
              <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Дубль номера
              </span>
            )}
            {row.seller_phone && (
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <Store className="w-3 h-3" strokeWidth={2} />
                Продавец {formatPhoneDisplay(row.seller_phone)}
              </div>
            )}
          </div>
        );
      },
    };
  }, [consultants, leads, leadActor, canLinkSeller, changeLeadStatus, showToast, duplicateCount, statusAvailable, nameOf]);

  // Фильтрация лидов по статусу и консультанту
  // Оператор по номеру — для колонки и фильтра «Оператор»; пересчет после загрузки или правки кодов
  const { version: operatorsVersion } = useOperatorPrefixes();
  const leadRows = React.useMemo(
    () => leads.map((lead) => ({ ...lead, operator: detectMobileOperator(lead.phone, lead.country_code)?.id ?? '' })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- operatorsVersion: коды операторов сменились
    [leads, operatorsVersion]
  );

  const filteredLeads = React.useMemo(() => {
    const rows = leadRows.filter((lead) => {
      if (filterStatus === 'today') {
        if (!isDueToday(lead)) return false;
      } else if (filterStatus !== 'all' && lead.status !== filterStatus) return false;
      if (filterConsultant !== 'all') {
        if (filterConsultant === 'unassigned' && lead.assigned_to) return false;
        if (filterConsultant !== 'unassigned' && lead.assigned_to !== filterConsultant) return false;
      }
      return true;
    });
    // «На сегодня» — по сроку: сначала самые давние просроченные; своя сортировка в таблице важнее
    if (filterStatus === 'today') rows.sort((a, b) => (nextStepTime(a) ?? Infinity) - (nextStepTime(b) ?? Infinity));
    return rows;
  }, [leadRows, filterStatus, filterConsultant]);

  // Контекстные действия тулбара реестра Лидов (ЯРУС 3)
  const leadActions = (
    <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
      {/* Кнопка открытия базы скриптов */}
      {canOpenScripts && (
      <button
        type="button"
        onClick={() => setIsScriptsOpen(true)}
        data-tour="leads-scripts"
        className="h-9 md:h-11 w-9 md:w-auto p-0 md:px-3.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center md:gap-2 transition-all active:scale-95 shadow-sm border border-zinc-200/50 dark:border-zinc-700/50 island-interactive flex-shrink-0"
        title="Скрипты продаж"
        aria-label="Скрипты продаж"
      >
        <BookOpen className="w-4 h-4 text-purple-500 flex-shrink-0" strokeWidth={1.75} />
        <span className="hidden md:inline">Скрипты продаж</span>
      </button>
      )}
      {/* Коды мобильных операторов — по ним метка и фильтр «Оператор» (право leads.operators) */}
      {canManageOperators && (
        <button
          type="button"
          onClick={() => setIsOperatorsOpen(true)}
          data-tour="leads-operators"
          className="h-9 md:h-11 w-9 md:w-11 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center transition-all active:scale-95 shadow-sm border border-zinc-200/50 dark:border-zinc-700/50 island-interactive flex-shrink-0"
          title="Коды операторов"
          aria-label="Коды операторов"
        >
          <RadioTower className="w-4 h-4 text-sky-500" strokeWidth={1.75} />
        </button>
      )}
    </div>
  );

  // Действия строки: только в контекстном меню DataJournal (ПКМ / «⋯» / карточка)
  const renderCustomRowActions = React.useCallback(
    (row: LeadItem) => {
      const canLinkRow = canLinkSeller && !row.seller_phone && row.status !== 'Отмена';
      const isLinked = Boolean(row.seller_phone);

      return (
        <>
          <JournalMenuItem
            icon={MessageSquareText}
            label="История и комментарии"
            tone="info"
            title="Кто и когда менял лид, комментарии и новый комментарий"
            onClick={() => openComments(row)}
          />
          {statusDateField(row.status) && canRescheduleLead(leadActor, row).ok && (
            <JournalMenuItem
              icon={rescheduleIcon(row.status)}
              label={rescheduleLabel(row.status)}
              tone="warning"
              onClick={() => openReschedule(row)}
            />
          )}
          {canLinkRow && (
            <JournalMenuItem
              icon={Link2}
              label="Привязать к продавцу"
              tone="purple"
              title="Быстро связать с продавцом платформы"
              onClick={() => handleLinkSeller(row)}
            />
          )}
          {isLinked && (
            <JournalMenuItem
              icon={Store}
              label={`К продавцу ${formatPhoneDisplay(row.seller_phone)}`}
              tone="success"
              title={`Привязан к продавцу ${formatPhoneDisplay(row.seller_phone)}`}
              onClick={() => router.push(`/sellers?search=${encodeURIComponent(row.seller_phone || '')}`)}
            />
          )}
          {canDeleteLeads && (
            <JournalMenuItem
              icon={Trash2}
              label="Удалить навсегда"
              tone="danger"
              title="Удалить лид навсегда"
              onClick={() => setLeadToDelete(row)}
            />
          )}
        </>
      );
    },
    [canLinkSeller, canDeleteLeads, handleLinkSeller, router, openComments, leadActor, openReschedule]
  );

  // Строка списка на телефоне: номер крупно (и оператор), ниже мелко — когда поступил и имя клиента
  const leadListItem: JournalListItemConfig<LeadItem> = React.useMemo(
    () => ({
      // Номер не обрезается: метка оператора — во второй строке
      primary: (row) => <span className="tabular-nums whitespace-nowrap">{formatPhoneDisplay(row.phone, row.country_code)}</span>,
      secondary: (row) => {
        // Есть срок шага (встреча, звонок, возврат, пробный) — он вместо даты поступления, с цветом срока
        const step = nextStepIso(row) ? <LeadNextStepInline {...row} /> : null;
        const created = row.created_at ? formatDateTime(row.created_at) : '';
        // «28.11 14:50» — день, месяц и время без года и секунд
        const when = !step && created && created !== '—' ? `${created.slice(0, 5)} ${created.slice(13, 18)}` : '';
        return (
          <>
            <OperatorBadge phone={row.phone} countryCode={row.country_code} className="mr-1 py-0 px-1 text-[9px] leading-[14px] align-[1px]" />
            {step}
            {when && <span className="tabular-nums">{when}</span>}
            {(step || when) && ' · '}
            <span className={isUnnamedClient(row.client_name) ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-700 dark:text-zinc-300'}>
              {row.client_name || UNNAMED_CLIENT}
            </span>
          </>
        );
      },
    }),
    []
  );

  // Новый комментарий — последний комментарий лида в реестре и открытой карточке
  const handleCommentAdded = React.useCallback((leadId: string, comment: LeadCommentDto) => {
    latestCommentRef.current[leadId] = comment.body;
    setLeads((prev) => prev.map((l) => (l.lead_id === leadId ? { ...l, comment: comment.body } : l)));
  }, []);

  const isAnyModalOpen =
    modalState.isOpen ||
    mappingModal.isOpen ||
    isScriptsOpen ||
    isOperatorsOpen ||
    waTarget !== null ||
    commentsTarget !== null ||
    profileTarget !== null ||
    cancelDialog.isOpen ||
    statusDialog !== null ||
    leadToDelete !== null;
  // Имя для подстановки {менеджер} в скрипты (заглушка профиля — не имя)
  const scriptManagerName = userName && userName !== 'Сотрудник CRM' ? userName : null;

  // Вкладки воронки продаж для DataJournal
  const leadTabs: DataJournalTab[] = React.useMemo(() => {
    // До миграций 050/051 вкладок новых статусов и «На сегодня» нет
    const ready = (tabs: DataJournalTab[]) => tabs.filter((t) => statusSchemaReady || (t.id !== 'today' && statusAvailable(t.id)));
    if (!canViewAllLeads && worksOwn) {
      return ready([
        { id: 'all', label: 'Все в работе', count: stats?.total, icon: LayoutList },
        { id: 'today', label: 'На сегодня', count: stats ? dueTodayCount(stats) : undefined, icon: BellRing },
        { id: 'Назначен', label: 'Назначен', count: stats?.assigned, icon: UserCheck },
        { id: 'Встреча', label: 'Встреча', count: stats?.meeting, icon: CalendarClock },
        { id: 'Перезвонить', label: 'Перезвонить', count: stats?.callback, icon: PhoneCall },
        { id: 'Отложен', label: 'Отложен', count: stats?.postponed, icon: PauseCircle },
        { id: 'Пробный период', label: 'Пробный период', count: stats?.trial, icon: Hourglass },
        { id: 'Нет ответа', label: 'Нет ответа', count: stats?.noAnswer, icon: PhoneOff },
        { id: 'Подписан', label: 'Подписан', count: stats?.signed, icon: BadgeCheck },
        { id: 'Отмена', label: 'Отмена', count: stats?.cancelled, icon: XCircle },
      ]);
    }
    return ready([
      { id: 'all', label: 'Все', count: stats?.total, icon: LayoutList },
      { id: 'today', label: 'На сегодня', count: stats ? dueTodayCount(stats) : undefined, icon: BellRing },
      { id: 'Открыт', label: 'Открыт', count: stats?.open, icon: Inbox },
      { id: 'Нет ответа', label: 'Нет ответа', count: stats?.noAnswer, icon: PhoneOff },
      { id: 'Обработан', label: 'Обработан', count: stats?.processed, icon: CheckCircle2 },
      { id: 'Назначен', label: 'Назначен', count: stats?.assigned, icon: UserCheck },
      { id: 'Встреча', label: 'Встреча', count: stats?.meeting, icon: CalendarClock },
      { id: 'Перезвонить', label: 'Перезвонить', count: stats?.callback, icon: PhoneCall },
      { id: 'Отложен', label: 'Отложен', count: stats?.postponed, icon: PauseCircle },
      { id: 'Пробный период', label: 'Пробный период', count: stats?.trial, icon: Hourglass },
      { id: 'Подписан', label: 'Подписан', count: stats?.signed, icon: BadgeCheck },
      { id: 'Отмена', label: 'Отмена', count: stats?.cancelled, icon: XCircle },
    ]);
  }, [worksOwn, canViewAllLeads, stats, statusSchemaReady, statusAvailable]);

  return (
    <AppLayout
      userRole={currentUserRole}
      userName={userName}
      userLogin={userLogin}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Быстрый поиск по телефону, имени или заметке..."
    >
      <div className="space-y-4">
        {!statusSchemaReady && user.isAdmin && (
          <ModalCallout tone="warning">
            Статусы «Нет ответа», «Встреча», «Перезвонить», даты встреч и причины отмены списком включатся после обновления базы: выполните в
            SQL Editor Supabase миграцию 050_lead_statuses_enum.sql, затем отдельным запуском 051_lead_status_dates_and_cancel_reasons.sql.
          </ModalCallout>
        )}

        {/* Реестр заявок DataJournal с интегрированными табами воронки */}
        <DataJournal<LeadItem>
          data={filteredLeads}
          columns={columns}
          keyField="lead_id"
          storageKey="leads_live"
          externalSearchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          tabs={leadTabs}
          activeTab={filterStatus}
          onTabChange={setFilterStatus}
          externalFilters={externalFilters}
          externalFiltersPanel={filterFields}
          enableSelection={canBulkLeads}
          selectedIds={selectedLeadIds}
          onSelectionChange={setSelectedLeadIds}
          renderBulkActions={(ids, clearSelection) => (
            <div className="flex items-center gap-2">
              <select
                disabled={isBatchLoading}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleBatchStatus(e.target.value as LeadStatus, clearSelection);
                    e.target.value = '';
                  }
                }}
                className="h-8 px-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer"
              >
                <option value="" disabled className="text-zinc-900 bg-white">Сменить статус...</option>
                {/* «Подписан» — только привязкой к продавцу */}
                {LEAD_STATUSES.filter((s) => s !== LINK_ONLY_STATUS && statusAvailable(s)).map((status) => (
                  <option key={status} value={status} className="text-zinc-900 bg-white">
                    {status}
                  </option>
                ))}
              </select>

              <select
                disabled={isBatchLoading}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value !== '') {
                    const val = e.target.value === 'null' ? null : e.target.value;
                    handleBatchAssign(val, clearSelection);
                    e.target.value = '';
                  }
                }}
                className="h-8 px-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer max-w-[150px] truncate"
              >
                <option value="" disabled className="text-zinc-900 bg-white">Назначить...</option>
                <option value="null" className="text-zinc-900 bg-white">Без ответственного</option>
                {consultants.map((c) => (
                  <option key={c.user_id} value={c.user_id} className="text-zinc-900 bg-white">
                    {nameOf(c.user_id, c.full_name)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={isBatchLoading}
                onClick={() => handleBatchDelete(clearSelection)}
                className="h-8 px-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-semibold border border-rose-500/30 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="Удалить выбранные лиды навсегда"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Удалить ({ids.length})</span>
              </button>
            </div>
          )}
          onCreateClick={canCreateLeads ? handleCreateClick : undefined}
          createTooltip="Добавить лид"
          onRefresh={handleRefresh}
          refreshing={isLoading}
          customActions={leadActions}
          listItem={leadListItem}
          customRowActions={renderCustomRowActions}
          onWhatsApp={canOpenScripts ? openWhatsApp : undefined}
          getRowTone={getLeadRowTone}
          onRowClick={handleRowClick}
          onStatusChange={handleStatusChangeInJournal}
          getStatusOptions={getLeadStatusOptions}
          totalCount={filteredLeads.length}
          kanban={leadsKanban}
        />

        {/* 4. Единая гибридная форма сущности EntityModal */}
        {/* 4. Модальное окно редактирования лида */}
        {modalState.isOpen && (
          <EntityModal<LeadItem>
            isOpen={modalState.isOpen}
            onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
            initialMode={modalState.mode}
            title={modalState.selectedLead?.client_name || 'Новый лид'}
            // Без ID: под именем — номер и точка (ID — внизу карточки)
            subtitle={
              modalState.mode !== 'create' && modalState.selectedLead
                ? [
                    formatPhoneDisplay(modalState.selectedLead.phone, modalState.selectedLead.country_code),
                    modalState.selectedLead.point_name,
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined
                : undefined
            }
            data={modalState.selectedLead}
            fields={entityFields}
            keyField="lead_id"
            phoneField="phone"
            statusField="status"
            statusOptions={PIPELINE_STATUS_OPTIONS}
            allowedStatusValues={allowedStatusesForModal}
            onSave={canEditCurrentLead ? handleSaveLead : undefined}
            onCreate={canCreateLeads ? handleCreateLead : undefined}
            onStatusChange={allowedStatusesForModal.length > 0 ? handleStatusChangeInModal : undefined}
            onLinkSeller={canLinkSeller ? handleLinkSeller : undefined}
            onWhatsApp={canOpenScripts ? openWhatsApp : undefined}
            onFormChange={handleLeadFormChange}
            fieldWarnings={{ phone: hasDuplicates(phoneDuplicates.result) }}
            renderFieldExtra={(fieldName) =>
              fieldName === 'phone' ? (
                <PhoneDuplicateNotice
                  result={phoneDuplicates.result}
                  loading={phoneDuplicates.loading}
                  onOpenLead={(leadId) => {
                    const found = leads.find((l) => l.lead_id === leadId);
                    if (found) handleRowClick(found);
                    else showToast('Лид не найден в текущем списке', 'info');
                  }}
                />
              ) : null
            }
            headerActions={(lead) => (
              <>
                <EntityQuickButton
                  icon={History}
                  label="История"
                  title="Кто и когда менял лид, комментарии"
                  tone="sky"
                  onClick={() => openComments(lead)}
                  data-tour="lead-comment-button"
                />
              </>
            )}
            // Вторая строка: статус (кнопка карточки), перенос даты, комментарий, уточнение данных
            secondaryActions={(lead) => (
              <>
                {statusDateField(lead.status) && canRescheduleLead(leadActor, lead).ok && (
                  <EntityQuickButton
                    icon={rescheduleIcon(lead.status)}
                    label={lead.status === 'Пробный период' ? 'Продлить' : 'Перенести'}
                    title={rescheduleLabel(lead.status)}
                    tone="orange"
                    onClick={() => openReschedule(lead)}
                  />
                )}
                <EntityQuickButton
                  icon={MessageSquarePlus}
                  label="Комментарий"
                  title="Добавить комментарий"
                  tone="blue"
                  onClick={() => openComments(lead, 'comments')}
                  data-tour="lead-quick-comment"
                />
                {profileSchemaReady && canEditLeadDetails(leadActor, lead) && (
                  <EntityQuickButton
                    icon={ClipboardList}
                    label="Уточнить"
                    title="Уточнить данные клиента: имя, точка, владелец, адрес, тариф"
                    tone="zinc"
                    onClick={() =>
                      setProfileTarget({
                        lead_id: lead.lead_id,
                        client_name: lead.client_name,
                        phoneDisplay: formatPhoneDisplay(lead.phone, lead.country_code),
                        point_name: lead.point_name,
                        owner_name: lead.owner_name,
                        address: lead.address,
                        preferred_plan_id: lead.preferred_plan_id,
                      })
                    }
                    data-tour="lead-clarify"
                  />
                )}
              </>
            )}
            onDelete={canDeleteLeads ? (lead) => setLeadToDelete(lead) : undefined}
            createSubmitLabel="Сохранить запись"
            linkedBanner={
              modalState.selectedLead?.seller_phone
                ? {
                    title: `Привязанный продавец: ${formatPhoneDisplay(modalState.selectedLead.seller_phone)}`,
                    description: `Связан ${
                      modalState.selectedLead.linked_at
                        ? formatDateTime(modalState.selectedLead.linked_at)
                        : 'в системе'
                    }`,
                    navigateLabel: 'К продавцу',
                    onNavigate: () => {
                      router.push(
                        `/sellers?search=${encodeURIComponent(
                          modalState.selectedLead?.seller_phone || ''
                        )}`
                      );
                    },
                    unlinkLabel: canUnlinkSeller ? 'Отвязать продавца' : undefined,
                    onUnlink: canUnlinkSeller
                      ? () => {
                          setUnlinkComment('');
                          setLeadToUnlink(modalState.selectedLead);
                        }
                      : undefined,
                  }
                : undefined
            }
          />
        )}

        {/* 5. Шторка базы знаний скриптов продаж */}
        {canManageOperators && <OperatorPrefixesModal open={isOperatorsOpen} onClose={closeOperators} />}

        {isScriptsOpen && (
          <SalesScriptsSheet
            isOpen={isScriptsOpen}
            onClose={() => setIsScriptsOpen(false)}
            managerName={scriptManagerName}
          />
        )}

        {/* История комментариев лида и новый комментарий */}
        {commentsTarget && (
          <LeadCommentsModal target={commentsTarget} onClose={() => setCommentsTarget(null)} onAdded={handleCommentAdded} />
        )}

        {/* «Уточнить данные клиента» из карточки лида */}
        <LeadProfileDialog
          target={profileTarget}
          onClose={() => setProfileTarget(null)}
          planOptions={planOptions}
          onSaved={(leadId, changes) => {
            setLeads((prev) => prev.map((l) => (l.lead_id === leadId ? { ...l, ...changes } as LeadItem : l)));
            setModalState((prev) =>
              prev.selectedLead?.lead_id === leadId ? { ...prev, selectedLead: { ...prev.selectedLead, ...changes } as LeadItem } : prev
            );
          }}
        />

        {/* WhatsApp: открыть чат без текста или с выбранным скриптом */}
        {waTarget && (
          <WhatsAppScriptModal target={waTarget} onClose={() => setWaTarget(null)} managerName={scriptManagerName} />
        )}

        {/* 6. Диалог отмены сделки с обязательной причиной (один лид или массово) */}
        <ConfirmDialog
          open={cancelDialog.isOpen}
          onClose={closeCancelDialog}
          onConfirm={handleConfirmCancelLead}
          title={cancelDialog.leadIds.length > 1 ? 'Отмена сделок' : 'Отмена сделки'}
          subtitle={cancelDialog.clientName}
          tone="danger"
          icon={Ban}
          confirmLabel="Подтвердить отмену"
          cancelLabel="Назад"
          confirmDisabled={!cancelReasonCheck.ok}
          level={2}
          description={
            user.can('leads.rollback')
              ? 'Причина сохранится в истории комментариев лида. Вернуть лид из статуса «Отмена» может сотрудник с правом отката статуса.'
              : 'Причина сохранится в истории комментариев лида. После отмены вернуть лид в работу сможет только сотрудник с правом отката статуса.'
          }
        >
          <CancelReasonPicker
            code={cancelDialog.reasonCode}
            comment={cancelDialog.reason}
            onChange={({ code, comment }) => setCancelDialog((prev) => ({ ...prev, reasonCode: code, reason: comment }))}
          />
        </ConfirmDialog>

        {/* 6б. Смена статуса с комментарием, дата встречи / следующего контакта и перенос даты */}
        <LeadStatusDialog
          state={statusDialog}
          onClose={() => setStatusDialog(null)}
          onConfirm={handleConfirmStatus}
          planOptions={planOptions}
        />

        {/* 7. Модальное окно ручного связывания Лид -> Продавец */}
        {mappingModal.isOpen && (
          <LeadSellerMappingModal
            isOpen={mappingModal.isOpen}
            onClose={() => setMappingModal({ isOpen: false, lead: null })}
            lead={mappingModal.lead}
            viaStatus={mappingModal.viaStatus}
            currentUserId={currentUserId}
            employees={consultants.map((c) => ({ user_id: c.user_id, full_name: c.full_name, login: c.login, role: c.role, color: c.color ?? null }))}
            onSuccess={async () => {
              setModalState((prev) => ({ ...prev, isOpen: false }));
              if (mappingModal.lead?.lead_id) await refreshLeads([mappingModal.lead.lead_id]);
              else await fetchInitialData();
            }}
          />
        )}

        {/* 8. Диалог подтверждения безвозвратного удаления лида (Admin Only) */}
        <ConfirmDialog
          open={leadToDelete !== null}
          onClose={() => !isDeletingLead && setLeadToDelete(null)}
          onConfirm={handleConfirmDeleteLead}
          title="Удалить лид навсегда?"
          subtitle={
            leadToDelete
              ? `${leadToDelete.client_name} (${leadToDelete.phone ? formatPhoneDisplay(leadToDelete.phone, leadToDelete.country_code) : 'без телефона'})`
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
                Лид удалится вместе с комментариями и историей изменений, восстановить его будет нельзя.
              </p>
            </div>
          }
        />

        {/* 9. Диалог подтверждения отвязки продавца от лида */}
        <ConfirmDialog
          open={leadToUnlink !== null}
          onClose={() => !isUnlinkingSeller && setLeadToUnlink(null)}
          onConfirm={handleConfirmUnlinkSeller}
          title="Отвязать продавца от лида?"
          subtitle={
            leadToUnlink
              ? `${leadToUnlink.client_name} (Продавец: ${formatPhoneDisplay(leadToUnlink.seller_phone)})`
              : undefined
          }
          tone="warning"
          icon={RotateCcw}
          confirmLabel="Подтвердить отвязку"
          level={2}
          description={
            <>
              При отвязке лид вернется в статус <b>«Назначен»</b>, привязка к продавцу будет разорвана, а у продавца будет сброшен назначенный консультант.
            </>
          }
        >
          <FormField label="Комментарий" htmlFor="unlink-comment" hint="Необязательно. Попадет в историю комментариев лида">
            <Textarea
              id="unlink-comment"
              rows={2}
              maxLength={STATUS_NOTE_MAX_LENGTH}
              value={unlinkComment}
              onChange={(e) => setUnlinkComment(e.target.value)}
              placeholder="Почему отвязываем"
            />
          </FormField>
        </ConfirmDialog>
      </div>
    </AppLayout>
  );
}

export default function LeadsPage() {
  return (
    <React.Suspense fallback={null}>
      <LeadsContent />
    </React.Suspense>
  );
}

