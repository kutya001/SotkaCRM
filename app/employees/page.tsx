'use client';

import { notifyEmployeeNamesChanged } from '@/components/employees/EmployeeNamesProvider';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AppLayout } from '@/components/layout/AppLayout';
import {
  DataJournal,
  JournalMenuItem,
  type ColumnDef,
  type DataJournalTab,
  type JournalExternalFilter,
} from '@/components/ui/DataJournal';
import { FormattedDate } from '@/components/ui/FormattedDate';
import { useToast } from '@/components/ui/Toast';
import { PhoneInput, usePhoneParts } from '@/components/ui/PhoneInput';
import { formatMonth, currentMonthISO } from '@/lib/utils/format';
import { formatPhoneDisplay } from '@/lib/utils/phone';
import { api } from '@/lib/api/client';
import { loadAllPages } from '@/lib/api/load-pages';
import { resetEmployeePassword } from './actions';
import type { EmployeeItem } from '@/lib/services/employees';
import {
  getEmployeeRatesHistory,
  type EmployeeRateHistoryItem,
} from '@/app/rates/actions';
import { useUser } from '@/components/auth/AuthProvider';
import { RolesAccessPanel } from '@/components/employees/RolesAccessPanel';
import { TrainingProgressPanel } from '@/components/employees/TrainingProgressPanel';
import { api as apiClient, type RoleItem } from '@/lib/api/client';
import {
  Users,
  Plus,
  Edit3,
  KeyRound,
  ShieldCheck,
  UserCheck,
  Sparkles,
  Phone,
  CheckCircle2,
  XCircle,
  Lock,
  Unlock,
  ShieldAlert,
  Palette,
  Percent,
  Trash2,
  MapPin,
  Send,
  ShieldHalf,
  GraduationCap,
  AtSign,
  UserCog,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Modal, ModalCallout } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FormField, Input, Select } from '@/components/ui/Field';
import type { UserRole } from '@/types/database.types';
import { ColorPicker } from '@/components/ui/ColorPicker';
import { EmployeeBadge, EmployeeColorDot } from '@/components/ui/EmployeeBadge';
import { DEFAULT_EMPLOYEE_COLOR } from '@/lib/constants/colors';
import {
  EmployeeProfileFields,
  EMPTY_EMPLOYEE_PROFILE,
  GENDER_LABELS,
  ageFromBirthDate,
  employeeProfileToForm,
  employeeProfileToPayload,
  mapLinkForCoordinates,
  type EmployeeProfileFormValue,
} from '@/components/employees/EmployeeProfileFields';
import { EmployeesMapModal } from '@/components/employees/EmployeesMapModal';

/** Сотрудников за один запрос (предел сервера — 100) */
const EMPLOYEES_PAGE_SIZE = 100;
const CREATE_FORM_ID = 'employee-create-form';
const EDIT_FORM_ID = 'employee-edit-form';
const RESET_FORM_ID = 'employee-reset-password-form';

/** Буквы и цифры без похожих по написанию (0/O, 1/l/I) — пароль удобно продиктовать и переписать */
const PASSWORD_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Случайный пароль сотрудника (криптостойкий генератор браузера) */
function generatePassword(length = 10): string {
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  return Array.from(values, (v) => PASSWORD_ALPHABET[v % PASSWORD_ALPHABET.length]).join('');
}

/** Текст для передачи сотруднику после сброса пароля */
function loginCredentialsText(login: string, password: string): string {
  return [`Вход в Sotka CRM: ${window.location.origin}/login`, `Логин: ${login}`, `Пароль: ${password}`].join('\n');
}
const BULK_ROLE_FORM_ID = 'employee-bulk-role-form';

export default function EmployeesPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const user = useUser();
  const canCreate = user.can('employees.create');
  const canEdit = user.can('employees.edit');
  const canDeactivate = user.can('employees.deactivate');
  const canResetPassword = user.can('employees.reset_password');
  const canManageRates = user.can('rates.manage');
  const canSeeRoles = user.can('employees.menu');
  const canSeeTraining = user.can('employees.training');

  const [isLoading, setIsLoading] = React.useState(true);
  const [currentUserRole, setCurrentUserRole] = React.useState<UserRole>('consultant');
  const [currentUserName, setCurrentUserName] = React.useState('Администратор');
  const [currentUserLogin, setCurrentUserLogin] = React.useState('admin');

  // Вкладки модуля: реестр сотрудников и роли с доступами
  const [pageTab, setPageTab] = React.useState<'employees' | 'roles' | 'training'>('employees');

  // Справочник ролей для назначения сотрудникам
  const [roles, setRoles] = React.useState<RoleItem[]>([]);
  const roleNameById = React.useMemo(() => new Map(roles.map((r) => [r.role_id, r.name])), [roles]);

  const [employees, setEmployees] = React.useState<EmployeeItem[]>([]);
  const [totalCount, setTotalCount] = React.useState(0);

  // Фильтры и поиск
  const [searchQuery, setSearchQuery] = React.useState('');
  const [roleFilter, setRoleFilter] = React.useState<string>('all');
  // Отключённые аккаунты скрыты из общего списка; показываются полем «Аккаунты» в окне «Фильтры и сортировка»
  const [showInactive, setShowInactive] = React.useState(false);

  // Общая карта сотрудников (администратор)
  const [isMapOpen, setIsMapOpen] = React.useState(false);

  // Массовые действия: выбор строк, назначение роли
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [isBatchLoading, setIsBatchLoading] = React.useState(false);
  const [bulkRoleIds, setBulkRoleIds] = React.useState<string[] | null>(null);
  const [bulkRoleId, setBulkRoleId] = React.useState('');

  // Модальное окно создания сотрудника
  const [isCreateModalOpen, setIsCreateModalOpen] = React.useState(false);
  const [newLogin, setNewLogin] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [newFullName, setNewFullName] = React.useState('');
  const newPhoneParts = usePhoneParts(null);
  const [newRoleId, setNewRoleId] = React.useState<string>('');
  const [newColor, setNewColor] = React.useState<string>(DEFAULT_EMPLOYEE_COLOR);
  const [newProfile, setNewProfile] = React.useState<EmployeeProfileFormValue>(EMPTY_EMPLOYEE_PROFILE);
  const [isCreating, setIsCreating] = React.useState(false);

  // Модальное окно редактирования сотрудника
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [selectedEmployee, setSelectedEmployee] = React.useState<EmployeeItem | null>(null);
  const [editFullName, setEditFullName] = React.useState('');
  const [editShortName, setEditShortName] = React.useState('');
  const editPhoneParts = usePhoneParts(null);
  const [editRoleId, setEditRoleId] = React.useState<string>('');
  const [editColor, setEditColor] = React.useState<string>(DEFAULT_EMPLOYEE_COLOR);
  const [editIsActive, setEditIsActive] = React.useState(true);
  const [editProfile, setEditProfile] = React.useState<EmployeeProfileFormValue>(EMPTY_EMPLOYEE_PROFILE);
  const [isUpdating, setIsUpdating] = React.useState(false);

  // Персональные процентные ставки сотрудника (мотивация)
  const [employeeRates, setEmployeeRates] = React.useState<EmployeeRateHistoryItem[]>([]);
  const [isRatesLoading, setIsRatesLoading] = React.useState(false);
  const [newRatePeriod, setNewRatePeriod] = React.useState(currentMonthISO());
  const [newConnPercent, setNewConnPercent] = React.useState<number>(50);
  const [newMaintPercent, setNewMaintPercent] = React.useState<number>(10);
  const [isAddingRate, setIsAddingRate] = React.useState(false);

  // Модальное окно сброса пароля
  const [isPasswordModalOpen, setIsPasswordModalOpen] = React.useState(false);
  const [resetTargetEmployee, setResetTargetEmployee] = React.useState<EmployeeItem | null>(null);
  const [resetNewPassword, setResetNewPassword] = React.useState('');
  // Пароль после успешного сброса: показывается один раз, пока окно открыто
  const [issuedPassword, setIssuedPassword] = React.useState<string | null>(null);
  const [isResetting, setIsResetting] = React.useState(false);

  const fetchEmployeesData = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const [employeesRes, rolesRes] = await Promise.all([
        loadAllPages<EmployeeItem>({
          pageSize: EMPLOYEES_PAGE_SIZE,
          fetchPage: (page) => api.employees.getAll({ page, pageSize: EMPLOYEES_PAGE_SIZE, bypassCache: true }),
          keyOf: (e) => e.user_id,
        }),
        apiClient.roles.getAll({ bypassCache: true }).catch(() => ({ items: [] as RoleItem[] })),
      ]);
      setEmployees(employeesRes.items);
      setTotalCount(employeesRes.total);
      setRoles(rolesRes.items || []);
    } catch (err: any) {
      showToast(err.message || 'Ошибка загрузки сотрудников', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  // Доступ к модулю — по праву «Сотрудники: видеть в меню»
  React.useEffect(() => {
    if (!user.profile) return;
    setCurrentUserRole(user.role);
    setCurrentUserName(user.userName);
    setCurrentUserLogin(user.userLogin);
    if (!user.can('employees.menu')) {
      showToast('Доступ к модулю «Сотрудники» не предусмотрен вашей ролью', 'error');
      router.push('/');
    }
  }, [user, router, showToast]);

  React.useEffect(() => {
    fetchEmployeesData();
  }, [fetchEmployeesData]);

  // Вкладка роли и фильтр активности — клиентские фильтры без повторных запросов
  const visibleEmployees = React.useMemo(
    () =>
      employees.filter((e) => {
        if (roleFilter !== 'all' && (e.role_id || '') !== roleFilter) return false;
        if (!showInactive && !e.is_active) return false;
        return true;
      }),
    [employees, roleFilter, showInactive]
  );

  // При смене вкладки роли или фильтра активности выбор строк сбрасывается
  React.useEffect(() => {
    setSelectedIds([]);
  }, [roleFilter, showInactive]);

  // Проверка анкеты до отправки (сервер проверяет те же правила)
  const validateProfile = (profile: EmployeeProfileFormValue): string | null => {
    if (profile.inn && !/^\d{14}$/.test(profile.inn)) return 'ИНН должен состоять из 14 цифр';
    const hasLat = profile.latitude.trim() !== '';
    const hasLon = profile.longitude.trim() !== '';
    if (hasLat !== hasLon) return 'Укажите и широту, и долготу (или очистите оба поля)';
    if (hasLat) {
      const lat = Number(profile.latitude.replace(',', '.'));
      const lon = Number(profile.longitude.replace(',', '.'));
      if (!Number.isFinite(lat) || Math.abs(lat) > 90) return 'Широта должна быть числом от −90 до 90';
      if (!Number.isFinite(lon) || Math.abs(lon) > 180) return 'Долгота должна быть числом от −180 до 180';
    }
    return null;
  };

  // Обработка создания
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLogin.trim() || newLogin.trim().length < 3) {
      showToast('Логин должен содержать не менее 3 символов', 'error');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      showToast('Пароль должен содержать не менее 6 символов', 'error');
      return;
    }
    if (!newFullName.trim() || newFullName.trim().length < 2) {
      showToast('Укажите корректное ФИО сотрудника', 'error');
      return;
    }
    const newProfileError = validateProfile(newProfile);
    if (newProfileError) {
      showToast(newProfileError, 'error');
      return;
    }
    if (!newPhoneParts.isValid) {
      showToast('Укажите корректный номер телефона для выбранной страны', 'error');
      return;
    }

    setIsCreating(true);
    try {
      await api.employees.create({
        login: newLogin.trim(),
        password: newPassword,
        full_name: newFullName.trim(),
        phone: newPhoneParts.full || undefined,
        role: roles.find((r) => r.role_id === newRoleId)?.base_role || 'consultant',
        role_id: newRoleId || undefined,
        color: newColor,
        ...employeeProfileToPayload(newProfile),
      });

      showToast(`Сотрудник ${newFullName} успешно добавлен`, 'success');
      setIsCreateModalOpen(false);
      setNewLogin('');
      setNewPassword('');
      setNewFullName('');
      newPhoneParts.reset(null);
      setNewRoleId(roles.find((r) => r.code === 'consultant')?.role_id || '');
      setNewColor(DEFAULT_EMPLOYEE_COLOR);
      setNewProfile(EMPTY_EMPLOYEE_PROFILE);
      fetchEmployeesData();
    } catch (err: any) {
      showToast(err.message || 'Ошибка при создании сотрудника', 'error');
    } finally {
      setIsCreating(false);
    }
  };

  // Открытие окна редактирования
  const handleOpenEdit = async (emp: EmployeeItem) => {
    setSelectedEmployee(emp);
    setEditFullName(emp.full_name);
    setEditShortName(emp.short_name || '');
    editPhoneParts.reset(emp.phone);
    setEditRoleId(emp.role_id || roles.find((r) => r.base_role === emp.role)?.role_id || '');
    setEditColor(emp.color || DEFAULT_EMPLOYEE_COLOR);
    setEditIsActive(emp.is_active);
    setEditProfile(employeeProfileToForm(emp));
    setNewRatePeriod(currentMonthISO());
    setNewConnPercent(50);
    setNewMaintPercent(10);
    setEmployeeRates([]);
    setIsRatesLoading(true);
    setIsEditModalOpen(true);

    try {
      const history = await getEmployeeRatesHistory(emp.user_id);
      setEmployeeRates(history);
      if (history.length > 0) {
        setNewConnPercent(history[0].connection_percent);
        setNewMaintPercent(history[0].maintenance_percent);
      }
    } catch {
      showToast('Не удалось загрузить ставки сотрудника', 'error');
    } finally {
      setIsRatesLoading(false);
    }
  };

  // Добавление / обновление ставки на период
  const handleAddRatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee) return;
    if (newConnPercent < 0 || newMaintPercent < 0) {
      showToast('Проценты ставок не могут быть отрицательными', 'error');
      return;
    }
    setIsAddingRate(true);
    try {
      await api.rates.create({
        user_id: selectedEmployee.user_id,
        connection_percent: newConnPercent,
        maintenance_percent: newMaintPercent,
        effective_from: newRatePeriod,
      });
      showToast(`Ставка для периода ${newRatePeriod} установлена`, 'success');
      const history = await getEmployeeRatesHistory(selectedEmployee.user_id);
      setEmployeeRates(history);
    } catch (err: any) {
      showToast(err.message || 'Сбой сервера при сохранении ставки', 'error');
    } finally {
      setIsAddingRate(false);
    }
  };

  // Удаление периода ставки
  const handleDeleteRatePeriod = async (rateId: string) => {
    if (!selectedEmployee) return;
    try {
      await api.rates.delete(rateId);
      showToast('Период ставки удален', 'success');
      const history = await getEmployeeRatesHistory(selectedEmployee.user_id);
      setEmployeeRates(history);
    } catch (err: any) {
      showToast(err.message || 'Сбой сервера при удалении ставки', 'error');
    }
  };

  // Сохранение изменений сотрудника
  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee) return;

    if (!editFullName.trim() || editFullName.trim().length < 2) {
      showToast('ФИО должно содержать минимум 2 символа', 'error');
      return;
    }
    const editProfileError = validateProfile(editProfile);
    if (editProfileError) {
      showToast(editProfileError, 'error');
      return;
    }
    if (!editPhoneParts.isValid) {
      showToast('Укажите корректный номер телефона для выбранной страны', 'error');
      return;
    }

    setIsUpdating(true);
    try {
      await api.employees.update(selectedEmployee.user_id, {
        full_name: editFullName.trim(),
        short_name: editShortName.trim() || null,
        phone: editPhoneParts.full,
        role: roles.find((r) => r.role_id === editRoleId)?.base_role || selectedEmployee.role,
        role_id: editRoleId || undefined,
        is_active: editIsActive,
        color: editColor,
        ...employeeProfileToPayload(editProfile),
      });

      showToast('Данные сотрудника обновлены', 'success');
      setIsEditModalOpen(false);
      fetchEmployeesData();
      notifyEmployeeNamesChanged();
    } catch (err: any) {
      showToast(err.message || 'Ошибка сохранения изменений', 'error');
    } finally {
      setIsUpdating(false);
    }
  };

  // Открытие окна сброса пароля
  const handleOpenResetPassword = (emp: EmployeeItem) => {
    setResetTargetEmployee(emp);
    setResetNewPassword(generatePassword());
    setIssuedPassword(null);
    setIsPasswordModalOpen(true);
  };

  // Закрытие окна стирает пароль из памяти страницы: повторно он не показывается
  const closeResetPasswordModal = () => {
    setIsPasswordModalOpen(false);
    setIssuedPassword(null);
    setResetNewPassword('');
  };

  const copyIssuedCredentials = async () => {
    if (!resetTargetEmployee || !issuedPassword) return;
    try {
      await navigator.clipboard.writeText(loginCredentialsText(resetTargetEmployee.login, issuedPassword));
      showToast('Данные входа скопированы', 'success');
    } catch {
      showToast('Не удалось скопировать: выделите логин и пароль вручную', 'error');
    }
  };

  // Сброс пароля
  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetEmployee) return;

    const password = resetNewPassword.trim();
    if (password.length < 6) {
      showToast('Пароль должен содержать минимум 6 символов', 'error');
      return;
    }

    setIsResetting(true);
    try {
      const res = await resetEmployeePassword(resetTargetEmployee.user_id, password);

      if (res.success) {
        showToast(`Пароль для @${resetTargetEmployee.login} изменен`, 'success');
        setIssuedPassword(password);
      } else {
        showToast(res.error || 'Ошибка сброса пароля', 'error');
      }
    } catch {
      showToast('Непредвиденная ошибка при сбросе пароля', 'error');
    } finally {
      setIsResetting(false);
    }
  };

  // Отключение / включение аккаунта с подтверждением
  const handleToggleActive = async (emp: EmployeeItem) => {
    const newStatus = !emp.is_active;
    if (emp.user_id === user.profile?.user_id && !newStatus) {
      showToast('Нельзя отключить собственный аккаунт', 'error');
      return;
    }
    const ok = await confirm({
      title: newStatus ? 'Включить аккаунт?' : 'Отключить аккаунт?',
      subtitle: `${emp.full_name} (@${emp.login})`,
      description: newStatus
        ? 'Сотрудник снова сможет входить в CRM и появится в общем списке.'
        : 'Сотрудник потеряет доступ в CRM и будет скрыт из общего списка (виден в окне «Фильтры и сортировка»: «Аккаунты» — «Активные и отключенные»). Данные и история сохраняются.',
      tone: newStatus ? 'info' : 'danger',
      icon: newStatus ? Unlock : Lock,
      confirmLabel: newStatus ? 'Включить' : 'Отключить',
    });
    if (!ok) return;
    try {
      await api.employees.update(emp.user_id, { is_active: newStatus });
      showToast(`Аккаунт ${emp.full_name} ${newStatus ? 'включён' : 'отключён'}`, 'info');
      fetchEmployeesData();
    } catch (err: any) {
      showToast(err.message || 'Ошибка изменения активности', 'error');
    }
  };

  // Массовое отключение / включение аккаунтов (собственный аккаунт никогда не отключается)
  const handleBulkSetActive = async (ids: string[], isActive: boolean, clearSelection: () => void) => {
    const ownId = user.profile?.user_id;
    const targetIds = ids.filter((id) => {
      const emp = employees.find((e) => e.user_id === id);
      if (!emp || emp.is_active === isActive) return false;
      if (!isActive && id === ownId) return false;
      return true;
    });
    if (!isActive && ownId && ids.includes(ownId)) {
      showToast('Собственный аккаунт пропущен: его нельзя отключить', 'info');
    }
    if (targetIds.length === 0) {
      showToast(isActive ? 'Среди выбранных нет отключённых аккаунтов' : 'Среди выбранных нет активных аккаунтов', 'info');
      return;
    }
    const ok = await confirm({
      title: isActive ? `Включить ${targetIds.length} аккаунтов?` : `Отключить ${targetIds.length} аккаунтов?`,
      description: isActive
        ? 'Сотрудники снова смогут входить в CRM и появятся в общем списке.'
        : 'Сотрудники потеряют доступ в CRM и будут скрыты из общего списка (видны в окне «Фильтры и сортировка»: «Аккаунты» — «Активные и отключенные»). Данные и история сохраняются.',
      tone: isActive ? 'info' : 'danger',
      icon: isActive ? Unlock : Lock,
      confirmLabel: isActive ? 'Включить' : 'Отключить',
    });
    if (!ok) return;
    setIsBatchLoading(true);
    try {
      const res = await api.employees.batch({ action: 'set_active', ids: targetIds, is_active: isActive });
      showToast(`${isActive ? 'Включено' : 'Отключено'} аккаунтов: ${res.updated}`, 'success');
      clearSelection();
      setSelectedIds([]);
      fetchEmployeesData();
    } catch (err: any) {
      showToast(err.message || 'Ошибка массового изменения активности', 'error');
    } finally {
      setIsBatchLoading(false);
    }
  };

  // Массовое назначение роли
  const openBulkRole = (ids: string[]) => {
    const first = employees.find((e) => ids.includes(e.user_id));
    setBulkRoleId(first?.role_id || roles[0]?.role_id || '');
    setBulkRoleIds(ids);
  };

  const handleBulkRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkRoleIds || bulkRoleIds.length === 0) return;
    if (!bulkRoleId) {
      showToast('Выберите роль', 'error');
      return;
    }
    setIsBatchLoading(true);
    try {
      const res = await api.employees.batch({ action: 'set_role', ids: bulkRoleIds, role_id: bulkRoleId });
      showToast(`Роль «${roleNameById.get(bulkRoleId) || ''}» назначена: ${res.updated} сотр.`, 'success');
      setBulkRoleIds(null);
      setSelectedIds([]);
      fetchEmployeesData();
    } catch (err: any) {
      showToast(err.message || 'Ошибка массового назначения роли', 'error');
    } finally {
      setIsBatchLoading(false);
    }
  };

  // Конфигурация колонок DataJournal
  const columns: ColumnDef<EmployeeItem>[] = [
    {
      key: 'full_name',
      label: 'Сотрудник',
      sortable: true,
      renderCell: (item: EmployeeItem) => (
        <div className="min-w-0">
          <EmployeeBadge name={item.full_name} userId={item.user_id} color={item.color} size="md" />
          {/* Короткое имя показывается в бейдже; полное ФИО — под ним */}
          {item.short_name && <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{item.full_name}</p>}
        </div>
      ),
    },
    {
      key: 'login',
      label: 'Логин',
      sortable: true,
      filterable: true,
      renderCell: (item: EmployeeItem) => (
        <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-700 dark:text-zinc-300">
          <AtSign className="w-3 h-3 text-zinc-500 dark:text-zinc-400" strokeWidth={2} />
          {item.login}
        </span>
      ),
    },
    {
      key: 'role_id',
      label: 'Роль',
      sortable: true,
      filterable: true,
      groupable: true,
      filterType: 'select',
      filterOptions: roles.map((r) => ({ value: r.role_id, label: r.name })),
      textValue: (item: EmployeeItem) => item.role_name || roleNameById.get(item.role_id || '') || item.role,
      renderCell: (item: EmployeeItem) => {
        const role = roles.find((r) => r.role_id === item.role_id);
        const name = item.role_name || role?.name || item.role;
        const tone = role?.is_admin
          ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20'
          : item.role === 'supervisor'
          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
          : item.role === 'smm'
          ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20'
          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20';
        const Icon = role?.is_admin ? ShieldCheck : item.role === 'smm' ? Sparkles : UserCheck;
        return (
          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${tone}`}>
            <Icon className="w-3 h-3" strokeWidth={2} />
            <span>{name}</span>
          </span>
        );
      },
    },
    {
      key: 'color',
      label: 'Цвет метки',
      renderCell: (item: EmployeeItem) => (
        <div className="flex items-center gap-2">
          <EmployeeColorDot color={item.color} className="w-3.5 h-3.5" />
          <span className="text-xs font-mono text-zinc-500 uppercase">{item.color || DEFAULT_EMPLOYEE_COLOR}</span>
        </div>
      ),
    },
    {
      key: 'phone',
      label: 'Телефон',
      renderCell: (item: EmployeeItem) =>
        item.phone ? (
          <span className="font-mono text-xs text-zinc-600 dark:text-zinc-300">
            {formatPhoneDisplay(item.phone)}
          </span>
        ) : (
          <span className="text-zinc-500 dark:text-zinc-400 text-xs">—</span>
        ),
    },
    {
      key: 'is_active',
      label: 'Статус',
      sortable: true,
      filterable: true,
      groupable: true,
      filterType: 'select',
      filterOptions: [
        { value: 'true', label: 'Активен' },
        { value: 'false', label: 'Отключён' },
      ],
      renderCell: (item: EmployeeItem) => (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${
            item.is_active
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
          }`}
        >
          {item.is_active ? (
            <>
              <CheckCircle2 className="w-3 h-3" strokeWidth={2} />
              <span>Активен</span>
            </>
          ) : (
            <>
              <XCircle className="w-3 h-3" strokeWidth={2} />
              <span>Отключён</span>
            </>
          )}
        </span>
      ),
    },
    {
      key: 'last_active_at',
      label: 'Последняя активность',
      type: 'datetime',
      sortable: true,
      renderCell: (item: EmployeeItem) =>
        item.last_active_at ? (
          <span className="text-xs text-zinc-600 dark:text-zinc-300 font-mono whitespace-nowrap">
            <FormattedDate date={item.last_active_at} type="dateTime" />
          </span>
        ) : (
          <span className="text-xs text-zinc-500 dark:text-zinc-400">—</span>
        ),
    },
    {
      key: 'telegram_username',
      label: 'Telegram',
      width: 140,
      renderCell: (item: EmployeeItem) =>
        item.telegram_linked ? (
          <span className="inline-flex items-center gap-1 text-xs text-sky-600 dark:text-sky-400 font-medium">
            <Send className="w-3 h-3" strokeWidth={2} />
            {item.telegram_username ? `@${item.telegram_username}` : 'подключен'}
          </span>
        ) : (
          <span className="text-xs text-zinc-500 dark:text-zinc-400">—</span>
        ),
    },
    {
      key: 'birth_date',
      label: 'Дата рождения',
      sortable: true,
      renderCell: (item: EmployeeItem) => {
        if (!item.birth_date) return <span className="text-xs text-zinc-500 dark:text-zinc-400">—</span>;
        const age = ageFromBirthDate(item.birth_date);
        return (
          <span className="text-xs text-zinc-600 dark:text-zinc-300">
            <FormattedDate date={item.birth_date} type="dateOnly" />
            {age !== null && <span className="text-zinc-500 dark:text-zinc-400"> • {age} лет</span>}
          </span>
        );
      },
    },
    {
      key: 'gender',
      label: 'Пол',
      sortable: true,
      renderCell: (item: EmployeeItem) => (
        <span className="text-xs text-zinc-600 dark:text-zinc-300">
          {item.gender ? GENDER_LABELS[item.gender] : '—'}
        </span>
      ),
    },
    {
      key: 'inn',
      label: 'ИНН',
      renderCell: (item: EmployeeItem) => (
        <span className="font-mono text-xs text-zinc-600 dark:text-zinc-300">{item.inn || '—'}</span>
      ),
    },
    {
      key: 'address',
      label: 'Адрес проживания',
      renderCell: (item: EmployeeItem) => {
        const hasPoint = item.latitude !== null && item.longitude !== null;
        if (!item.address && !hasPoint) return <span className="text-xs text-zinc-500 dark:text-zinc-400">—</span>;
        return (
          <div className="flex items-center gap-1.5 min-w-0">
            {hasPoint && (
              <a
                href={mapLinkForCoordinates(Number(item.latitude), Number(item.longitude))}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/10 flex-shrink-0"
                title="Показать на карте"
              >
                <MapPin className="w-3.5 h-3.5" strokeWidth={1.75} />
              </a>
            )}
            <span className="text-xs text-zinc-600 dark:text-zinc-300 truncate" title={item.address || ''}>
              {item.address || `${item.latitude}, ${item.longitude}`}
            </span>
          </div>
        );
      },
    },
    {
      key: 'created_at',
      label: 'Дата добавления',
      sortable: true,
      renderCell: (item: EmployeeItem) => (
        <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
          <FormattedDate date={item.created_at} type="dateTime" />
        </span>
      ),
    },
  ];

  // Контекстное меню строки (ПКМ / «⋯» / карточка)
  const renderCustomRowActions = (item: EmployeeItem) => {
    const isSelf = item.user_id === user.profile?.user_id;
    if (!canEdit && !canResetPassword && !canDeactivate) return null;
    return (
      <>
        {canEdit && (
          <JournalMenuItem icon={Edit3} label="Редактировать" onClick={() => handleOpenEdit(item)} />
        )}
        {canResetPassword && (
          <JournalMenuItem icon={KeyRound} label="Сбросить пароль" tone="info" onClick={() => handleOpenResetPassword(item)} />
        )}
        {canDeactivate && (
          <JournalMenuItem
            icon={item.is_active ? Lock : Unlock}
            label={item.is_active ? 'Отключить аккаунт' : 'Включить аккаунт'}
            tone={item.is_active ? 'danger' : 'success'}
            disabled={isSelf && item.is_active}
            title={isSelf && item.is_active ? 'Нельзя отключить собственный аккаунт' : undefined}
            onClick={() => handleToggleActive(item)}
          />
        )}
      </>
    );
  };

  // Подсчет статистики
  const blockedCount = employees.filter((e) => !e.is_active).length;
  const countByRole = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const e of employees) {
      if (!showInactive && !e.is_active) continue;
      map.set(e.role_id || '', (map.get(e.role_id || '') || 0) + 1);
    }
    return map;
  }, [employees, showInactive]);

  // Вкладки по ролям для DataJournal (клиентский фильтр)
  const employeeTabs: DataJournalTab[] = React.useMemo(
    () => [
      { id: 'all', label: 'Все сотрудники', icon: Users, count: employees.filter((e) => showInactive || e.is_active).length },
      ...roles.map((r) => ({
        id: r.role_id,
        label: r.name,
        icon: r.is_admin ? ShieldCheck : r.base_role === 'smm' ? Sparkles : UserCheck,
        count: countByRole.get(r.role_id) || 0,
      })),
    ],
    [employees, roles, countByRole, showInactive]
  );

  // Поля фильтров страницы — верх окна «Фильтры и сортировка» реестра
  const filterFields = (
    <div className="space-y-3.5">
      <div>
        <label
          htmlFor="employees-filter-accounts"
          className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 block mb-1.5"
        >
          Аккаунты
        </label>
        <select
          id="employees-filter-accounts"
          value={showInactive ? 'all' : 'active'}
          onChange={(e) => setShowInactive(e.target.value === 'all')}
          className="w-full h-10 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
        >
          <option value="active">Только активные ({employees.length - blockedCount})</option>
          <option value="all">Активные и отключенные ({employees.length})</option>
        </select>
        <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
          Отключено аккаунтов: {blockedCount}. Отключенный сотрудник не может войти в CRM
        </p>
      </div>
    </div>
  );

  // Показ отключенных аккаунтов — чипом в строке «Активные фильтры» (крестик снова скрывает их)
  const externalFilters: JournalExternalFilter[] = React.useMemo(
    () =>
      showInactive
        ? [
            {
              key: 'inactive',
              label: 'Аккаунты',
              value: 'Включая отключенных',
              dotClassName: 'bg-rose-500',
              onRemove: () => setShowInactive(false),
            },
          ]
        : [],
    [showInactive]
  );

  // Контекстные действия тулбара реестра; показ отключенных — поле «Аккаунты» в окне «Фильтры и сортировка»
  const employeeActions = (
    <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
      <button
        type="button"
        onClick={() => setIsMapOpen(true)}
        className="h-9 md:h-11 px-3 md:px-3.5 rounded-xl border bg-white/60 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80 text-xs font-semibold flex items-center gap-2 transition-all active:scale-95 island-interactive"
        title="Места проживания сотрудников на одной карте"
      >
        <MapPin className="w-4 h-4 text-rose-500" strokeWidth={2} />
        <span className="hidden lg:inline">Карта сотрудников</span>
      </button>
    </div>
  );

  // Статистика модуля (блок над тулбаром DataJournal)
  const statsBlock = (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      <div className="p-4 rounded-2xl backdrop-blur-xl bg-white/75 dark:bg-zinc-900/75 border border-white/20 dark:border-zinc-800/40 shadow-sm space-y-1">
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-medium">Всего в штате</span>
        <p className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 font-mono">{employees.length}</p>
      </div>
      {roles.map((r) => (
        <div
          key={r.role_id}
          className="p-4 rounded-2xl backdrop-blur-xl bg-blue-500/10 dark:bg-blue-500/5 border border-blue-500/20 shadow-sm space-y-1"
        >
          <span className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold truncate block">{r.name}</span>
          <p className="text-2xl font-bold text-blue-700 dark:text-blue-300 font-mono">{countByRole.get(r.role_id) || 0}</p>
        </div>
      ))}
      <div className="p-4 rounded-2xl backdrop-blur-xl bg-rose-500/10 dark:bg-rose-500/5 border border-rose-500/20 shadow-sm space-y-1">
        <span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">Отключено</span>
        <p className="text-2xl font-bold text-rose-700 dark:text-rose-300 font-mono">{blockedCount}</p>
      </div>
    </div>
  );

  const handleOpenCreate = () => {
    if (!newRoleId) setNewRoleId(roles.find((r) => r.code === 'consultant')?.role_id || roles[0]?.role_id || '');
    setIsCreateModalOpen(true);
  };

  return (
    <AppLayout
      userRole={currentUserRole}
      userName={currentUserName}
      userLogin={currentUserLogin}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Поиск по ФИО, логину или номеру..."
    >
      <div className="space-y-4">
        {/* Разделы модуля: реестр сотрудников / роли и доступы */}
        <div className="flex items-center min-w-0">
          <div data-tour="employees-sections" className="inline-flex items-center max-w-full overflow-x-auto no-scrollbar bg-zinc-200/60 dark:bg-zinc-800/60 p-1 rounded-2xl border border-zinc-200/40 dark:border-zinc-700/40 h-10">
            <button
              type="button"
              onClick={() => setPageTab('employees')}
              className={`h-8 px-3 rounded-xl text-xs font-semibold flex-shrink-0 whitespace-nowrap flex items-center gap-1.5 transition-all ${
                pageTab === 'employees'
                  ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
                  : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
              aria-pressed={pageTab === 'employees'}
            >
              <Users className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Сотрудники</span>
            </button>
            {canSeeRoles && (
              <button
                type="button"
                onClick={() => setPageTab('roles')}
                className={`h-8 px-3 rounded-xl text-xs font-semibold flex-shrink-0 whitespace-nowrap flex items-center gap-1.5 transition-all ${
                  pageTab === 'roles'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
                aria-pressed={pageTab === 'roles'}
              >
                <ShieldHalf className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Роли — Доступы</span>
              </button>
            )}
            {canSeeTraining && (
              <button
                type="button"
                onClick={() => setPageTab('training')}
                className={`h-8 px-3 rounded-xl text-xs font-semibold flex-shrink-0 whitespace-nowrap flex items-center gap-1.5 transition-all ${
                  pageTab === 'training'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
                aria-pressed={pageTab === 'training'}
              >
                <GraduationCap className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Обучение</span>
              </button>
            )}
          </div>
        </div>

        {pageTab === 'roles' && canSeeRoles && <RolesAccessPanel />}
        {pageTab === 'training' && canSeeTraining && <TrainingProgressPanel />}

        <EmployeesMapModal isOpen={isMapOpen} onClose={() => setIsMapOpen(false)} />

        {/* Реестр сотрудников DataJournal: статистика, вкладки ролей и действия — в стандартном тулбаре */}
        {pageTab === 'employees' && (
        <DataJournal<EmployeeItem>
          data={visibleEmployees}
          columns={columns}
          keyField="user_id"
          title="Сотрудники"
          totalCount={visibleEmployees.length}
          storageKey="employees_journal"
          emptyMessage="Сотрудники не найдены"
          externalSearchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          stats={statsBlock}
          tabs={employeeTabs}
          activeTab={roleFilter}
          onTabChange={setRoleFilter}
          onCreateClick={canCreate ? handleOpenCreate : undefined}
          createTooltip="Добавить сотрудника"
          onRefresh={fetchEmployeesData}
          refreshing={isLoading}
          customActions={employeeActions}
          externalFilters={externalFilters}
          externalFiltersPanel={filterFields}
          onResetAllFilters={() => setShowInactive(false)}
          customRowActions={renderCustomRowActions}
          onRowClick={(item) => (canEdit ? handleOpenEdit(item) : undefined)}
          enableSelection={canEdit || canDeactivate}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          renderBulkActions={(ids, clearSelection) => {
            const ownId = user.profile?.user_id;
            const selected = employees.filter((e) => ids.includes(e.user_id));
            const toDisable = selected.filter((e) => e.is_active && e.user_id !== ownId).length;
            const toEnable = selected.filter((e) => !e.is_active).length;
            return (
              <div className="flex items-center gap-2">
                {canDeactivate && toDisable > 0 && (
                  <button
                    type="button"
                    disabled={isBatchLoading}
                    onClick={() => handleBulkSetActive(ids, false, clearSelection)}
                    className="h-8 px-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-semibold border border-rose-500/30 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Отключить выбранные аккаунты"
                  >
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Отключить ({toDisable})</span>
                  </button>
                )}
                {canDeactivate && toEnable > 0 && (
                  <button
                    type="button"
                    disabled={isBatchLoading}
                    onClick={() => handleBulkSetActive(ids, true, clearSelection)}
                    className="h-8 px-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs font-semibold border border-emerald-500/30 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Включить выбранные аккаунты"
                  >
                    <Unlock className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Включить ({toEnable})</span>
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    disabled={isBatchLoading}
                    onClick={() => openBulkRole(ids)}
                    className="h-8 px-2.5 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 text-blue-200 text-xs font-semibold border border-blue-500/30 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Назначить роль выбранным сотрудникам"
                  >
                    <UserCog className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Назначить роль… ({ids.length})</span>
                  </button>
                )}
              </div>
            );
          }}
        />
        )}

        {/* Массовое назначение роли */}
        <Modal
          open={bulkRoleIds !== null}
          onClose={() => !isBatchLoading && setBulkRoleIds(null)}
          title="Назначить роль"
          subtitle={`Выбрано сотрудников: ${bulkRoleIds?.length ?? 0}`}
          icon={UserCog}
          tone="info"
          size="sm"
          busy={isBatchLoading}
          formId={BULK_ROLE_FORM_ID}
          onSubmit={handleBulkRoleSubmit}
          footer={
            <>
              <Button variant="outline" onClick={() => setBulkRoleIds(null)} disabled={isBatchLoading}>
                Отмена
              </Button>
              <Button type="submit" form={BULK_ROLE_FORM_ID} variant="info" loading={isBatchLoading}>
                {isBatchLoading ? 'Назначение...' : 'Назначить'}
              </Button>
            </>
          }
        >
          <FormField
            label="Роль в системе CRM"
            htmlFor="employee-bulk-role"
            hint={roles.find((r) => r.role_id === bulkRoleId)?.description || 'Права роли настраиваются во вкладке «Роли — Доступы»'}
          >
            <Select
              id="employee-bulk-role"
              value={bulkRoleId}
              onChange={(e) => setBulkRoleId(e.target.value)}
              className="font-semibold"
              size="lg"
              required
            >
              <option value="">— Выберите роль —</option>
              {roles.map((r) => (
                <option key={r.role_id} value={r.role_id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </FormField>
        </Modal>

        {/* 1. МОДАЛЬНОЕ ОКНО ДОБАВЛЕНИЯ СОТРУДНИКА */}
        <Modal
          open={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          title="Новый сотрудник"
          subtitle="Регистрация аккаунта и анкета"
          icon={Plus}
          tone="info"
          size="xl"
          busy={isCreating}
          formId={CREATE_FORM_ID}
          onSubmit={handleCreateSubmit}
          footer={
            <>
              <Button variant="outline" onClick={() => setIsCreateModalOpen(false)} disabled={isCreating}>
                Отмена
              </Button>
              <Button type="submit" form={CREATE_FORM_ID} loading={isCreating}>
                {isCreating ? 'Создание...' : 'Зарегистрировать'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormField label="Логин для входа" required htmlFor="employee-create-login">
              <Input
                id="employee-create-login"
                type="text"
                required
                minLength={3}
                value={newLogin}
                onChange={(e) => setNewLogin(e.target.value.toLowerCase().trim())}
                placeholder="ivanov"
                mono
                size="lg"
              />
            </FormField>

            <FormField label="Пароль (минимум 6 символов)" required htmlFor="employee-create-password">
              <Input
                id="employee-create-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                size="lg"
              />
            </FormField>

            <FormField label="Полное ФИО" required htmlFor="employee-create-name">
              <Input
                id="employee-create-name"
                type="text"
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Иванов Иван Иванович"
                size="lg"
              />
            </FormField>

            <FormField label="Номер телефона">
              <PhoneInput value={newPhoneParts.parts} onChange={newPhoneParts.setParts} size="lg" />
            </FormField>

            <FormField
              label="Роль в системе CRM"
              htmlFor="employee-create-role"
              hint={roles.find((r) => r.role_id === newRoleId)?.description || 'Права роли настраиваются во вкладке «Роли — Доступы»'}
            >
              <Select
                id="employee-create-role"
                value={newRoleId}
                onChange={(e) => setNewRoleId(e.target.value)}
                className="font-semibold"
                size="lg"
                required
              >
                {roles.map((r) => (
                  <option key={r.role_id} value={r.role_id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            </FormField>

            <ColorPicker value={newColor} onChange={setNewColor} label="Цвет индикатора сотрудника" />

            <div className="pt-3 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-3">
              <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Анкета сотрудника</h4>
              <EmployeeProfileFields value={newProfile} onChange={setNewProfile} />
            </div>
          </div>
        </Modal>

        {/* 2. МОДАЛЬНОЕ ОКНО РЕДАКТИРОВАНИЯ СОТРУДНИКА */}
        <Modal
          open={isEditModalOpen && Boolean(selectedEmployee)}
          onClose={() => setIsEditModalOpen(false)}
          title="Редактирование сотрудника"
          subtitle={selectedEmployee ? `@${selectedEmployee.login}` : undefined}
          icon={Edit3}
          tone="info"
          size="xl"
          busy={isUpdating}
          formId={EDIT_FORM_ID}
          onSubmit={handleUpdateSubmit}
          footer={
            <>
              <Button variant="outline" onClick={() => setIsEditModalOpen(false)} disabled={isUpdating}>
                Отмена
              </Button>
              <Button type="submit" form={EDIT_FORM_ID} loading={isUpdating}>
                {isUpdating ? 'Сохранение...' : 'Сохранить профиль'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormField label="ФИО сотрудника" required htmlFor="employee-edit-name">
              <Input
                id="employee-edit-name"
                type="text"
                required
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                size="lg"
              />
            </FormField>

            <FormField
              label="Короткое имя"
              htmlFor="employee-edit-short-name"
              hint="Показывается в списках, карточках и окнах CRM. Пусто — полное ФИО. Сотрудник может поменять его и сам в профиле"
            >
              <Input
                id="employee-edit-short-name"
                type="text"
                maxLength={40}
                value={editShortName}
                onChange={(e) => setEditShortName(e.target.value)}
                placeholder="Например: Айбек"
              />
            </FormField>

            <FormField label="Номер телефона">
              <PhoneInput value={editPhoneParts.parts} onChange={editPhoneParts.setParts} size="lg" />
            </FormField>

            <FormField
              label="Роль в системе CRM"
              htmlFor="employee-edit-role"
              hint={roles.find((r) => r.role_id === editRoleId)?.description || 'Права роли настраиваются во вкладке «Роли — Доступы»'}
            >
              <Select
                id="employee-edit-role"
                value={editRoleId}
                onChange={(e) => setEditRoleId(e.target.value)}
                className="font-semibold"
                size="lg"
                required
              >
                {roles.map((r) => (
                  <option key={r.role_id} value={r.role_id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            </FormField>

            <ColorPicker value={editColor} onChange={setEditColor} label="Цвет индикатора сотрудника" />

            <div className="pt-3 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-3">
              <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Анкета сотрудника</h4>
              <EmployeeProfileFields value={editProfile} onChange={setEditProfile} />
            </div>

            <label className="flex items-center justify-between p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700 cursor-pointer text-xs">
              <div>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Аккаунт включён</span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Отключённый сотрудник не может войти в CRM и скрыт из общего списка</span>
              </div>
              <input
                type="checkbox"
                checked={editIsActive}
                disabled={!canDeactivate}
                onChange={(e) => setEditIsActive(e.target.checked)}
                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer disabled:cursor-not-allowed"
              />
            </label>

            {/* ВСТРОЕННАЯ СЕКЦИЯ ПЕРСОНАЛЬНЫХ СТАВОК (МОТИВАЦИЯ) */}
            {canManageRates && (
            <div className="pt-4 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-3">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                  <Percent className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    Процентные ставки сотрудника (История мотивации)
                  </h4>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Индивидуальные ставки бонуса за подключение и сопровождение по расчетным месяцам
                  </p>
                </div>
              </div>

              {/* Добавление периода ставки */}
              <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/70 dark:border-zinc-700/70 space-y-2">
                <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Установить ставку на расчетный период
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <FormField label="Период" className="sm:col-span-4">
                    <Input type="month" value={newRatePeriod} onChange={(e) => setNewRatePeriod(e.target.value)} mono size="sm" />
                  </FormField>
                  <FormField label="Подключение %" className="sm:col-span-3">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={newConnPercent || ''}
                      onChange={(e) => setNewConnPercent(parseFloat(e.target.value) || 0)}
                      placeholder="50"
                      mono
                      size="sm"
                    />
                  </FormField>
                  <FormField label="Сопровождение %" className="sm:col-span-3">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={newMaintPercent || ''}
                      onChange={(e) => setNewMaintPercent(parseFloat(e.target.value) || 0)}
                      placeholder="10"
                      mono
                      size="sm"
                    />
                  </FormField>
                  <div className="sm:col-span-2">
                    <Button
                      size="sm"
                      fullWidth
                      className="bg-purple-600 hover:bg-purple-700 text-white"
                      loading={isAddingRate}
                      onClick={handleAddRatePeriod}
                      leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                    >
                      Ок
                    </Button>
                  </div>
                </div>
              </div>

              {/* Список периодов ставок */}
              <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                {isRatesLoading ? (
                  <div className="p-4 text-center text-xs text-zinc-500 dark:text-zinc-400">Загрузка истории ставок...</div>
                ) : employeeRates.length === 0 ? (
                  <div className="p-4 text-center text-xs text-zinc-500 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-800/40 rounded-xl border border-zinc-200/50 dark:border-zinc-800">
                    Индивидуальные ставки не заданы. Применяются базовые ставки системы (30% / 10%).
                  </div>
                ) : (
                  employeeRates.map((item) => (
                    <div
                      key={item.rate_id}
                      className="p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/60 dark:border-zinc-700/60 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-purple-500/10 text-purple-600 dark:text-purple-400 font-mono text-[11px] font-bold border border-purple-500/20">
                          {formatMonth(item.effective_from)}
                        </span>
                        <div className="flex items-center gap-2 font-mono">
                          <span className="text-zinc-800 dark:text-zinc-200">
                            Подкл: <b>{item.connection_percent}%</b>
                          </span>
                          <span className="text-zinc-500 dark:text-zinc-400">•</span>
                          <span className="text-zinc-800 dark:text-zinc-200">
                            Сопров: <b>{item.maintenance_percent}%</b>
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteRatePeriod(item.rate_id)}
                        className="w-6 h-6 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center justify-center transition-colors"
                        title="Удалить период ставки"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
            )}
          </div>
        </Modal>

        {/* 3. МОДАЛЬНОЕ ОКНО СБРОСА ПАРОЛЯ */}
        <Modal
          open={isPasswordModalOpen && Boolean(resetTargetEmployee)}
          onClose={closeResetPasswordModal}
          title={issuedPassword ? 'Пароль изменен' : 'Сброс пароля'}
          subtitle={resetTargetEmployee ? `@${resetTargetEmployee.login} (${resetTargetEmployee.full_name})` : undefined}
          icon={KeyRound}
          tone={issuedPassword ? 'success' : 'info'}
          size="sm"
          busy={isResetting}
          formId={issuedPassword ? undefined : RESET_FORM_ID}
          onSubmit={issuedPassword ? undefined : handleResetPasswordSubmit}
          closeOnOverlay={false}
          footer={
            issuedPassword ? (
              <>
                <Button variant="outline" onClick={closeResetPasswordModal}>
                  Готово
                </Button>
                <Button
                  variant="success"
                  onClick={copyIssuedCredentials}
                  leftIcon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                >
                  Скопировать данные входа
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={closeResetPasswordModal} disabled={isResetting}>
                  Отмена
                </Button>
                <Button type="submit" form={RESET_FORM_ID} variant="info" loading={isResetting}>
                  {isResetting ? 'Сброс...' : 'Сменить пароль'}
                </Button>
              </>
            )
          }
        >
          {issuedPassword && resetTargetEmployee ? (
            <div className="space-y-4">
              <ModalCallout tone="warning">
                Передайте данные сотруднику. После закрытия окна пароль больше не показывается — при утере его
                сбрасывают заново.
              </ModalCallout>
              <dl className="rounded-2xl border border-zinc-200/70 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-800/60 divide-y divide-zinc-200/70 dark:divide-zinc-800">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-xs text-zinc-500 dark:text-zinc-400">Логин</dt>
                  <dd className="text-sm font-mono font-semibold text-zinc-900 dark:text-zinc-100 select-all">
                    {resetTargetEmployee.login}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-xs text-zinc-500 dark:text-zinc-400">Пароль</dt>
                  <dd className="text-sm font-mono font-semibold text-zinc-900 dark:text-zinc-100 select-all break-all">
                    {issuedPassword}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="space-y-3">
              <FormField label="Новый пароль (от 6 символов)" required htmlFor="employee-reset-password">
                <div className="flex items-center gap-2">
                  <Input
                    id="employee-reset-password"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    minLength={6}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    className="font-mono"
                    size="lg"
                  />
                  <Button
                    variant="outline"
                    onClick={() => setResetNewPassword(generatePassword())}
                    disabled={isResetting}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    title="Сгенерировать новый пароль"
                  >
                    Другой
                  </Button>
                </div>
              </FormField>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Пароль сгенерирован автоматически, его можно заменить своим. После сохранения окно один раз покажет
                логин и пароль с кнопкой «Скопировать данные входа».
              </p>
            </div>
          )}
        </Modal>
      </div>
    </AppLayout>
  );
}
