-- 062: права и безопасность (пакет 2).
--
-- 1. Базовый профиль «admin» (users.role = 'admin') открывает в RLS все данные в обход прав роли,
--    поэтому он допустим только у роли с полным доступом (roles.is_admin). Проверка в коде —
--    ADMIN_BASE_ROLE_LOCKED в /api/v1/roles; здесь — страховка на уровне базы.
-- 2. Журнал ЗП и начисления по подключениям меняет только администратор: учредитель (supervisor)
--    видит их, но не пишет напрямую (раньше политики ALL пускали admin и supervisor).
-- 3. Таблица users: сотрудникам (authenticated) напрямую доступны только открытые колонки —
--    имя, логин, роль, цвет, активность. Телефон, адрес, координаты, ИНН, дата рождения, пол,
--    «о себе» и привязка Telegram читаются только сервером (service_role) после проверки прав.
--    Чтения через сессию (requireAuth, вход, middleware, запасной путь AuthProvider, политика
--    sellers_select_policy) берут только открытые колонки.
--
-- Миграция идемпотентна: повторный запуск ничего не ломает.

-- 1. Базовый профиль «admin» — только у роли с полным доступом
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'roles_admin_base_requires_full_access'
      AND conrelid = 'public.roles'::regclass
  ) THEN
    ALTER TABLE public.roles
      ADD CONSTRAINT roles_admin_base_requires_full_access
      CHECK (base_role <> 'admin'::public.user_role OR is_admin);
  END IF;
END $$;

-- 2. Деньги меняет только администратор (чтение учредителю остается в *_select_policy)
DROP POLICY IF EXISTS employee_payouts_modify_policy ON public.employee_payouts;
CREATE POLICY employee_payouts_modify_policy ON public.employee_payouts
  FOR ALL TO authenticated
  USING ((SELECT public.get_current_user_role()) = 'admin'::public.user_role)
  WITH CHECK ((SELECT public.get_current_user_role()) = 'admin'::public.user_role);

DROP POLICY IF EXISTS conn_accruals_modify_policy ON public.connection_accruals;
CREATE POLICY conn_accruals_modify_policy ON public.connection_accruals
  FOR ALL TO authenticated
  USING ((SELECT public.get_current_user_role()) = 'admin'::public.user_role)
  WITH CHECK ((SELECT public.get_current_user_role()) = 'admin'::public.user_role);

-- 3. users: только открытые колонки для сотрудников, ничего — для анонимов
REVOKE SELECT ON public.users FROM anon, authenticated;
GRANT SELECT (
  user_id,
  auth_id,
  login,
  full_name,
  short_name,
  role,
  role_id,
  is_active,
  color,
  created_at,
  last_active_at
) ON public.users TO authenticated;

NOTIFY pgrst, 'reload schema';
