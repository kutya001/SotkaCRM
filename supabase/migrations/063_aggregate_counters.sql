-- 063: Верные цифры — счетчики считаются в базе одним запросом.
--
-- Раньше главная, вкладки лидов, аналитика, профиль и месяцы выплат выбирали строки через PostgREST
-- и считали их в Node. PostgREST отдает не больше 1000 строк за запрос, поэтому с ростом базы цифры
-- молча занижались. Здесь — агрегаты в SQL.
--
-- Функции вызывает только сервер сервисным ключом ПОСЛЕ проверки прав в коде: область видимости
-- передается параметром (NULL — все записи). Поэтому функции с правами вызывающего (SECURITY INVOKER,
-- service_role обходит RLS), а EXECUTE выдан только service_role.
-- Сутки, неделя (с понедельника) и месяц — по Бишкеку.

-- ---------------------------------------------------------------------------
-- 1. Лиды: по статусам, «На сегодня», созданные за день/неделю/месяц, причины отмены
--    p_scope: 'any' — назначенные сотруднику или созданные им (как реестр лидов),
--             'assigned' — назначенные, 'created' — созданные.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_lead_counts(
  p_user_id uuid DEFAULT NULL,
  p_scope text DEFAULT 'any',
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH bounds AS (
    SELECT
      (date_trunc('day', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') AS day_start,
      (date_trunc('week', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') AS week_start,
      (date_trunc('month', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') AS month_start
  ),
  l AS (
    SELECT
      ld.status::text AS status,
      ld.meeting_at,
      ld.next_contact_at,
      ld.postponed_until,
      ld.trial_until,
      ld.cancel_reason_code,
      ld.created_at
    FROM public.leads ld
    WHERE (
        p_user_id IS NULL
        OR (p_scope = 'assigned' AND ld.assigned_to = p_user_id)
        OR (p_scope = 'created' AND ld.created_by = p_user_id)
        OR (COALESCE(p_scope, 'any') NOT IN ('assigned', 'created')
            AND (ld.assigned_to = p_user_id OR ld.created_by = p_user_id))
      )
      AND (p_from IS NULL OR ld.created_at >= p_from)
      AND (p_to IS NULL OR ld.created_at <= p_to)
  ),
  by_status AS (
    SELECT status, count(*)::int AS n FROM l GROUP BY status
  ),
  reasons AS (
    SELECT COALESCE(NULLIF(cancel_reason_code, ''), 'unknown') AS code, count(*)::int AS n
    FROM l
    WHERE status = 'Отмена'
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM l),
    'by_status', COALESCE((SELECT jsonb_object_agg(status, n) FROM by_status), '{}'::jsonb),
    'callback_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Перезвонить' AND l.next_contact_at < b.day_start + interval '1 day'
    ),
    'meetings_today', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Встреча' AND l.meeting_at >= b.day_start AND l.meeting_at < b.day_start + interval '1 day'
    ),
    'postponed_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Отложен' AND l.postponed_until < b.day_start + interval '1 day'
    ),
    'trial_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Пробный период' AND l.trial_until < b.day_start + interval '1 day'
    ),
    'created_today', (SELECT count(*) FROM l, bounds b WHERE l.created_at >= b.day_start),
    'created_week', (SELECT count(*) FROM l, bounds b WHERE l.created_at >= b.week_start),
    'created_month', (SELECT count(*) FROM l, bounds b WHERE l.created_at >= b.month_start),
    'cancel_reasons', COALESCE((SELECT jsonb_object_agg(code, n) FROM reasons), '{}'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. Лиды «сотрудник × статус» (сводка на главной, рейтинг в аналитике).
--    jsonb-массив, а не набор строк: на наборы действует потолок 1000 строк PostgREST.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_lead_matrix()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('assigned_to', m.assigned_to, 'status', m.status, 'count', m.n)),
    '[]'::jsonb
  )
  FROM (
    SELECT ld.assigned_to, ld.status::text AS status, count(*)::int AS n
    FROM public.leads ld
    GROUP BY ld.assigned_to, ld.status
  ) m;
$$;

-- ---------------------------------------------------------------------------
-- 3. Продавцы
--    p_scope: 'registry' — как реестр без «sellers.view_all»: свои и свободные одобренные;
--             'own' — только свои (manager_id).
--    «Активные» — активные в Sotka и не удаленные из источника.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_seller_counts(
  p_user_id uuid DEFAULT NULL,
  p_scope text DEFAULT 'registry'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'total', count(*),
    'active', count(*) FILTER (WHERE s.is_active AND NOT COALESCE(s.is_deleted_from_source, false)),
    'pending_moderation', count(*) FILTER (WHERE s.moderation = 'pending'),
    'assigned', count(*) FILTER (WHERE s.manager_id IS NOT NULL),
    'total_balance', COALESCE(sum(s.balance), 0)
  )
  FROM public.sellers s
  WHERE p_user_id IS NULL
     OR s.manager_id = p_user_id
     OR (COALESCE(p_scope, 'registry') <> 'own' AND s.manager_id IS NULL AND s.moderation = 'approved');
$$;

-- ---------------------------------------------------------------------------
-- 4. Подключения: сотрудник — основной участник (manager_id) или участник (connection_participants)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_connection_counts(p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'confirmed', count(*) FILTER (WHERE c.confirmation_status = 'confirmed'),
    'pending', count(*) FILTER (WHERE c.confirmation_status = 'pending'),
    'active_clients', count(*) FILTER (
      WHERE c.confirmation_status <> 'rejected'
        AND c.client_status::text IN ('подключен', 'сопровождение')
    )
  )
  FROM public.connections c
  WHERE p_user_id IS NULL
     OR c.manager_id = p_user_id
     OR EXISTS (
       SELECT 1 FROM public.connection_participants cp
       WHERE cp.connection_id = c.connection_id AND cp.user_id = p_user_id
     );
$$;

-- ---------------------------------------------------------------------------
-- 5. Операции по ЗП за расчетный месяц (правила вида операции — lib/payroll/classify.ts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_salary_month_totals(
  p_month text,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH ops AS (
    SELECT
      COALESCE(ep.amount, 0) AS amount,
      ep.operation_type,
      ep.payout_category::text AS category,
      CASE
        WHEN ep.operation_type IN ('salary_base', 'bonus_other', 'accrual_connection', 'accrual_maintenance') THEN 'accrual'
        WHEN ep.operation_type IN ('deduction', 'fine') THEN 'deduction'
        WHEN ep.operation_type IN ('payout', 'advance') THEN 'payout'
        WHEN ep.payout_category::text IN ('бонус', 'прочие начисления') THEN 'accrual'
        WHEN ep.payout_category::text = 'удержание' THEN 'deduction'
        WHEN ep.payout_category::text IN ('аванс', 'выплата зп') THEN 'payout'
        WHEN ep.operation_sign = '+' THEN 'accrual'
        ELSE 'payout'
      END AS kind
    FROM public.employee_payouts ep
    WHERE COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) = p_month
      AND (p_user_id IS NULL OR ep.user_id = p_user_id OR ep.employee_id = p_user_id)
  )
  SELECT jsonb_build_object(
    'accrued', COALESCE(sum(amount) FILTER (WHERE kind = 'accrual'), 0),
    'deducted', COALESCE(sum(amount) FILTER (WHERE kind = 'deduction'), 0),
    'paid', COALESCE(sum(amount) FILTER (WHERE kind = 'payout'), 0),
    'advances', COALESCE(sum(amount) FILTER (
      WHERE kind = 'payout' AND (operation_type = 'advance' OR category = 'аванс')
    ), 0),
    'accrued_connection', COALESCE(sum(amount) FILTER (WHERE kind = 'accrual' AND operation_type = 'accrual_connection'), 0),
    'accrued_maintenance', COALESCE(sum(amount) FILTER (WHERE kind = 'accrual' AND operation_type = 'accrual_maintenance'), 0),
    'count', count(*)
  )
  FROM ops;
$$;

-- ---------------------------------------------------------------------------
-- 6. Расчетные месяцы операций по ЗП (выбор месяца в «Операциях по ЗП»), от новых к старым
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_salary_months(p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(m.month ORDER BY m.month DESC), '[]'::jsonb)
  FROM (
    SELECT DISTINCT COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) AS month
    FROM public.employee_payouts ep
    WHERE (p_user_id IS NULL OR ep.user_id = p_user_id OR ep.employee_id = p_user_id)
      AND COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) IS NOT NULL
  ) m;
$$;

-- ---------------------------------------------------------------------------
-- 7. Факт по планам подключений (решение 6.2-а):
--    подтвержденные подключения по дате подтверждения (по Бишкеку) внутри [начало, конец);
--    персональный план — подключение засчитывается целиком каждому участнику
--    (основному и участникам), общий план — число подключений без повторов.
--    p_plans: [{ "plan_id": uuid, "user_id": uuid | null, "period_start": "ГГГГ-ММ-ДД", "period_end": "ГГГГ-ММ-ДД" }]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_plan_facts(p_plans jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_object_agg(p.plan_id::text, (
    SELECT count(*)
    FROM public.connections c
    WHERE c.confirmation_status = 'confirmed'
      AND COALESCE(c.confirmed_at, c.assigned_at) >= (p.period_start::timestamp AT TIME ZONE 'Asia/Bishkek')
      AND COALESCE(c.confirmed_at, c.assigned_at) < (p.period_end::timestamp AT TIME ZONE 'Asia/Bishkek')
      AND (
        p.user_id IS NULL
        OR c.manager_id = p.user_id
        OR EXISTS (
          SELECT 1 FROM public.connection_participants cp
          WHERE cp.connection_id = c.connection_id AND cp.user_id = p.user_id
        )
      )
  )), '{}'::jsonb)
  FROM jsonb_to_recordset(COALESCE(p_plans, '[]'::jsonb))
    AS p(plan_id uuid, user_id uuid, period_start date, period_end date);
$$;

-- Подтвержденные подключения по дате подтверждения (факт по планам)
CREATE INDEX IF NOT EXISTS idx_connections_confirmed_at
  ON public.connections (confirmed_at)
  WHERE confirmation_status = 'confirmed';

-- ---------------------------------------------------------------------------
-- Права: только сервер (service_role). Supabase по умолчанию выдает EXECUTE anon и authenticated.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.crm_lead_counts(uuid, text, timestamptz, timestamptz)',
    'public.crm_lead_matrix()',
    'public.crm_seller_counts(uuid, text)',
    'public.crm_connection_counts(uuid)',
    'public.crm_salary_month_totals(text, uuid)',
    'public.crm_salary_months(uuid)',
    'public.crm_plan_facts(jsonb)'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
