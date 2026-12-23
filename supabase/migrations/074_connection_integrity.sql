-- 074: целостность подключений.
-- 1. У продавца — не больше одного подключения (уникальный индекс).
-- 2. Операции с подключениями — одной транзакцией: создание вместе с привязкой лида, состав и сопровождение,
--    передача, отклонение, удаление, отвязка лида, пересчет задним числом. Сбой на любом шаге отменяет все.
-- Права и правила проверяет сервер (lib/services/connections.ts, lead-linking.ts); функции блокируют строки,
-- повторяют проверки, которые могли устареть, и пишут. Порядок блокировок: лид → продавец → подключение.
-- Отказ — исключение P0001, код для сервера — в HINT.

-- ---------------------------------------------------------------------------
-- 1. Одно подключение на продавца
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_connections_seller_phone ON public.connections (seller_phone);

-- ---------------------------------------------------------------------------
-- 2. Удаление подключения продавца: начисления, участники, сопровождение, консультант, привязанный лид
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_delete_seller_connection(
  p_seller_phone text,
  p_connection_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM 1 FROM public.leads WHERE seller_phone = p_seller_phone FOR UPDATE;
  PERFORM 1 FROM public.sellers WHERE seller_phone = p_seller_phone FOR UPDATE;

  -- Начисления снимает триггер trg_cleanup_connection_payouts (с выплатами — отказ HAS_PAYOUTS), остальное — каскад
  DELETE FROM public.connections
  WHERE seller_phone = p_seller_phone
    AND (p_connection_id IS NULL OR connection_id = p_connection_id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF p_connection_id IS NOT NULL AND v_count = 0 THEN
    RAISE EXCEPTION 'Подключение не найдено' USING ERRCODE = 'P0001', HINT = 'NOT_FOUND';
  END IF;

  UPDATE public.sellers SET manager_id = NULL
  WHERE seller_phone = p_seller_phone AND manager_id IS NOT NULL;

  UPDATE public.leads
  SET seller_phone = NULL, linked_at = NULL, status = 'Назначен', updated_at = now()
  WHERE seller_phone = p_seller_phone;

  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Отклонение ожидающего подключения: консультант снимается, лид — в «Назначен»
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_reject_connection(
  p_connection_id uuid,
  p_reason text,
  p_actor uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone text;
  v_manager uuid;
BEGIN
  SELECT seller_phone INTO v_phone FROM public.connections WHERE connection_id = p_connection_id;
  PERFORM 1 FROM public.leads WHERE seller_phone = v_phone FOR UPDATE;
  PERFORM 1 FROM public.sellers WHERE seller_phone = v_phone FOR UPDATE;

  UPDATE public.connections
  SET confirmation_status = 'rejected',
      rejection_reason = left(p_reason, 500),
      confirmed_by = p_actor,
      confirmed_at = now()
  WHERE connection_id = p_connection_id AND confirmation_status = 'pending'
  RETURNING manager_id INTO v_manager;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Подключение уже обработано другим сотрудником' USING ERRCODE = 'P0001', HINT = 'NOT_PENDING';
  END IF;

  UPDATE public.leads
  SET seller_phone = NULL, linked_at = NULL, status = 'Назначен', updated_at = now()
  WHERE seller_phone = v_phone;

  UPDATE public.sellers SET manager_id = NULL
  WHERE seller_phone = v_phone AND manager_id = v_manager;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Состав, подтверждение и сопровождение по месяцам
--    p_participants — полный состав, первый — основной (NULL — не менять);
--    p_maintenance — [{"month_index": 1, "user_ids": [...]}], пустой список снимает назначения месяца;
--    p_expected_* — что видел сервер при проверке: изменилось — отказ CONNECTION_CHANGED.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_save_connection_staff(
  p_connection_id uuid,
  p_actor uuid,
  p_participants uuid[] DEFAULT NULL,
  p_confirm boolean DEFAULT false,
  p_maintenance jsonb DEFAULT '[]'::jsonb,
  p_expected_participants uuid[] DEFAULT NULL,
  p_expected_status text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone text;
  v_conn public.connections%ROWTYPE;
  v_current uuid[];
  v_extras uuid[];
  v_now timestamptz := now();
  v_item jsonb;
  v_month integer;
BEGIN
  SELECT seller_phone INTO v_phone FROM public.connections WHERE connection_id = p_connection_id;
  PERFORM 1 FROM public.sellers WHERE seller_phone = v_phone FOR UPDATE;
  SELECT * INTO v_conn FROM public.connections WHERE connection_id = p_connection_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Подключение не найдено' USING ERRCODE = 'P0001', HINT = 'NOT_FOUND';
  END IF;

  v_current := public.connection_participants_of(p_connection_id);
  IF (p_expected_status IS NOT NULL AND v_conn.confirmation_status::text <> p_expected_status)
     OR (p_expected_participants IS NOT NULL AND NOT (
       v_current @> p_expected_participants AND v_current <@ p_expected_participants
       AND v_conn.manager_id IS NOT DISTINCT FROM p_expected_participants[1]
     )) THEN
    RAISE EXCEPTION 'Подключение только что изменил другой сотрудник. Обновите страницу и повторите.'
      USING ERRCODE = 'P0001', HINT = 'CONNECTION_CHANGED';
  END IF;

  IF p_participants IS NOT NULL THEN
    IF cardinality(p_participants) NOT BETWEEN 1 AND 3 THEN
      RAISE EXCEPTION 'В подключении может быть от одного до трех участников' USING ERRCODE = 'P0001', HINT = 'VALIDATION_ERROR';
    END IF;
    v_extras := p_participants[2:];

    IF (p_participants[1] IS DISTINCT FROM v_conn.manager_id
        OR NOT (v_current @> p_participants AND v_current <@ p_participants))
       AND EXISTS (SELECT 1 FROM public.connections_with_paid_accruals(ARRAY[p_connection_id])) THEN
      RAISE EXCEPTION 'По подключению уже есть выплаты сотрудникам — изменить состав участников нельзя. Сначала отмените выплату в «Операциях по ЗП».'
        USING ERRCODE = 'P0001', HINT = 'HAS_PAYOUTS';
    END IF;

    IF p_participants[1] IS DISTINCT FROM v_conn.manager_id THEN
      UPDATE public.connections
      SET manager_id = p_participants[1], assigned_by = p_actor, assigned_at = v_now
      WHERE connection_id = p_connection_id;
    END IF;
    -- Консультант продавца — основной участник; после передачи (1-а) он другой и без смены основного не трогается
    IF p_confirm OR p_participants[1] IS DISTINCT FROM v_conn.manager_id THEN
      UPDATE public.sellers SET manager_id = p_participants[1]
      WHERE seller_phone = v_phone AND manager_id IS DISTINCT FROM p_participants[1];
    END IF;

    DELETE FROM public.connection_participants
    WHERE connection_id = p_connection_id AND NOT (user_id = ANY (v_extras));
    INSERT INTO public.connection_participants (connection_id, user_id, added_by, added_at)
    SELECT p_connection_id, u, p_actor, v_now
    FROM unnest(v_extras) u
    WHERE NOT EXISTS (
      SELECT 1 FROM public.connection_participants cp WHERE cp.connection_id = p_connection_id AND cp.user_id = u
    );
  END IF;

  -- Подтверждение — после состава: начисление и Telegram должны видеть всех участников
  IF p_confirm AND v_conn.confirmation_status <> 'confirmed' THEN
    UPDATE public.connections
    SET confirmation_status = 'confirmed',
        confirmed_by = p_actor,
        confirmed_at = v_now,
        rejection_reason = NULL,
        status = CASE WHEN v_conn.confirmation_status = 'rejected' THEN 'подключен' ELSE status END,
        client_status = CASE WHEN v_conn.confirmation_status = 'rejected' THEN 'новый' ELSE client_status END
    WHERE connection_id = p_connection_id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_maintenance, '[]'::jsonb)) LOOP
    v_month := (v_item->>'month_index')::integer;
    -- Начисленный месяц не меняется
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.connection_maintenance_assignments
      WHERE connection_id = p_connection_id AND month_index = v_month AND status = 'accrued'
    );
    DELETE FROM public.connection_maintenance_assignments
    WHERE connection_id = p_connection_id AND month_index = v_month;
    INSERT INTO public.connection_maintenance_assignments (connection_id, month_index, user_id, assigned_by, assigned_at, status)
    SELECT p_connection_id, v_month, u::uuid, p_actor, v_now, 'planned'
    FROM jsonb_array_elements_text(v_item->'user_ids') u;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Подключение продавца: консультант, подключение (новое или начатое заново), состав, подтверждение, лид
--    p_terms — тариф и суммы: plan_id, plan_price, connection_percent, connection_fee, maintenance_fee.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_connect_seller(
  p_seller_phone text,
  p_manager_id uuid,
  p_actor uuid,
  p_terms jsonb,
  p_participants uuid[] DEFAULT NULL,
  p_maintenance jsonb DEFAULT '[]'::jsonb,
  p_confirm boolean DEFAULT false,
  p_expect_unassigned boolean DEFAULT false,
  p_expected_connection_id uuid DEFAULT NULL,
  p_lead_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seller public.sellers%ROWTYPE;
  v_conn public.connections%ROWTYPE;
  v_id uuid;
  v_restart boolean;
  v_month text := public.bishkek_month(now());
  v_next_month text := public.bishkek_next_month(now());
  v_link jsonb;
BEGIN
  IF p_lead_id IS NOT NULL THEN
    PERFORM 1 FROM public.leads WHERE lead_id = p_lead_id FOR UPDATE;
  END IF;
  SELECT * INTO v_seller FROM public.sellers WHERE seller_phone = p_seller_phone FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Продавец не найден' USING ERRCODE = 'P0001', HINT = 'NOT_FOUND';
  END IF;
  IF p_expect_unassigned AND v_seller.manager_id IS NOT NULL THEN
    RAISE EXCEPTION 'У продавца уже есть консультант' USING ERRCODE = 'P0001', HINT = 'SELLER_ALREADY_TAKEN';
  END IF;

  SELECT * INTO v_conn FROM public.connections WHERE seller_phone = p_seller_phone FOR UPDATE;
  IF v_conn.connection_id IS DISTINCT FROM p_expected_connection_id OR v_conn.confirmation_status = 'confirmed' THEN
    RAISE EXCEPTION 'Подключение только что изменил другой сотрудник. Обновите страницу и повторите.'
      USING ERRCODE = 'P0001', HINT = 'CONNECTION_CHANGED';
  END IF;

  UPDATE public.sellers SET manager_id = p_manager_id
  WHERE seller_phone = p_seller_phone AND manager_id IS DISTINCT FROM p_manager_id;

  IF v_conn.connection_id IS NULL THEN
    INSERT INTO public.connections (
      seller_phone, seller_name, store, manager_id, assigned_by, assigned_at, status, client_status,
      plan_id, plan_price, connection_fee_percent, connection_fee_amount, connection_fee, maintenance_fee_monthly,
      accrual_month, maintenance_month_start, maintenance_months_limit, maintenance_months_total,
      maintenance_months_accrued, confirmation_status
    ) VALUES (
      p_seller_phone, v_seller.seller_name, COALESCE(NULLIF(v_seller.store, ''), 'Без названия'),
      p_manager_id, p_actor, now(), 'подключен', 'новый',
      p_terms->>'plan_id', (p_terms->>'plan_price')::numeric, (p_terms->>'connection_percent')::numeric,
      (p_terms->>'connection_fee')::numeric, (p_terms->>'connection_fee')::numeric, (p_terms->>'maintenance_fee')::numeric,
      v_month, v_next_month, 3, 2, 0, 'pending'
    )
    RETURNING connection_id INTO v_id;
  ELSE
    v_id := v_conn.connection_id;
    v_restart := v_conn.confirmation_status = 'rejected' OR v_conn.manager_id IS DISTINCT FROM p_manager_id;
    -- Новый консультант: прежний состав и запланированное сопровождение снимаются (044)
    IF v_conn.manager_id IS DISTINCT FROM p_manager_id THEN
      IF EXISTS (SELECT 1 FROM public.connections_with_paid_accruals(ARRAY[v_id])) THEN
        RAISE EXCEPTION 'По подключению уже есть выплаты сотрудникам — сменить консультанта нельзя. Сначала отмените выплату в «Операциях по ЗП».'
          USING ERRCODE = 'P0001', HINT = 'HAS_PAYOUTS';
      END IF;
      DELETE FROM public.connection_participants WHERE connection_id = v_id;
      DELETE FROM public.connection_maintenance_assignments WHERE connection_id = v_id AND status = 'planned';
    END IF;
    UPDATE public.connections
    SET manager_id = p_manager_id,
        assigned_by = p_actor,
        assigned_at = now(),
        plan_id = p_terms->>'plan_id',
        plan_price = (p_terms->>'plan_price')::numeric,
        connection_fee_percent = (p_terms->>'connection_percent')::numeric,
        connection_fee_amount = (p_terms->>'connection_fee')::numeric,
        connection_fee = (p_terms->>'connection_fee')::numeric,
        maintenance_fee_monthly = (p_terms->>'maintenance_fee')::numeric,
        status = CASE WHEN v_restart THEN 'подключен' ELSE status END,
        client_status = CASE WHEN v_restart THEN 'новый' ELSE client_status END,
        accrual_month = CASE WHEN v_restart THEN v_month ELSE accrual_month END,
        maintenance_month_start = CASE WHEN v_restart THEN v_next_month ELSE maintenance_month_start END,
        confirmation_status = 'pending',
        confirmed_by = NULL,
        confirmed_at = NULL,
        rejection_reason = NULL
    WHERE connection_id = v_id;
  END IF;

  PERFORM public.crm_save_connection_staff(v_id, p_actor, p_participants, p_confirm, p_maintenance);

  IF p_lead_id IS NOT NULL THEN
    v_link := public.link_lead_to_seller(p_lead_id, p_seller_phone, p_actor, p_manager_id, p_actor);
    IF NOT COALESCE((v_link->>'success')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_link->>'error', 'Ошибка связывания лида с продавцом')
        USING ERRCODE = 'P0001', HINT = 'LEAD_LINK_FAILED';
    END IF;
  END IF;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Передача продавца с подтвержденным подключением: консультант и сопровождение, подключение не меняется (1-а)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_transfer_seller(
  p_connection_id uuid,
  p_manager_id uuid,
  p_actor uuid,
  p_maintenance jsonb DEFAULT '[]'::jsonb,
  p_expected_manager uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.sellers s SET manager_id = p_manager_id
  FROM public.connections c
  WHERE c.connection_id = p_connection_id
    AND s.seller_phone = c.seller_phone
    AND s.manager_id IS NOT DISTINCT FROM p_expected_manager;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Консультанта продавца только что изменил другой сотрудник. Обновите страницу и повторите.'
      USING ERRCODE = 'P0001', HINT = 'CONNECTION_CHANGED';
  END IF;
  PERFORM public.crm_save_connection_staff(p_connection_id, p_actor, NULL, false, p_maintenance, NULL, 'confirmed');
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Отвязка лида: ожидающее подключение снимается, подтвержденное остается
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_unlink_lead(p_lead_id uuid, p_allow_confirmed boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone text;
  v_status text;
  v_deleted boolean := false;
BEGIN
  SELECT seller_phone INTO v_phone FROM public.leads WHERE lead_id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Лид не найден' USING ERRCODE = 'P0001', HINT = 'NOT_FOUND';
  END IF;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'Лид не привязан к продавцу' USING ERRCODE = 'P0001', HINT = 'NOT_LINKED';
  END IF;
  PERFORM 1 FROM public.sellers WHERE seller_phone = v_phone FOR UPDATE;

  SELECT confirmation_status::text INTO v_status
  FROM public.connections WHERE seller_phone = v_phone AND confirmation_status <> 'rejected' FOR UPDATE;

  IF v_status = 'confirmed' AND NOT COALESCE(p_allow_confirmed, false) THEN
    RAISE EXCEPTION 'Подключение продавца уже подтверждено: отвязать лид может только администратор'
      USING ERRCODE = 'P0001', HINT = 'CONFIRMED_ADMIN_ONLY';
  END IF;

  PERFORM public.unlink_lead_and_seller(p_lead_id);
  IF v_status = 'pending' THEN
    PERFORM public.crm_delete_seller_connection(v_phone);
    v_deleted := true;
  ELSIF v_status IS NULL THEN
    UPDATE public.sellers SET manager_id = NULL WHERE seller_phone = v_phone AND manager_id IS NOT NULL;
  END IF;

  RETURN jsonb_build_object('seller_phone', v_phone, 'connection_deleted', v_deleted);
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Пересчет подключения: тариф и сумма бонуса, при p_assigned_at — еще дата, месяц и сопровождение
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_recalc_connection(
  p_connection_id uuid,
  p_terms jsonb,
  p_assigned_at timestamptz DEFAULT NULL,
  p_accrual_month text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fee numeric := (p_terms->>'connection_fee')::numeric;
BEGIN
  PERFORM 1 FROM public.sellers
  WHERE seller_phone = (SELECT seller_phone FROM public.connections WHERE connection_id = p_connection_id) FOR UPDATE;
  PERFORM 1 FROM public.connections WHERE connection_id = p_connection_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Подключение не найдено' USING ERRCODE = 'P0001', HINT = 'NOT_FOUND';
  END IF;
  IF EXISTS (SELECT 1 FROM public.connections_with_paid_accruals(ARRAY[p_connection_id])) THEN
    RAISE EXCEPTION 'По подключению уже есть выплаты сотрудникам — пересчитать его нельзя. Сначала отмените выплату в «Операциях по ЗП».'
      USING ERRCODE = 'P0001', HINT = 'HAS_PAYOUTS';
  END IF;

  -- Начисление — в новый месяц; порядок «подключение раньше сопровождения» проверяет триггер
  IF p_accrual_month IS NOT NULL THEN
    UPDATE public.employee_payouts
    SET settlement_month = p_accrual_month, accrual_month = p_accrual_month
    WHERE connection_id = p_connection_id AND operation_type = 'accrual_connection' AND operation_sign = '+';
  END IF;

  UPDATE public.connections
  SET plan_id = p_terms->>'plan_id',
      plan_price = (p_terms->>'plan_price')::numeric,
      connection_fee_percent = (p_terms->>'connection_percent')::numeric,
      connection_fee_amount = v_fee,
      connection_fee = v_fee,
      maintenance_fee_monthly = COALESCE((p_terms->>'maintenance_fee')::numeric, maintenance_fee_monthly),
      assigned_at = COALESCE(p_assigned_at, assigned_at),
      accrual_month = COALESCE(p_accrual_month, accrual_month),
      maintenance_month_start = COALESCE(public.crm_month_add(p_accrual_month, 1), maintenance_month_start)
  WHERE connection_id = p_connection_id;

  -- Ставка 0%: бонуса нет, прежнее начисление снимается; иначе доли — по новой сумме
  IF (p_terms->>'connection_percent')::numeric = 0 THEN
    DELETE FROM public.employee_payouts
    WHERE connection_id = p_connection_id AND operation_type = 'accrual_connection';
  ELSE
    PERFORM public.connection_resync_connection_accruals(p_connection_id);
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Права: только сервер
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_fn regprocedure;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('crm_delete_seller_connection', 'crm_reject_connection', 'crm_save_connection_staff',
                        'crm_connect_seller', 'crm_transfer_seller', 'crm_unlink_lead', 'crm_recalc_connection')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
