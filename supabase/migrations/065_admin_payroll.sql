-- 065: «Администратор»: ведомость за месяц, массовая выплата, предпросмотр начислений и долей.
--
-- 1. crm_salary_kind — вид операции по ЗП (те же правила, что classifySalaryOperation и crm_salary_month_totals).
-- 2. crm_payroll_register — ведомость: по каждому сотруднику остаток на начало, начислено, удержано,
--    выплачено (в т.ч. аванс) и остаток на конец расчетного месяца.
-- 3. crm_salary_balance — остаток сотрудника на конец месяца (проверка перед выплатой).
-- 4. crm_bulk_payout — выплата нескольким сотрудникам одной транзакцией: либо проводятся все, либо ни одна.
--    Остаток каждого сверяется с ведомостью, по которой администратор принимал решение.
-- 5. crm_preview_accruals / crm_preview_confirmation — «что будет начислено»: база выполняет то же начисление
--    (или подтверждение), запоминает созданные строки и откатывает изменения. Суммы и доли — ровно те,
--    которые получатся при запуске, без второй копии правил расчета.
--
-- Сотрудник операции — COALESCE(employee_id, user_id): обе колонки заполняются одинаково
-- (process_employee_payout_atomic, триггеры начислений).
-- Функции только добавляются или заменяются, ничего не удаляется (применяется через MCP без подтверждения).

-- ---------------------------------------------------------------------------
-- 1. Вид операции
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_salary_kind(p_operation_type text, p_category text, p_sign text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_operation_type IN ('salary_base', 'bonus_other', 'accrual_connection', 'accrual_maintenance') THEN 'accrual'
    WHEN p_operation_type IN ('deduction', 'fine') THEN 'deduction'
    WHEN p_operation_type IN ('payout', 'advance') THEN 'payout'
    WHEN p_category IN ('бонус', 'прочие начисления') THEN 'accrual'
    WHEN p_category = 'удержание' THEN 'deduction'
    WHEN p_category IN ('аванс', 'выплата зп') THEN 'payout'
    WHEN p_sign = '+' THEN 'accrual'
    ELSE 'payout'
  END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Ведомость за расчетный месяц
-- ---------------------------------------------------------------------------
-- Сотрудники: активные и заблокированные, у которых есть операции до конца месяца включительно.
-- Остаток на начало — все операции предыдущих месяцев; на конец — начало + начислено − удержано − выплачено.
CREATE OR REPLACE FUNCTION public.crm_payroll_register(p_month text)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH ops AS (
    SELECT
      COALESCE(ep.employee_id, ep.user_id) AS uid,
      COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) AS month,
      COALESCE(ep.amount, 0) AS amount,
      ep.operation_type,
      ep.payout_category::text AS category,
      public.crm_salary_kind(ep.operation_type, ep.payout_category::text, ep.operation_sign) AS kind
    FROM public.employee_payouts ep
    WHERE p_month ~ '^\d{4}-(0[1-9]|1[0-2])$'
      AND COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) <= p_month
  ),
  per AS (
    SELECT
      uid,
      COALESCE(sum(CASE WHEN kind = 'accrual' THEN amount ELSE -amount END) FILTER (WHERE month < p_month), 0) AS opening,
      COALESCE(sum(amount) FILTER (WHERE month = p_month AND kind = 'accrual'), 0) AS accrued,
      COALESCE(sum(amount) FILTER (WHERE month = p_month AND kind = 'deduction'), 0) AS deducted,
      COALESCE(sum(amount) FILTER (WHERE month = p_month AND kind = 'payout'), 0) AS paid,
      COALESCE(sum(amount) FILTER (
        WHERE month = p_month AND kind = 'payout' AND (operation_type = 'advance' OR category = 'аванс')
      ), 0) AS advances,
      count(*) FILTER (WHERE month = p_month) AS ops
    FROM ops
    WHERE uid IS NOT NULL
    GROUP BY uid
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'user_id', u.user_id,
      'full_name', u.full_name,
      'is_active', u.is_active,
      'opening_balance', COALESCE(p.opening, 0),
      'accrued', COALESCE(p.accrued, 0),
      'deducted', COALESCE(p.deducted, 0),
      'paid', COALESCE(p.paid, 0),
      'advances', COALESCE(p.advances, 0),
      'closing_balance', COALESCE(p.opening, 0) + COALESCE(p.accrued, 0) - COALESCE(p.deducted, 0) - COALESCE(p.paid, 0),
      'operations', COALESCE(p.ops, 0)
    ) ORDER BY u.full_name), '[]'::jsonb)
  FROM public.users u
  LEFT JOIN per p ON p.uid = u.user_id
  WHERE p_month ~ '^\d{4}-(0[1-9]|1[0-2])$'
    AND (u.is_active OR p.uid IS NOT NULL);
$$;

-- ---------------------------------------------------------------------------
-- 3. Остаток сотрудника на конец расчетного месяца
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_salary_balance(p_user_id uuid, p_month text)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(sum(
    CASE
      WHEN public.crm_salary_kind(ep.operation_type, ep.payout_category::text, ep.operation_sign) = 'accrual'
        THEN COALESCE(ep.amount, 0)
      ELSE -COALESCE(ep.amount, 0)
    END
  ), 0)
  FROM public.employee_payouts ep
  WHERE COALESCE(ep.employee_id, ep.user_id) = p_user_id
    AND COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) <= p_month;
$$;

-- ---------------------------------------------------------------------------
-- 4. Массовая выплата по ведомости
-- ---------------------------------------------------------------------------
-- p_items: [{ user_id, amount, expected_balance }]. expected_balance — остаток в ведомости, которую видел
-- администратор: если с тех пор остаток изменился (кто-то провел операцию, двойное нажатие), выплата
-- отклоняется целиком (HINT PAYROLL_REGISTER_STALE → 409). Сумма больше остатка разрешена: разница —
-- долг сотрудника (интерфейс предупреждает). Каждая выплата — process_employee_payout_atomic (вид «Выплата ЗП»).
CREATE OR REPLACE FUNCTION public.crm_bulk_payout(
  p_items jsonb,
  p_month text,
  p_date date DEFAULT NULL,
  p_payment_method text DEFAULT NULL,
  p_comment text DEFAULT NULL,
  p_created_by uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
  v_name text;
  v_balance numeric;
  v_res jsonb;
  v_ids uuid[] := '{}';
  v_total numeric := 0;
BEGIN
  IF p_month IS NULL OR p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Неверный расчетный месяц: ожидается ГГГГ-ММ' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Не выбраны сотрудники для выплаты' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT x->>'user_id') FROM jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Сотрудник указан в выплате дважды' USING ERRCODE = '22023';
  END IF;

  -- Порядок блокировок — по идентификатору сотрудника (одновременные выплаты не взаимоблокируются)
  FOR v_item IN
    SELECT
      (x->>'user_id')::uuid AS user_id,
      round((x->>'amount')::numeric, 2) AS amount,
      CASE WHEN x ? 'expected_balance' AND jsonb_typeof(x->'expected_balance') = 'number'
        THEN round((x->>'expected_balance')::numeric, 2) END AS expected
    FROM jsonb_array_elements(p_items) AS x
    ORDER BY (x->>'user_id')
  LOOP
    IF v_item.amount IS NULL OR v_item.amount <= 0 THEN
      RAISE EXCEPTION 'Сумма выплаты должна быть больше нуля' USING ERRCODE = '22023';
    END IF;

    SELECT full_name INTO v_name FROM public.users WHERE user_id = v_item.user_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Сотрудник не найден' USING ERRCODE = '22023';
    END IF;

    IF v_item.expected IS NOT NULL THEN
      v_balance := public.crm_salary_balance(v_item.user_id, p_month);
      IF abs(v_balance - v_item.expected) >= 0.01 THEN
        RAISE EXCEPTION 'Остаток сотрудника «%» изменился: в ведомости % с, сейчас % с. Обновите ведомость и проверьте суммы — выплаты не проведены.',
          v_name, v_item.expected, v_balance
          USING HINT = 'PAYROLL_REGISTER_STALE';
      END IF;
    END IF;

    v_res := public.process_employee_payout_atomic(
      p_user_id => v_item.user_id,
      p_accrual_month => p_month::varchar,
      p_payout_date => p_date,
      p_amount => v_item.amount,
      p_payout_category => 'выплата зп'::public.payout_category_type,
      p_payment_method => p_payment_method::varchar,
      p_comment => p_comment,
      p_created_by => p_created_by,
      p_operation_type => 'payout'::varchar,
      p_settlement_month => p_month::varchar,
      p_accrual_ids => NULL::uuid[],
      p_operation_sign => '-'::varchar
    );
    v_ids := v_ids || (v_res->>'payout_id')::uuid;
    v_total := v_total + v_item.amount;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'count', cardinality(v_ids),
    'total', v_total,
    'payout_ids', to_jsonb(v_ids)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Предпросмотр начислений (кнопки «Начисления» и «Начислить выбранным»)
-- ---------------------------------------------------------------------------
-- Выполняет то же начисление (accrue_connection_bonuses_v2 или accrue_selected_connections) во вложенном блоке,
-- собирает созданные строки журнала ЗП и откатывает блок: в базе ничего не меняется, уведомления не ставятся.
CREATE OR REPLACE FUNCTION public.crm_preview_accruals(
  p_mode text,
  p_month text,
  p_connection_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_before uuid[];
  v_engine jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_error text;
BEGIN
  v_before := ARRAY(
    SELECT payout_id FROM public.employee_payouts
    WHERE operation_type IN ('accrual_connection', 'accrual_maintenance')
  );

  BEGIN
    IF p_connection_ids IS NULL THEN
      v_engine := public.accrue_connection_bonuses_v2(p_mode::varchar, p_month::varchar);
    ELSE
      v_engine := public.accrue_selected_connections(p_connection_ids, p_mode::varchar, p_month::varchar);
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'employee_id', COALESCE(ep.employee_id, ep.user_id),
        'operation_type', ep.operation_type,
        'settlement_month', COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month),
        'amount', ep.amount,
        'connection_id', ep.connection_id,
        'seller_phone', ep.seller_phone,
        'note', COALESCE(ep.note, ep.comment)
      ) ORDER BY ep.operation_type, COALESCE(ep.note, ep.comment)), '[]'::jsonb)
    INTO v_rows
    FROM public.employee_payouts ep
    LEFT JOIN unnest(v_before) AS b(payout_id) ON b.payout_id = ep.payout_id
    WHERE ep.operation_type IN ('accrual_connection', 'accrual_maintenance')
      AND b.payout_id IS NULL;

    -- Откат всего, что сделало начисление в этом блоке
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CRM_PREVIEW_ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'CRM_PREVIEW_ROLLBACK' THEN
      v_error := SQLERRM;
      v_rows := '[]'::jsonb;
      v_engine := NULL;
    END IF;
  END;

  RETURN jsonb_build_object(
    'success', v_error IS NULL,
    'error', v_error,
    'engine', v_engine,
    'rows', v_rows
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Предпросмотр подтверждения подключений: участники, доли, месяц бонуса и начало сопровождения
-- ---------------------------------------------------------------------------
-- Ставит ожидающим подключениям «подтверждено» (как setConnectionConfirmation), триггеры создают бонус
-- за подключение по долям участников; созданные строки и месяцы запоминаются, блок откатывается.
CREATE OR REPLACE FUNCTION public.crm_preview_confirmation(
  p_connection_ids uuid[],
  p_actor uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_pending uuid[];
  v_conns jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_error text;
BEGIN
  v_pending := ARRAY(
    SELECT connection_id FROM public.connections
    WHERE connection_id = ANY(p_connection_ids) AND confirmation_status = 'pending'
  );

  BEGIN
    UPDATE public.connections
    SET confirmation_status = 'confirmed',
        confirmed_by = COALESCE(p_actor, confirmed_by),
        confirmed_at = now(),
        rejection_reason = NULL
    WHERE connection_id = ANY(v_pending);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'connection_id', c.connection_id,
        'was_pending', c.connection_id = ANY(v_pending),
        'accrual_month', c.accrual_month,
        'maintenance_month_start', c.maintenance_month_start,
        'connection_fee', c.connection_fee
      )), '[]'::jsonb)
    INTO v_conns
    FROM public.connections c
    WHERE c.connection_id = ANY(p_connection_ids);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'connection_id', ep.connection_id,
        'employee_id', COALESCE(ep.employee_id, ep.user_id),
        'amount', ep.amount,
        'settlement_month', COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month),
        'note', COALESCE(ep.note, ep.comment)
      ) ORDER BY ep.connection_id, COALESCE(ep.note, ep.comment)), '[]'::jsonb)
    INTO v_rows
    FROM public.employee_payouts ep
    WHERE ep.connection_id = ANY(v_pending)
      AND ep.operation_type = 'accrual_connection';

    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CRM_PREVIEW_ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'CRM_PREVIEW_ROLLBACK' THEN
      v_error := SQLERRM;
      v_conns := '[]'::jsonb;
      v_rows := '[]'::jsonb;
    END IF;
  END;

  RETURN jsonb_build_object(
    'success', v_error IS NULL,
    'error', v_error,
    'connections', v_conns,
    'rows', v_rows
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Права: только сервер (сервисный ключ) после проверки прав в коде
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.crm_salary_kind(text, text, text)',
    'public.crm_payroll_register(text)',
    'public.crm_salary_balance(uuid, text)',
    'public.crm_bulk_payout(jsonb, text, date, text, text, uuid)',
    'public.crm_preview_accruals(text, text, uuid[])',
    'public.crm_preview_confirmation(uuid[], uuid)'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
