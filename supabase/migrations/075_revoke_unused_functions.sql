-- ============================================================================
-- Миграция 075: закрытие неиспользуемых функций и триггеров для прямого вызова (пакет 3 «Защита»)
-- ============================================================================
-- 1. Функции, которые код CRM больше не вызывает, но вошедший сотрудник мог вызвать напрямую через REST:
--    get_leads_funnel_stats, get_sellers_kpi_stats, get_analytics_summary (замена — счетчики crm_*, 063)
--    и get_current_user_permissions. Работают от имени владельца, в обход RLS, и считают доступ
--    по прежним правилам ролей. Право вызова отзывается у всех ролей API, включая service_role.
-- 2. Триггерные функции и lead_events_actor (ее вызывает только триггер leads_log_event):
--    напрямую их вызывать незачем. Триггеры продолжают работать: право EXECUTE проверяется
--    при создании триггера, а не при срабатывании.
--
-- Функции не удаляются и данные не меняются. Миграция идемпотентна: отсутствующая функция пропускается.

DO $$
DECLARE
  fn regprocedure;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    to_regprocedure('public.get_leads_funnel_stats()'),
    to_regprocedure('public.get_sellers_kpi_stats()'),
    to_regprocedure('public.get_analytics_summary(timestamp with time zone, timestamp with time zone)'),
    to_regprocedure('public.get_current_user_permissions()')
  ]
  LOOP
    CONTINUE WHEN fn IS NULL;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format(
      'COMMENT ON FUNCTION %s IS %L',
      fn,
      'Устарела (миграция 075): не вызывается кодом CRM, право вызова отозвано у ролей API.'
    );
  END LOOP;

  FOR fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (
        p.prorettype IN ('trigger'::regtype, 'event_trigger'::regtype)
        OR p.oid = to_regprocedure('public.lead_events_actor()')
      )
      -- функции расширений не трогаем
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
