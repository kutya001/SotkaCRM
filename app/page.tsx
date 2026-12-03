'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppLayout } from '@/components/layout/AppLayout';
import { useToast } from '@/components/ui/Toast';
import {
  UserCheck,
  Store,
  CreditCard,
  Link2,
  Banknote,
  BookOpen,
  User,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  ArrowRight,
  Plus,
  Clock,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useUser } from '@/components/auth/AuthProvider';
import { api } from '@/lib/api/client';
import { getUserProfileAndKpi, type UserProfileData } from '@/app/profile/actions';
import { FormattedDate } from '@/components/ui/FormattedDate';
import { LeadStatusMatrix } from '@/components/dashboard/LeadStatusMatrix';
import { PIPELINE_STATUS_OPTIONS } from '@/components/ui/DataJournal';
import { Skeleton, StatValue, type LoadStatus } from '@/components/ui/Skeleton';
import { formatPhoneDisplay } from '@/lib/utils/phone';
import type { UserRole } from '@/types/database.types';

export default function DashboardPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const user = useUser();

  // Первая загрузка счетчиков и ленты: пока данных нет — заглушки вместо нулей, при ошибке — прочерк
  const [kpiStatus, setKpiStatus] = React.useState<LoadStatus>('loading');
  const [activityStatus, setActivityStatus] = React.useState<LoadStatus>('loading');
  const [profile, setProfile] = React.useState<UserProfileData | null>(null);
  const [userRole, setUserRole] = React.useState<UserRole>(user.role);
  const [userName, setUserName] = React.useState(user.userName);
  const [userLogin, setUserLogin] = React.useState(user.userLogin);

  // Реальные оперативные метрики
  const [counts, setCounts] = React.useState({
    totalLeads: 0,
    openLeads: 0,
    signedLeads: 0,
    totalSellers: 0,
    totalConnections: 0,
    monthPayouts: 0,
  });
  // Область данных по модулям: «all» — все записи, «own» — только свои (по правам роли).
  // До ответа сервера — по правам из сессии, чтобы подписи карточек не менялись после загрузки
  const [scope, setScope] = React.useState<{ leads: 'all' | 'own'; sellers: 'all' | 'own'; connections: 'all' | 'own'; payouts: 'all' | 'own' }>(() => ({
    leads: user.canViewAll('leads') ? 'all' : 'own',
    sellers: user.canViewAll('sellers') ? 'all' : 'own',
    connections: user.canViewAll('connections') ? 'all' : 'own',
    payouts: user.canViewAll('payouts') ? 'all' : 'own',
  }));

  const [recentLeads, setRecentLeads] = React.useState<
    { lead_id: string; client_name: string; phone: string; country_code?: string | null; status: string; created_at: string }[]
  >([]);

  React.useEffect(() => {
    async function loadDashboardData() {
      // Блоки независимы: ошибка одного не обнуляет остальные
      const [profileRes, kpiRes, activityRes] = await Promise.allSettled([
        getUserProfileAndKpi(),
        api.dashboard.getKpi(),
        api.dashboard.getActivity(),
      ]);

      if (profileRes.status === 'fulfilled' && profileRes.value.profile) {
        setProfile(profileRes.value.profile);
        setUserRole(profileRes.value.role);
        setUserName(profileRes.value.profile.short_name || profileRes.value.profile.full_name);
        setUserLogin(profileRes.value.profile.login);
      }

      let loadError: unknown = null;

      try {
        if (kpiRes.status === 'rejected') throw kpiRes.reason;
        const kpi = kpiRes.value;
        setCounts({
          totalLeads: kpi.total_leads,
          openLeads: kpi.open_leads,
          signedLeads: kpi.signed_leads,
          totalSellers: kpi.active_sellers,
          totalConnections: kpi.total_connections,
          monthPayouts: Math.round(kpi.month_payouts),
        });
        if (kpi.scope) setScope(kpi.scope);
        setKpiStatus('ready');
      } catch (err) {
        loadError = err;
        setKpiStatus('error');
      }

      try {
        if (activityRes.status === 'rejected') throw activityRes.reason;
        if (activityRes.value?.recent_leads) {
          setRecentLeads(activityRes.value.recent_leads);
        }
        setActivityStatus('ready');
      } catch (err) {
        loadError = loadError || err;
        setActivityStatus('error');
      }

      if (loadError) {
        console.error('Error loading dashboard:', loadError);
        const message = (loadError as { message?: string })?.message;
        showToast(`Не удалось загрузить показатели главной${message ? `: ${message}` : ''}`, 'error');
      }
    }

    loadDashboardData();
  }, []);

  const roleLabel =
    user.roleName ||
    (userRole === 'admin'
      ? 'Администратор системы'
      : userRole === 'supervisor'
      ? 'Учредитель'
      : userRole === 'consultant'
      ? 'Продавец-консультант'
      : 'SMM-специалист');

  return (
    <AppLayout
      userRole={userRole}
      userName={userName}
      userLogin={userLogin}
    >
      <div className="space-y-6">
        {/* 1. Приветственный баннер Apple Island Glassmorphism */}
        <div className="p-4 sm:p-8 rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4 sm:gap-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
              <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
              <span>{roleLabel}</span>
            </div>
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Здравствуйте, {userName}!
            </h1>
          </div>

          <div className="grid grid-cols-2 md:flex items-center gap-2 sm:gap-2.5 w-full md:w-auto md:justify-end">
            {user.can('leads.create') && (
              <Link
                href="/leads?action=create"
                className="h-10 px-4 rounded-2xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold flex items-center justify-center gap-2 shadow-md transition-all active:scale-95"
              >
                <Plus className="w-4 h-4" strokeWidth={2} />
                <span>Создать лид</span>
              </Link>
            )}
            <Link
              href="/profile"
              className="h-10 px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 border border-zinc-200/50 dark:border-zinc-700/50"
            >
              <User className="w-4 h-4 text-purple-500" strokeWidth={1.75} />
              <span>Мой профиль</span>
            </Link>
          </div>
        </div>

        {/* 2. Живые оперативные счетчики */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5" aria-busy={kpiStatus === 'loading'}>
          <Link
            href="/leads"
            className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm space-y-1 hover:border-zinc-300 dark:hover:border-zinc-700 transition-all cursor-pointer block"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] leading-tight text-zinc-500 dark:text-zinc-400 font-medium line-clamp-2">{scope.leads === 'all' ? 'Всего лидов в воронке' : 'Мои лиды в воронке'}</span>
              <div className="w-7 h-7 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <UserCheck className="w-4 h-4" strokeWidth={1.75} />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-bold tabular-nums leading-tight text-zinc-900 dark:text-zinc-100">
              <StatValue status={kpiStatus}>{counts.totalLeads}</StatValue>
            </p>
            <span className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold block">
              <StatValue status={kpiStatus} skeletonClassName="w-5">{counts.openLeads}</StatValue> открытых заявок
            </span>
          </Link>

          <Link
            href={user.can('sellers.menu') ? '/sellers' : '/leads'}
            className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-purple-500/10 dark:bg-purple-500/5 border border-purple-500/20 shadow-sm space-y-1 hover:border-purple-500/40 transition-all cursor-pointer block"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-purple-600 dark:text-purple-400 font-semibold">
                {scope.sellers === 'all' ? 'Активные продавцы Sotka' : 'Мои активные продавцы'}
              </span>
              <div className="w-7 h-7 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                <Store className="w-4 h-4" strokeWidth={1.75} />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-bold tabular-nums leading-tight text-purple-700 dark:text-purple-300">
              <StatValue status={kpiStatus}>{counts.totalSellers}</StatValue>
            </p>
            <span className="text-[11px] text-purple-600 dark:text-purple-400 block">
              {scope.sellers === 'all' ? 'Синхронизировано из API' : 'Закреплены за вами'}
            </span>
          </Link>

          <Link
            href={user.can('connections.menu') ? '/connections' : '/leads'}
            className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-emerald-500/10 dark:bg-emerald-500/5 border border-emerald-500/20 shadow-sm space-y-1 hover:border-emerald-500/40 transition-all cursor-pointer block"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                {scope.connections === 'all' ? 'Подтверждённые подключения' : 'Мои подключения'}
              </span>
              <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <Link2 className="w-4 h-4" strokeWidth={1.75} />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-bold tabular-nums leading-tight text-emerald-700 dark:text-emerald-300">
              <StatValue status={kpiStatus}>{counts.totalConnections}</StatValue>
            </p>
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 block">
              <StatValue status={kpiStatus} skeletonClassName="w-5">{counts.signedLeads}</StatValue> {scope.leads === 'all' ? 'подписанных лидов' : 'моих подписанных лидов'}
            </span>
          </Link>

          <Link
            href={user.can('payouts.menu') ? '/payouts' : '/profile'}
            className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-amber-500/10 dark:bg-amber-500/5 border border-amber-500/20 shadow-sm space-y-1 hover:border-amber-500/40 transition-all cursor-pointer block"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                {scope.payouts === 'all' ? 'Начисления сотрудникам за месяц' : 'Мои начисления за месяц'}
              </span>
              <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <Banknote className="w-4 h-4" strokeWidth={1.75} />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-bold tabular-nums leading-tight text-amber-700 dark:text-amber-300">
              <StatValue status={kpiStatus} skeletonClassName="w-24">
                {counts.monthPayouts.toLocaleString('ru-RU')} сом
              </StatValue>
            </p>
            <span className="text-[11px] text-amber-600 dark:text-amber-400 block">
              {scope.payouts === 'all' ? 'По всем сотрудникам' : 'Бонусы и начисления по вашим операциям'}
            </span>
          </Link>
        </div>

        {/* 2б. Администратор: лиды по сотрудникам и статусам */}
        {user.canViewAll('leads') && <LeadStatusMatrix />}

        {/* 3. Быстрая навигация по ключевым разделам */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-500" strokeWidth={2} />
            <span>Модули</span>
          </h2>

          <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
            <Link
              href="/leads"
              className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group flex items-start justify-between min-w-0"
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <UserCheck className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 group-hover:text-blue-600 transition-colors">
                    Воронка лидов
                  </h3>
                  <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Реестр заявок, воронка статусов и скрипты продаж
                  </p>
                </div>
              </div>
              <ArrowRight className="hidden sm:block w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
            </Link>

            {user.can('sellers.menu') && (
              <Link
                href="/sellers"
                className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group flex items-start justify-between min-w-0"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                    <Store className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 group-hover:text-purple-600 transition-colors">
                      База продавцов
                    </h3>
                    <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Клиенты платформы Sotka и их лицевые балансы
                    </p>
                  </div>
                </div>
                <ArrowRight className="hidden sm:block w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
              </Link>
            )}

            {user.can('connections.menu') && (
              <Link
                href="/connections"
                className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group flex items-start justify-between min-w-0"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <Link2 className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 group-hover:text-emerald-600 transition-colors">
                      Подключения клиентов
                    </h3>
                    <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Привязка к консультантам и сопровождение
                    </p>
                  </div>
                </div>
                <ArrowRight className="hidden sm:block w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
              </Link>
            )}

            {user.can('payouts.menu') && (
              <Link
                href="/payouts"
                className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group flex items-start justify-between min-w-0"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                    <Banknote className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 group-hover:text-amber-600 transition-colors">
                      Журнал выплат
                    </h3>
                    <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Учет заработной платы, авансов и премий
                    </p>
                  </div>
                </div>
                <ArrowRight className="hidden sm:block w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
              </Link>
            )}

            {user.can('plans.menu') && (
              <Link
                href="/plans"
                className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group flex items-start justify-between min-w-0"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-zinc-800 dark:bg-zinc-200 text-white dark:text-zinc-900 flex items-center justify-center">
                    <BookOpen className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 group-hover:text-zinc-600 transition-colors">
                      Справочники системы
                    </h3>
                    <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Тарифы платформы и индивидуальные процентные ставки
                    </p>
                  </div>
                </div>
                <ArrowRight className="hidden sm:block w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
              </Link>
            )}

            <Link
              href="/profile"
              className="p-3.5 sm:p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group flex items-start justify-between min-w-0"
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-purple-500 to-indigo-600 text-white flex items-center justify-center">
                  <User className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 group-hover:text-purple-600 transition-colors">
                    Профиль и KPI
                  </h3>
                  <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Персональные показатели, переключатель темы и сессия
                  </p>
                </div>
              </div>
              <ArrowRight className="hidden sm:block w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
            </Link>
          </div>
        </div>

        {/* 4. Последние события воронки лидов */}
        <div className="p-4 sm:p-6 rounded-3xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm space-y-3 sm:space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-zinc-500 dark:text-zinc-400 flex-shrink-0" strokeWidth={1.75} />
                <span>Последние лиды</span>
              </h2>
              <p className="hidden sm:block text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Оперативный входящий поток заявок
              </p>
            </div>
            <Link
              href="/leads"
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 flex-shrink-0"
            >
              <span>Все лиды</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="space-y-2" aria-busy={activityStatus === 'loading'}>
            {activityStatus === 'loading' ? (
              Array.from({ length: 3 }, (_, i) => (
                <div
                  key={i}
                  className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-100 dark:border-zinc-800/60 flex items-center gap-2.5 sm:gap-3"
                >
                  <Skeleton className="w-8 h-8 rounded-xl flex-shrink-0" />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="block h-3 w-32 max-w-full" />
                    <Skeleton className="block h-2.5 w-24 max-w-full" />
                  </span>
                </div>
              ))
            ) : activityStatus === 'error' ? (
              <p className="text-xs text-rose-600 dark:text-rose-400 text-center py-4">Не удалось загрузить последние лиды</p>
            ) : recentLeads.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 text-center py-4">Лиды отсутствуют в базе</p>
            ) : (
              recentLeads.map((l) => (
                <button
                  type="button"
                  key={l.lead_id}
                  onClick={() => router.push('/leads')}
                  className="w-full text-left p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-100 dark:border-zinc-800/60 flex items-center justify-between gap-2 sm:gap-3 text-xs cursor-pointer hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                >
                  <span className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold flex-shrink-0">
                      {l.client_name.charAt(0)}
                    </span>
                    <span className="block min-w-0">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 block truncate">
                        {l.client_name}
                      </span>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {formatPhoneDisplay(l.phone, l.country_code)}
                      </span>
                    </span>
                  </span>

                  <span className="flex items-center gap-3 flex-shrink-0">
                    <span
                      className={`px-2 sm:px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${
                        PIPELINE_STATUS_OPTIONS.find((o) => o.value === l.status)?.colorClass ||
                        'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200/50 dark:border-zinc-700/50'
                      }`}
                    >
                      {l.status}
                    </span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums hidden sm:inline">
                      <FormattedDate date={l.created_at} type="dateTime" />
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
