-- 066: единый движок начислений (пакет 7).
--
-- Раньше начисляли четыре разных кода: accrue_connection_bonuses_v2 (кнопка «Начисления»),
-- accrue_selected_connections («Начислить выбранным»), run_maintenance_billing (старый биллинг) и триггер
-- подтверждения. У них расходились суммы по умолчанию (500 / 300 / 2500 / 30%), подсчет месяцев
-- сопровождения и условия. Теперь все четыре вызывают одну функцию crm_accrue_connections.
--
-- Правила (решения заказчика):
--   2-а  Бонус и сопровождение — только при платном тарифе продавца: тариф есть в каталоге, это не
--        «Пробный тариф» и цена больше нуля. Неизвестный тариф — сумма 0, начисление ждет платного тарифа
--        (кнопка «Проверить бонусы за подключение» доначислит его позже).
--   8-а  Срок сопровождения — подряд идущие календарные месяцы от maintenance_month_start
--        (месяц N = start + N − 1). Начислять задним числом можно в пределах срока. Месяц, в котором
--        продавец неактивен в Sotka или без платного тарифа, сгорает: срок не продлевается.
--   7-а  Заблокированный (уволенный) сотрудник сопровождение не получает: его месяц делят оставшиеся
--        сопровождающие, иначе участники подключения, иначе текущий консультант продавца.
--   6.1-а Бонус — в месяце подтверждения (accrual_month ставит триггер 061).
--
-- Сумма: тариф продавца на дату подтверждения × ставка. Если тариф подключения совпадает с тарифом
-- продавца и сумма в подключении задана (в т.ч. правкой администратора) — берется она.
-- Функции только добавляются или заменяются (CREATE OR REPLACE), ничего не удаляется.

-- ---------------------------------------------------------------------------
-- 1. Месяцы «ГГГГ-ММ»
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_month_add(p_month text, p_n int)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_month ~ '^\d{4}-(0[1-9]|1[0-2])$'
      THEN to_char(to_date(p_month || '-01', 'YYYY-MM-DD') + make_interval(months => COALESCE(p_n, 0)), 'YYYY-MM')
  END;
$$;

-- Номер месяца b относительно a: a → 0, следующий → 1
CREATE OR REPLACE FUNCTION public.crm_month_diff(p_from text, p_to text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from ~ '^\d{4}-(0[1-9]|1[0-2])$' AND p_to ~ '^\d{4}-(0[1-9]|1[0-2])$'
      THEN (split_part(p_to, '-', 1)::int - split_part(p_from, '-', 1)::int) * 12
         + (split_part(p_to, '-', 2)::int - split_part(p_from, '-', 2)::int)
  END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Платный тариф (2-а)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_plan_is_paid(p_plan_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT p.plan_name !~* 'пробн'
       AND p.plan_id !~* 'пробн'
       AND COALESCE(p.price, 0) > 0
    FROM public.plans p
    WHERE p.plan_id = p_plan_id
  ), false);
$$;

-- ---------------------------------------------------------------------------
-- 3. Суммы подключения: бонус и сопровождение за месяц
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_connection_rates(p_connection_id uuid)
RETURNS TABLE (
  paid_plan boolean,
  plan_id text,
  plan_price numeric,
  connection_fee numeric,
  maintenance_fee numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_conn RECORD;
  v_plan text;
  v_date date;
  v_price numeric;
  v_same boolean;
  v_conn_pct numeric;
  v_maint_pct numeric;
BEGIN
  SELECT c.*, s.plan_id AS seller_plan
  INTO v_conn
  FROM public.connections c
  LEFT JOIN public.sellers s ON s.seller_phone = c.seller_phone
  WHERE c.connection_id = p_connection_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_plan := v_conn.seller_plan;
  IF v_plan IS NULL OR NOT public.crm_plan_is_paid(v_plan) THEN
    RETURN QUERY SELECT false, v_plan, 0::numeric, 0::numeric, 0::numeric;
    RETURN;
  END IF;

  v_date := COALESCE((v_conn.confirmed_at AT TIME ZONE 'Asia/Bishkek')::date, public.bishkek_today());
  v_price := COALESCE(public.get_plan_price_on_date(v_plan, v_date), 0);
  v_same := v_conn.plan_id IS NOT DISTINCT FROM v_plan;

  SELECT r.connection_percent, r.maintenance_percent
  INTO v_conn_pct, v_maint_pct
  FROM public.get_employee_rate_on_month(v_conn.manager_id, to_char(v_date, 'YYYY-MM')) r;

  v_conn_pct := COALESCE(NULLIF(v_conn.connection_fee_percent, 0), NULLIF(v_conn_pct, 0), 30);
  v_maint_pct := COALESCE(NULLIF(v_maint_pct, 0), 10);

  RETURN QUERY SELECT
    true,
    v_plan,
    v_price,
    CASE
      WHEN v_same AND COALESCE(NULLIF(v_conn.connection_fee_amount, 0), NULLIF(v_conn.connection_fee, 0), 0) > 0
        THEN COALESCE(NULLIF(v_conn.connection_fee_amount, 0), v_conn.connection_fee)
      ELSE round(v_price * v_conn_pct / 100, 2)
    END,
    CASE
      WHEN v_same AND COALESCE(v_conn.maintenance_fee_monthly, 0) > 0 THEN v_conn.maintenance_fee_monthly
      ELSE round(v_price * v_maint_pct / 100, 2)
    END;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Кто сопровождает месяц (7-а): только активные сотрудники
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_maintenance_staff(p_connection_id uuid, p_month_index int, p_fallback uuid)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  -- Назначенные на месяц (или все участники, если назначений нет)
  v_ids := ARRAY(
    SELECT x.id
    FROM unnest(public.connection_maintenance_managers(p_connection_id, p_month_index)) WITH ORDINALITY AS x(id, ord)
    JOIN public.users u ON u.user_id = x.id AND u.is_active
    ORDER BY x.ord
  );
  IF cardinality(v_ids) > 0 THEN
    RETURN v_ids;
  END IF;

  -- Назначенные заблокированы: месяц делят активные участники подключения
  v_ids := ARRAY(
    SELECT x.id
    FROM unnest(public.connection_participants_of(p_connection_id)) WITH ORDINALITY AS x(id, ord)
    JOIN public.users u ON u.user_id = x.id AND u.is_active
    ORDER BY x.ord
  );
  IF cardinality(v_ids) > 0 THEN
    RETURN v_ids;
  END IF;

  -- Иначе — текущий консультант продавца
  IF p_fallback IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE user_id = p_fallback AND is_active) THEN
    RETURN ARRAY[p_fallback];
  END IF;
  RETURN '{}'::uuid[];
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Единый движок
-- ---------------------------------------------------------------------------
-- p_connection_ids NULL — все подтвержденные подключения; массив — только эти.
-- p_mode: all | connection_only | maintenance_only (connection / maintenance — синонимы).
-- p_month — расчетный месяц сопровождения; бонус за подключение всегда в месяце подтверждения.
CREATE OR REPLACE FUNCTION public.crm_accrue_connections(
  p_connection_ids uuid[],
  p_mode text DEFAULT 'all',
  p_month text DEFAULT NULL,
  p_actor uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode text;
  v_month text;
  v_conn RECORD;
  v_rates RECORD;
  v_store text;
  v_users uuid[];
  v_n int;
  v_i int;
  v_share numeric(12, 2);
  v_label text;
  v_conn_month text;
  v_start text;
  v_limit int;
  v_idx int;
  v_accrued int;
  v_has_bonus boolean;
  v_conn_created int := 0;
  v_conn_waiting int := 0;
  v_conn_order int := 0;
  v_maint_created int := 0;
  v_maint_same_month int := 0;
  v_maint_wait_bonus int := 0;
  v_maint_inactive int := 0;
  v_maint_no_staff int := 0;
BEGIN
  v_mode := lower(COALESCE(NULLIF(p_mode, ''), 'all'));
  IF v_mode = 'connection' THEN v_mode := 'connection_only'; END IF;
  IF v_mode = 'maintenance' THEN v_mode := 'maintenance_only'; END IF;
  IF v_mode NOT IN ('all', 'connection_only', 'maintenance_only') THEN
    RAISE EXCEPTION 'Неизвестный режим начисления: %', p_mode USING ERRCODE = '22023';
  END IF;

  v_month := COALESCE(NULLIF(p_month, ''), public.bishkek_month(now()));
  IF v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Неверный расчетный месяц: ожидается ГГГГ-ММ' USING ERRCODE = '22023';
  END IF;

  FOR v_conn IN
    SELECT
      c.*,
      s.is_active AS seller_active,
      s.store AS s_store,
      s.seller_name AS s_name,
      s.manager_id AS seller_manager
    FROM public.connections c
    LEFT JOIN public.sellers s ON s.seller_phone = c.seller_phone
    WHERE (p_connection_ids IS NULL OR c.connection_id = ANY(p_connection_ids) OR c.id = ANY(p_connection_ids))
      AND c.manager_id IS NOT NULL
      AND c.confirmation_status = 'confirmed'
      AND COALESCE(c.status, '') NOT IN ('отменен', 'отменён')
      AND COALESCE(c.client_status::text, '') <> 'отменен'
    ORDER BY c.connection_id
  LOOP
    v_store := COALESCE(NULLIF(v_conn.s_store, ''), NULLIF(v_conn.store, ''), NULLIF(v_conn.seller_name, ''),
                        NULLIF(v_conn.s_name, ''), 'контрагент');
    SELECT * INTO v_rates FROM public.crm_connection_rates(v_conn.connection_id);

    v_has_bonus := EXISTS (
      SELECT 1 FROM public.employee_payouts
      WHERE connection_id = v_conn.connection_id AND operation_type = 'accrual_connection'
    );

    -- 1. Бонус за подключение — доли участникам, в месяце подтверждения
    IF v_mode IN ('all', 'connection_only') AND NOT v_has_bonus THEN
      v_conn_month := COALESCE(NULLIF(v_conn.accrual_month, ''), v_month);
      IF NOT COALESCE(v_rates.paid_plan, false) OR COALESCE(v_rates.connection_fee, 0) <= 0
         OR v_conn.seller_active IS FALSE THEN
        v_conn_waiting := v_conn_waiting + 1;
      ELSIF public.payroll_connection_order_error('accrual_connection', v_conn_month, v_conn.seller_phone, v_conn.connection_id) IS NOT NULL THEN
        v_conn_order := v_conn_order + 1;
      ELSE
        v_users := public.connection_participants_of(v_conn.connection_id);
        v_n := COALESCE(cardinality(v_users), 0);
        IF v_n = 0 THEN v_users := ARRAY[v_conn.manager_id]; v_n := 1; END IF;
        FOR v_i IN 1..v_n LOOP
          v_share := public.connection_split_amount(v_rates.connection_fee, v_n, v_i);
          v_label := 'Бонус за подключение: ' || v_store
            || CASE WHEN v_n > 1 THEN ' (доля ' || v_i || '/' || v_n || ')' ELSE '' END;
          INSERT INTO public.employee_payouts (
            user_id, employee_id, connection_id, seller_phone, seller_id,
            operation_sign, operation_type, payout_category, payment_method, amount,
            settlement_month, accrual_month, actual_date, payout_date, status,
            note, comment, created_by
          ) VALUES (
            v_users[v_i], v_users[v_i], v_conn.connection_id, v_conn.seller_phone, v_conn.seller_phone,
            '+', 'accrual_connection', 'бонус', 'система', v_share,
            v_conn_month, v_conn_month, public.bishkek_today(), public.bishkek_today(), 'completed',
            v_label, v_label, COALESCE(p_actor, v_conn.confirmed_by, v_conn.manager_id)
          );
        END LOOP;

        -- Фактический тариф и сумма — в карточке подключения
        UPDATE public.connections
        SET plan_id = v_rates.plan_id,
            plan_price = v_rates.plan_price,
            connection_fee = v_rates.connection_fee,
            connection_fee_amount = v_rates.connection_fee
        WHERE connection_id = v_conn.connection_id
          AND (plan_id IS DISTINCT FROM v_rates.plan_id
               OR plan_price IS DISTINCT FROM v_rates.plan_price
               OR connection_fee IS DISTINCT FROM v_rates.connection_fee
               OR connection_fee_amount IS DISTINCT FROM v_rates.connection_fee);

        v_has_bonus := true;
        v_conn_created := v_conn_created + 1;
      END IF;
    END IF;

    -- 2. Сопровождение за месяц — доли сопровождающим месяца (8-а: месяц N = start + N − 1)
    IF v_mode IN ('all', 'maintenance_only') THEN
      v_start := COALESCE(NULLIF(v_conn.maintenance_month_start, ''), public.crm_month_add(v_conn.accrual_month, 1));
      v_limit := GREATEST(COALESCE(v_conn.maintenance_months_total, v_conn.maintenance_months_limit, 2), 0);
      v_idx := public.crm_month_diff(v_start, v_month) + 1;

      IF v_idx IS NULL OR v_idx < 1 OR v_idx > v_limit OR COALESCE(v_conn.status, '') = 'расторгнут' THEN
        -- до начала или после срока сопровождения, договор расторгнут
        NULL;
      ELSIF EXISTS (
        SELECT 1 FROM public.employee_payouts
        WHERE connection_id = v_conn.connection_id
          AND operation_type = 'accrual_maintenance'
          AND COALESCE(NULLIF(settlement_month, ''), accrual_month) = v_month
      ) THEN
        -- месяц уже начислен
        NULL;
      ELSIF v_conn.seller_active IS FALSE OR NOT COALESCE(v_rates.paid_plan, false)
            OR COALESCE(v_rates.maintenance_fee, 0) <= 0 THEN
        -- продавец неактивен или без платного тарифа: месяц сгорает
        v_maint_inactive := v_maint_inactive + 1;
      ELSIF NOT v_has_bonus THEN
        v_maint_wait_bonus := v_maint_wait_bonus + 1;
      ELSIF public.payroll_connection_order_error('accrual_maintenance', v_month, v_conn.seller_phone, v_conn.connection_id) IS NOT NULL THEN
        v_maint_same_month := v_maint_same_month + 1;
      ELSE
        v_users := public.crm_maintenance_staff(v_conn.connection_id, v_idx, v_conn.seller_manager);
        v_n := COALESCE(cardinality(v_users), 0);
        IF v_n = 0 THEN
          v_maint_no_staff := v_maint_no_staff + 1;
        ELSE
          FOR v_i IN 1..v_n LOOP
            v_share := public.connection_split_amount(v_rates.maintenance_fee, v_n, v_i);
            v_label := 'Бонус за сопровождение ' || v_idx || ' мес. (' || v_month || '): ' || v_store
              || CASE WHEN v_n > 1 THEN ' (доля ' || v_i || '/' || v_n || ')' ELSE '' END;
            INSERT INTO public.employee_payouts (
              user_id, employee_id, connection_id, seller_phone, seller_id,
              operation_sign, operation_type, payout_category, payment_method, amount,
              settlement_month, accrual_month, actual_date, payout_date, status,
              note, comment, created_by
            ) VALUES (
              v_users[v_i], v_users[v_i], v_conn.connection_id, v_conn.seller_phone, v_conn.seller_phone,
              '+', 'accrual_maintenance', 'бонус', 'система', v_share,
              v_month, v_month, public.bishkek_today(), public.bishkek_today(), 'completed',
              v_label, v_label, COALESCE(p_actor, v_users[v_i])
            );
            PERFORM public.connection_maintenance_mark_accrued(v_conn.connection_id, v_idx, v_month, v_users[v_i]);
          END LOOP;

          SELECT count(DISTINCT COALESCE(NULLIF(settlement_month, ''), accrual_month))
          INTO v_accrued
          FROM public.employee_payouts
          WHERE connection_id = v_conn.connection_id AND operation_type = 'accrual_maintenance';

          UPDATE public.connections
          SET maintenance_months_accrued = v_accrued,
              maintenance_fee_monthly = COALESCE(NULLIF(maintenance_fee_monthly, 0), v_rates.maintenance_fee),
              status = CASE WHEN v_idx >= v_limit OR v_accrued >= v_limit THEN 'готов' ELSE 'сопровождение' END,
              client_status = (CASE WHEN v_idx >= v_limit OR v_accrued >= v_limit THEN 'готов' ELSE 'сопровождение' END)::public.client_lifecycle_status
          WHERE connection_id = v_conn.connection_id;

          v_maint_created := v_maint_created + 1;
        END IF;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'mode', v_mode,
    'settlement_month', v_month,
    'connection_bonuses_created', v_conn_created,
    'maintenance_bonuses_created', v_maint_created,
    'total_created', v_conn_created + v_maint_created,
    'connection_waiting_paid_plan', v_conn_waiting,
    'connection_order_blocked', v_conn_order,
    'maintenance_skipped_same_month', v_maint_same_month,
    'maintenance_waiting_bonus', v_maint_wait_bonus,
    'maintenance_inactive_burned', v_maint_inactive,
    'maintenance_no_staff', v_maint_no_staff
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Прежние точки входа — обертки над движком (сигнатуры и ответы совместимы)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accrue_connection_bonuses_v2(
  p_mode character varying DEFAULT 'all'::character varying,
  p_settlement_month character varying DEFAULT NULL::character varying
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- Старый порядок аргументов (месяц, режим) поддерживается
  IF p_mode ~ '^\d{4}-\d{2}$' THEN
    RETURN public.crm_accrue_connections(NULL, COALESCE(p_settlement_month, 'all'), p_mode, NULL);
  END IF;
  RETURN public.crm_accrue_connections(NULL, p_mode, p_settlement_month, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.accrue_selected_connections(
  p_connection_ids uuid[],
  p_mode character varying DEFAULT 'all'::character varying,
  p_settlement_month character varying DEFAULT NULL::character varying
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- Пустой выбор — ничего (а не все подключения)
  IF p_connection_ids IS NULL OR cardinality(p_connection_ids) = 0 THEN
    RETURN public.crm_accrue_connections(ARRAY[]::uuid[], p_mode, p_settlement_month, NULL);
  END IF;
  RETURN public.crm_accrue_connections(p_connection_ids, p_mode, p_settlement_month, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.run_maintenance_billing(p_billing_month character varying DEFAULT NULL::character varying)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_res jsonb;
  v_created int;
  v_skipped int;
BEGIN
  v_res := public.crm_accrue_connections(NULL, 'maintenance_only', p_billing_month, NULL);
  v_created := COALESCE((v_res->>'maintenance_bonuses_created')::int, 0);
  v_skipped := COALESCE((v_res->>'maintenance_skipped_same_month')::int, 0);
  RETURN v_res || jsonb_build_object(
    'billing_month', v_res->>'settlement_month',
    'generated_accruals', v_created,
    'skipped_before_connection', v_skipped,
    'message', 'Сформировано начислений сопровождения: ' || v_created
  );
END;
$$;

-- Триггер подтверждения: бонус создает тот же движок (только это подключение, только бонус)
CREATE OR REPLACE FUNCTION public.fn_connection_auto_accrual()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.manager_id IS NULL OR COALESCE(NEW.confirmation_status, 'confirmed') <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  -- Повторное срабатывание только при смене основного участника, статуса или подтверждения
  IF TG_OP = 'UPDATE'
     AND NEW.manager_id IS NOT DISTINCT FROM OLD.manager_id
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.confirmation_status IS NOT DISTINCT FROM OLD.confirmation_status THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.employee_payouts
    WHERE connection_id = NEW.connection_id AND operation_type = 'accrual_connection'
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM public.crm_accrue_connections(
    ARRAY[NEW.connection_id],
    'connection_only',
    COALESCE(NULLIF(NEW.accrual_month, ''), public.bishkek_month(now())),
    COALESCE(NEW.confirmed_by, NEW.assigned_by, NEW.manager_id)
  );
  RETURN NEW;
END;
$$;

-- Уведомление о подтверждении: сумма тем же расчетом; без платного тарифа — «начислится позже»;
-- номер без двойного «+»
CREATE OR REPLACE FUNCTION public.trg_telegram_on_connection()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_plan TEXT;
  v_fee NUMERIC(12, 2);
  v_confirmer_name TEXT;
  v_body TEXT;
  v_users UUID[];
  v_n INT;
  v_i INT;
  v_share NUMERIC(12, 2);
  v_accrued BOOLEAN;
  v_confirmation_changed BOOLEAN := FALSE;
  v_manager_changed BOOLEAN := FALSE;
  v_paid_plan BOOLEAN := TRUE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_confirmation_changed := NEW.confirmation_status IS DISTINCT FROM OLD.confirmation_status;
    v_manager_changed := NEW.manager_id IS DISTINCT FROM OLD.manager_id;
    IF NOT v_confirmation_changed AND NOT v_manager_changed THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.manager_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Ожидает подтверждения: участников не беспокоим, администраторам запрос формирует сервер
  IF NEW.confirmation_status = 'pending' THEN
    RETURN NEW;
  END IF;

  SELECT plan_name INTO v_plan FROM public.plans WHERE plan_id = NEW.plan_id;
  -- Сумма — тем же расчетом, что и начисление (066); без платного тарифа бонус ждет (2-а)
  SELECT r.paid_plan, r.connection_fee INTO v_paid_plan, v_fee
  FROM public.crm_connection_rates(NEW.connection_id) r;
  v_paid_plan := COALESCE(v_paid_plan, false);
  v_fee := COALESCE(v_fee, 0);

  v_body := 'Продавец: ' || COALESCE(NULLIF(NEW.seller_name, ''), '—')
    || E'\nТелефон: +' || ltrim(NEW.seller_phone, '+')
    || E'\nМагазин: ' || COALESCE(NULLIF(NEW.store, ''), '—')
    || CASE WHEN v_plan IS NOT NULL THEN E'\nТариф: ' || v_plan ELSE '' END;

  v_users := public.connection_participants_of(NEW.connection_id);
  v_n := COALESCE(cardinality(v_users), 0);
  IF v_n = 0 THEN
    v_users := ARRAY[NEW.manager_id];
    v_n := 1;
  END IF;

  -- Отклонение: всем участникам с причиной
  IF TG_OP = 'UPDATE' AND v_confirmation_changed AND NEW.confirmation_status = 'rejected' THEN
    FOR v_i IN 1..v_n LOOP
      PERFORM public.telegram_enqueue(
        v_users[v_i], 'connections', 'Подключение отклонено',
        v_body || CASE WHEN COALESCE(NEW.rejection_reason, '') <> '' THEN E'\nПричина: ' || left(NEW.rejection_reason, 300) ELSE '' END
      );
    END LOOP;
    RETURN NEW;
  END IF;

  IF NEW.confirmation_status <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  -- Смена основного по уже подтвержденному подключению: уведомляется только новый основной
  IF TG_OP = 'UPDATE' AND NOT v_confirmation_changed AND v_manager_changed THEN
    v_users := ARRAY[NEW.manager_id];
    v_n := 1;
  END IF;

  IF NEW.confirmed_by IS NOT NULL THEN
    SELECT full_name INTO v_confirmer_name FROM public.users WHERE user_id = NEW.confirmed_by;
  END IF;

  -- Подтверждено: каждому участнику его доля — начисленная (проводка создана триггером начисления)
  -- или расчетная, если проводки еще нет
  FOR v_i IN 1..v_n LOOP
    SELECT COALESCE(SUM(amount), 0) INTO v_share
    FROM public.employee_payouts
    WHERE connection_id = NEW.connection_id
      AND operation_type = 'accrual_connection'
      AND operation_sign = '+'
      AND COALESCE(employee_id, user_id) = v_users[v_i];
    v_accrued := COALESCE(v_share, 0) > 0;
    IF NOT v_accrued THEN
      v_share := public.connection_split_amount(v_fee, v_n, v_i);
    END IF;

    PERFORM public.telegram_enqueue(
      v_users[v_i],
      'connections',
      'Подключение подтверждено',
      v_body
        || CASE
             WHEN NOT v_accrued AND (NOT v_paid_plan OR v_fee <= 0)
               THEN E'\nБонус за подключение начислится, когда у продавца будет платный тариф'
             ELSE
               CASE WHEN v_accrued THEN E'\nНачислено: +' ELSE E'\nК начислению: +' END
               || public.telegram_format_amount(v_share) || ' сом'
               || CASE WHEN v_n > 1 THEN ' (ваша доля 1/' || v_n || ' от ' || public.telegram_format_amount(v_fee) || ' сом)' ELSE '' END
           END
        || E'\nМесяц начисления: ' || COALESCE(NEW.accrual_month, '—')
        || CASE WHEN v_confirmer_name IS NOT NULL AND NEW.confirmed_by <> v_users[v_i] THEN E'\nПодтвердил: ' || v_confirmer_name ELSE '' END
    );
  END LOOP;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Права: только сервер (сервисный ключ)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.crm_plan_is_paid(text)',
    'public.crm_connection_rates(uuid)',
    'public.crm_maintenance_staff(uuid, int, uuid)',
    'public.crm_accrue_connections(uuid[], text, text, uuid)',
    'public.accrue_connection_bonuses_v2(character varying, character varying)',
    'public.accrue_selected_connections(uuid[], character varying, character varying)',
    'public.run_maintenance_billing(character varying)'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
