-- ==============================================================================
-- 061. Защита начислений и выплат
--
--  1. Месяц и дата по Бишкеку в SQL (bishkek_month / bishkek_next_month / bishkek_today).
--  2. «Выплачено» для начисления: явная привязка к выплате (is_paid / payout_id в реестре подключений)
--     или покрытие выплатами и авансами сотрудника по порядку начислений (месяц, дата создания).
--     Статус операции 'paid' признаком не является: его получает любая операция, проведенная вручную.
--     Отмена выплаты (удаление строки «−») снимает покрытие — начисление снова можно менять.
--  3. Выплаченное начисление нельзя удалить или изменить (сумма, месяц, сотрудник) — триггер
--     employee_payouts_guard_paid. Удаление подключения с выплаченными начислениями отклоняется.
--  4. Реестр подключений (connection_accruals) и журнал ЗП (employee_payouts) синхронизируются
--     в обе стороны: правка или удаление начисления в журнале ЗП меняет и реестр подключений.
--     Начисление за подключение у сотрудника одно, за сопровождение — одно в месяц (уникальные индексы).
--  5. Выплата закрывает только неоплаченные начисления этого же сотрудника.
--  6. Месяц бонуса за подключение — месяц подтверждения (по Бишкеку), сопровождение — со следующего.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Месяц и дата по Бишкеку
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bishkek_month(p_ts timestamptz DEFAULT now())
RETURNS varchar
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT to_char(p_ts AT TIME ZONE 'Asia/Bishkek', 'YYYY-MM');
$$;

CREATE OR REPLACE FUNCTION public.bishkek_next_month(p_ts timestamptz DEFAULT now())
RETURNS varchar
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT to_char(date_trunc('month', p_ts AT TIME ZONE 'Asia/Bishkek') + interval '1 month', 'YYYY-MM');
$$;

CREATE OR REPLACE FUNCTION public.bishkek_today()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Bishkek')::date;
$$;

-- ------------------------------------------------------------------------------
-- 2. «Выплачено»
-- ------------------------------------------------------------------------------

-- Начисления сотрудника, считающиеся выплаченными: привязанные к выплате или покрытые выплатами и авансами.
-- Покрытие — по порядку начислений: начисление выплачено, если сумма более ранних начислений
-- меньше суммы выданного (хотя бы частично покрыто). Удержания и штрафы выдачей не считаются.
-- Привязка — строка реестра подключений с is_paid / payout_id (выбор начислений при выплате).
CREATE OR REPLACE FUNCTION public.payroll_paid_accrual_ids(p_employee uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH paid_out AS (
    SELECT COALESCE(SUM(ABS(amount)), 0) AS total
    FROM public.employee_payouts
    WHERE COALESCE(employee_id, user_id) = p_employee
      AND operation_sign = '-'
      AND COALESCE(operation_type, 'payout') IN ('payout', 'advance')
  ),
  acc AS (
    SELECT
      ep.payout_id,
      (
        ep.connection_id IS NOT NULL
        AND ep.operation_type IN ('accrual_connection', 'accrual_maintenance')
        AND EXISTS (
          SELECT 1
          FROM public.connection_accruals ca
          WHERE ca.connection_id = ep.connection_id
            AND ca.employee_id = p_employee
            AND ca.accrual_type = CASE WHEN ep.operation_type = 'accrual_connection' THEN 'connection' ELSE 'maintenance' END
            AND (ep.operation_type = 'accrual_connection'
                 OR ca.settlement_month = COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month))
            AND (ca.is_paid OR ca.payout_id IS NOT NULL)
        )
      ) AS linked_paid,
      COALESCE(SUM(ABS(ep.amount)) OVER (
        ORDER BY COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month), ep.created_at, ep.payout_id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ), 0) AS before_sum
    FROM public.employee_payouts ep
    WHERE COALESCE(ep.employee_id, ep.user_id) = p_employee
      AND ep.operation_sign = '+'
  )
  SELECT acc.payout_id
  FROM acc, paid_out
  WHERE acc.linked_paid
     OR acc.before_sum < paid_out.total;
$$;

COMMENT ON FUNCTION public.payroll_paid_accrual_ids(uuid) IS
  'Начисления сотрудника, считающиеся выплаченными: привязаны к выплате или покрыты выплатами и авансами по порядку начислений (061)';

CREATE OR REPLACE FUNCTION public.payroll_accrual_is_paid(p_payout_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employee_payouts ep
    WHERE ep.payout_id = p_payout_id
      AND ep.operation_sign = '+'
      AND ep.payout_id IN (SELECT public.payroll_paid_accrual_ids(COALESCE(ep.employee_id, ep.user_id)))
  );
$$;

-- Выплаченные начисления подключения (идентификаторы строк журнала ЗП)
CREATE OR REPLACE FUNCTION public.connection_paid_accrual_ids(p_connection_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ep.payout_id
  FROM public.employee_payouts ep
  WHERE ep.connection_id = p_connection_id
    AND ep.operation_sign = '+'
    AND ep.payout_id IN (SELECT public.payroll_paid_accrual_ids(COALESCE(ep.employee_id, ep.user_id)));
$$;

-- Подключения из списка, по которым есть выплаты: выплаченные начисления или операции «−» с привязкой
CREATE OR REPLACE FUNCTION public.connections_with_paid_accruals(p_connection_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT c.id
  FROM unnest(COALESCE(p_connection_ids, '{}'::uuid[])) AS c(id)
  WHERE EXISTS (SELECT 1 FROM public.connection_paid_accrual_ids(c.id))
     OR EXISTS (
       SELECT 1 FROM public.employee_payouts ep
       WHERE ep.connection_id = c.id AND ep.operation_sign = '-'
     )
     OR EXISTS (
       SELECT 1 FROM public.connection_accruals ca
       WHERE ca.connection_id = c.id AND (ca.is_paid OR ca.payout_id IS NOT NULL)
     );
$$;

-- ------------------------------------------------------------------------------
-- 3. Выплаченное начисление не меняется и не удаляется
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.employee_payouts_guard_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.operation_sign IS DISTINCT FROM '+' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  -- Подпись, примечание, дата операции, статус — меняются свободно
  IF TG_OP = 'UPDATE'
     AND NEW.amount IS NOT DISTINCT FROM OLD.amount
     AND NEW.operation_sign IS NOT DISTINCT FROM OLD.operation_sign
     AND NEW.operation_type IS NOT DISTINCT FROM OLD.operation_type
     AND COALESCE(NULLIF(NEW.settlement_month, ''), NEW.accrual_month)
         IS NOT DISTINCT FROM COALESCE(NULLIF(OLD.settlement_month, ''), OLD.accrual_month)
     AND COALESCE(NEW.employee_id, NEW.user_id) IS NOT DISTINCT FROM COALESCE(OLD.employee_id, OLD.user_id) THEN
    RETURN NEW;
  END IF;

  IF public.payroll_accrual_is_paid(OLD.payout_id) THEN
    RAISE EXCEPTION 'Начисление уже выплачено сотруднику — изменить или удалить его нельзя. Сначала отмените выплату в «Операциях по ЗП».'
      USING ERRCODE = 'P0001', HINT = 'PAID_ACCRUAL_LOCKED';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER trg_employee_payouts_guard_paid
BEFORE UPDATE OR DELETE ON public.employee_payouts
FOR EACH ROW EXECUTE FUNCTION public.employee_payouts_guard_paid();

-- Удаление подключения: выплаченные начисления не стираются
CREATE OR REPLACE FUNCTION public.fn_cleanup_connection_payouts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.connections_with_paid_accruals(ARRAY[OLD.connection_id])) THEN
    RAISE EXCEPTION 'По подключению уже есть выплаты сотрудникам — удалить его нельзя. Сначала отмените выплату в «Операциях по ЗП».'
      USING ERRCODE = 'P0001', HINT = 'HAS_PAYOUTS';
  END IF;

  DELETE FROM public.employee_payouts
  WHERE connection_id = OLD.connection_id
    AND (operation_type IN ('accrual_connection', 'accrual_maintenance') OR operation_sign = '+');

  DELETE FROM public.connection_accruals
  WHERE connection_id = OLD.connection_id;

  RETURN OLD;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Синхронизация реестра подключений и журнала ЗП в обе стороны
--    Флаг crm.payroll_sync (на время транзакции) не дает второй стороне повторить изменение.
-- ------------------------------------------------------------------------------

-- Реестр подключений → журнал ЗП
CREATE OR REPLACE FUNCTION public.fn_sync_conn_accrual_to_employee_payout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_type varchar(50);
  v_new_type varchar(50);
BEGIN
  IF COALESCE(current_setting('crm.payroll_sync', true), '') = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  PERFORM set_config('crm.payroll_sync', 'on', true);

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_type := CASE WHEN OLD.accrual_type = 'connection' THEN 'accrual_connection' ELSE 'accrual_maintenance' END;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_type := CASE WHEN NEW.accrual_type = 'connection' THEN 'accrual_connection' ELSE 'accrual_maintenance' END;
  END IF;

  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.employee_payouts ep
    WHERE ep.connection_id = OLD.connection_id
      AND ep.operation_type = v_old_type
      AND COALESCE(ep.employee_id, ep.user_id) = OLD.employee_id
      AND (v_old_type = 'accrual_connection'
           OR COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) = OLD.settlement_month);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    UPDATE public.employee_payouts ep
    SET amount = NEW.amount,
        operation_type = v_new_type,
        settlement_month = NEW.settlement_month,
        accrual_month = NEW.settlement_month,
        status = CASE
                   WHEN NEW.is_paid IS DISTINCT FROM OLD.is_paid THEN CASE WHEN NEW.is_paid THEN 'paid' ELSE 'completed' END
                   ELSE ep.status
                 END,
        note = COALESCE(NEW.notes, ep.note),
        comment = COALESCE(NEW.notes, ep.comment),
        actual_date = COALESCE(NEW.paid_at::date, ep.actual_date, public.bishkek_today()),
        user_id = NEW.employee_id,
        employee_id = NEW.employee_id
    WHERE ep.connection_id = OLD.connection_id
      AND ep.operation_type = v_old_type
      AND COALESCE(ep.employee_id, ep.user_id) = OLD.employee_id
      AND (v_old_type = 'accrual_connection'
           OR COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) = OLD.settlement_month);
  END IF;

  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NOT FOUND) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.employee_payouts ep
      WHERE ep.connection_id = NEW.connection_id
        AND ep.operation_type = v_new_type
        AND COALESCE(ep.employee_id, ep.user_id) = NEW.employee_id
        AND (v_new_type = 'accrual_connection'
             OR COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) = NEW.settlement_month)
    ) THEN
      INSERT INTO public.employee_payouts (
        user_id, employee_id, connection_id, seller_phone, seller_id, operation_sign, operation_type, payout_category,
        payment_method, amount, settlement_month, accrual_month, actual_date, payout_date, status, note, comment, created_by
      ) VALUES (
        NEW.employee_id, NEW.employee_id, NEW.connection_id, NEW.seller_phone, NEW.seller_phone, '+', v_new_type, 'бонус',
        'система', NEW.amount, NEW.settlement_month, NEW.settlement_month,
        COALESCE(NEW.paid_at::date, (NEW.created_at AT TIME ZONE 'Asia/Bishkek')::date, public.bishkek_today()),
        COALESCE(NEW.paid_at::date, (NEW.created_at AT TIME ZONE 'Asia/Bishkek')::date, public.bishkek_today()),
        CASE WHEN NEW.is_paid THEN 'paid' ELSE 'completed' END,
        NEW.notes, NEW.notes, NEW.employee_id
      );
    END IF;
  END IF;

  PERFORM set_config('crm.payroll_sync', '', true);
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- Журнал ЗП → реестр подключений (правка и удаление начислений подключения из «Операций по ЗП»
-- и из карточки подключения, начисления кнопки «Начисления», записанные только в журнал)
CREATE OR REPLACE FUNCTION public.fn_sync_employee_payout_to_conn_accrual()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_type varchar(20);
  v_new_type varchar(20);
  v_old_month varchar(7);
  v_new_month varchar(7);
  v_old_emp uuid;
  v_new_emp uuid;
  v_seller varchar;
BEGIN
  IF COALESCE(current_setting('crm.payroll_sync', true), '') = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE')
     AND OLD.connection_id IS NOT NULL
     AND OLD.operation_sign = '+'
     AND OLD.operation_type IN ('accrual_connection', 'accrual_maintenance') THEN
    v_old_type := CASE WHEN OLD.operation_type = 'accrual_connection' THEN 'connection' ELSE 'maintenance' END;
    v_old_month := COALESCE(NULLIF(OLD.settlement_month, ''), OLD.accrual_month);
    v_old_emp := COALESCE(OLD.employee_id, OLD.user_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE')
     AND NEW.connection_id IS NOT NULL
     AND NEW.operation_sign = '+'
     AND NEW.operation_type IN ('accrual_connection', 'accrual_maintenance') THEN
    v_new_type := CASE WHEN NEW.operation_type = 'accrual_connection' THEN 'connection' ELSE 'maintenance' END;
    v_new_month := COALESCE(NULLIF(NEW.settlement_month, ''), NEW.accrual_month);
    v_new_emp := COALESCE(NEW.employee_id, NEW.user_id);
  END IF;

  IF v_old_type IS NULL AND v_new_type IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  -- Правка без изменения суммы, месяца и сотрудника реестру подключений не важна
  IF v_old_type IS NOT NULL AND v_new_type IS NOT NULL
     AND v_old_type = v_new_type
     AND v_old_month IS NOT DISTINCT FROM v_new_month
     AND v_old_emp = v_new_emp
     AND OLD.amount IS NOT DISTINCT FROM NEW.amount
     AND OLD.connection_id = NEW.connection_id THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('crm.payroll_sync', 'on', true);

  IF v_old_type IS NOT NULL AND v_new_type IS NOT NULL THEN
    UPDATE public.connection_accruals ca
    SET connection_id = NEW.connection_id,
        accrual_type = v_new_type,
        settlement_month = v_new_month,
        employee_id = v_new_emp,
        amount = NEW.amount,
        notes = COALESCE(NEW.note, NEW.comment, ca.notes),
        updated_at = now()
    WHERE ca.connection_id = OLD.connection_id
      AND ca.accrual_type = v_old_type
      AND ca.employee_id = v_old_emp
      AND (v_old_type = 'connection' OR ca.settlement_month = v_old_month);
  ELSIF v_old_type IS NOT NULL THEN
    DELETE FROM public.connection_accruals ca
    WHERE ca.connection_id = OLD.connection_id
      AND ca.accrual_type = v_old_type
      AND ca.employee_id = v_old_emp
      AND (v_old_type = 'connection' OR ca.settlement_month = v_old_month);
  END IF;

  IF v_new_type IS NOT NULL AND (v_old_type IS NULL OR NOT FOUND) THEN
    SELECT COALESCE(NEW.seller_phone, c.seller_phone) INTO v_seller
    FROM public.connections c WHERE c.connection_id = NEW.connection_id;
    IF v_seller IS NOT NULL AND EXISTS (SELECT 1 FROM public.sellers s WHERE s.seller_phone = v_seller) THEN
      INSERT INTO public.connection_accruals (
        connection_id, seller_phone, employee_id, accrual_type, settlement_month, amount, is_paid, notes
      ) VALUES (
        NEW.connection_id, v_seller, v_new_emp, v_new_type, v_new_month, NEW.amount,
        false, COALESCE(NEW.note, NEW.comment)
      )
      ON CONFLICT (connection_id, accrual_type, settlement_month, employee_id) DO UPDATE
        SET amount = EXCLUDED.amount, notes = COALESCE(EXCLUDED.notes, connection_accruals.notes), updated_at = now();
    END IF;
  END IF;

  PERFORM set_config('crm.payroll_sync', '', true);
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER trg_sync_employee_payout_to_conn_accrual
AFTER INSERT OR UPDATE OR DELETE ON public.employee_payouts
FOR EACH ROW EXECUTE FUNCTION public.fn_sync_employee_payout_to_conn_accrual();

-- Начисления журнала ЗП без пары в реестре подключений (записанные только в журнал) — дополняем реестр
DO $$
BEGIN
  PERFORM set_config('crm.payroll_sync', 'on', true);
  INSERT INTO public.connection_accruals (
    connection_id, seller_phone, employee_id, accrual_type, settlement_month, amount, is_paid, notes
  )
  SELECT DISTINCT ON (ep.connection_id, t.accrual_type, t.month, t.emp)
    ep.connection_id,
    COALESCE(ep.seller_phone, c.seller_phone),
    t.emp,
    t.accrual_type,
    t.month,
    ep.amount,
    false,
    COALESCE(ep.note, ep.comment)
  FROM public.employee_payouts ep
  JOIN public.connections c ON c.connection_id = ep.connection_id
  CROSS JOIN LATERAL (
    SELECT
      CASE WHEN ep.operation_type = 'accrual_connection' THEN 'connection' ELSE 'maintenance' END AS accrual_type,
      COALESCE(NULLIF(ep.settlement_month, ''), ep.accrual_month) AS month,
      COALESCE(ep.employee_id, ep.user_id) AS emp
  ) t
  WHERE ep.operation_sign = '+'
    AND ep.operation_type IN ('accrual_connection', 'accrual_maintenance')
    AND EXISTS (SELECT 1 FROM public.sellers s WHERE s.seller_phone = COALESCE(ep.seller_phone, c.seller_phone))
    AND NOT EXISTS (
      SELECT 1 FROM public.connection_accruals ca
      WHERE ca.connection_id = ep.connection_id
        AND ca.accrual_type = t.accrual_type
        AND ca.employee_id = t.emp
        AND (t.accrual_type = 'connection' OR ca.settlement_month = t.month)
    )
  ORDER BY ep.connection_id, t.accrual_type, t.month, t.emp, ep.created_at
  ON CONFLICT (connection_id, accrual_type, settlement_month, employee_id) DO NOTHING;
  PERFORM set_config('crm.payroll_sync', '', true);
END $$;

-- Одно начисление за подключение у сотрудника и одно сопровождение в месяц
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_payouts_connection_bonus
  ON public.employee_payouts (connection_id, (COALESCE(employee_id, user_id)))
  WHERE connection_id IS NOT NULL AND operation_type = 'accrual_connection';

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_payouts_connection_maintenance
  ON public.employee_payouts (connection_id, (COALESCE(employee_id, user_id)), (COALESCE(NULLIF(settlement_month, ''), accrual_month)))
  WHERE connection_id IS NOT NULL AND operation_type = 'accrual_maintenance';

-- ------------------------------------------------------------------------------
-- 5. Выплата закрывает только неоплаченные начисления этого сотрудника
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_employee_payout_atomic(
  p_user_id uuid,
  p_accrual_month character varying,
  p_payout_date date,
  p_amount numeric,
  p_payout_category payout_category_type,
  p_payment_method character varying,
  p_comment text,
  p_created_by uuid,
  p_operation_type character varying DEFAULT 'payout'::character varying,
  p_settlement_month character varying DEFAULT NULL::character varying,
  p_accrual_ids uuid[] DEFAULT NULL::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_locked_user RECORD;
  v_new_payout_id UUID;
  v_eff_settlement_month VARCHAR(7);
  v_eff_operation_type VARCHAR(20);
  v_requested INT;
  v_marked INT;
BEGIN
  SELECT user_id, full_name, is_active
  INTO v_locked_user
  FROM public.users
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Сотрудник не найден';
  END IF;

  IF NOT v_locked_user.is_active THEN
    RAISE EXCEPTION 'Невозможно оформить выплату заблокированному сотруднику';
  END IF;

  v_eff_settlement_month := COALESCE(p_settlement_month, p_accrual_month);
  v_eff_operation_type := COALESCE(p_operation_type, CASE WHEN p_payout_category = 'удержание' THEN 'deduction' ELSE 'payout' END);

  INSERT INTO public.employee_payouts (
    user_id, employee_id, accrual_month, settlement_month, payout_date, amount, payout_category,
    operation_type, payment_method, comment, description, created_by, created_at
  ) VALUES (
    p_user_id, p_user_id, p_accrual_month, v_eff_settlement_month, p_payout_date, p_amount, p_payout_category,
    v_eff_operation_type, p_payment_method, p_comment, p_comment, p_created_by, now()
  ) RETURNING payout_id INTO v_new_payout_id;

  IF p_accrual_ids IS NOT NULL AND array_length(p_accrual_ids, 1) > 0 THEN
    SELECT count(DISTINCT x) INTO v_requested FROM unnest(p_accrual_ids) AS x;

    UPDATE public.connection_accruals
    SET is_paid = true,
        payout_id = v_new_payout_id,
        paid_at = now()
    WHERE id = ANY(p_accrual_ids)
      AND employee_id = p_user_id
      AND is_paid = false
      AND payout_id IS NULL;
    GET DIAGNOSTICS v_marked = ROW_COUNT;

    IF v_marked <> v_requested THEN
      RAISE EXCEPTION 'Часть выбранных начислений принадлежит другому сотруднику или уже выплачена — выплата не проведена';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'payout_id', v_new_payout_id
  );
END;
$$;

-- Версия с видом и знаком операции (019): ее вызывает «Операции по ЗП» (createPayout).
-- Логика 019 сохранена; дата по умолчанию — по Бишкеку, начисления закрываются только свои и неоплаченные.
CREATE OR REPLACE FUNCTION public.process_employee_payout_atomic(
  p_user_id UUID,
  p_accrual_month VARCHAR(7),
  p_payout_date DATE,
  p_amount NUMERIC(12,2),
  p_payout_category public.payout_category_type DEFAULT 'выплата зп',
  p_payment_method VARCHAR(50) DEFAULT NULL,
  p_comment TEXT DEFAULT NULL,
  p_created_by UUID DEFAULT NULL,
  p_operation_type VARCHAR(40) DEFAULT 'payout',
  p_settlement_month VARCHAR(7) DEFAULT NULL,
  p_accrual_ids UUID[] DEFAULT NULL,
  p_operation_sign VARCHAR(1) DEFAULT NULL,
  p_connection_id UUID DEFAULT NULL,
  p_seller_phone VARCHAR(20) DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_locked_user RECORD;
  v_new_payout_id UUID;
  v_eff_settlement_month VARCHAR(7);
  v_eff_operation_type VARCHAR(40);
  v_eff_sign VARCHAR(1);
  v_eff_date DATE;
  v_eff_category public.payout_category_type;
  v_requested INT;
  v_marked INT;
BEGIN
  SELECT user_id, full_name, is_active
  INTO v_locked_user
  FROM public.users
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Сотрудник не найден';
  END IF;

  IF NOT v_locked_user.is_active THEN
    RAISE EXCEPTION 'Невозможно провести операцию для заблокированного сотрудника';
  END IF;

  v_eff_date := COALESCE(p_payout_date, public.bishkek_today());
  v_eff_settlement_month := COALESCE(p_settlement_month, p_accrual_month, to_char(v_eff_date, 'YYYY-MM'));
  v_eff_operation_type := COALESCE(p_operation_type, 'payout');

  -- Знак операции
  IF p_operation_sign IS NOT NULL THEN
    v_eff_sign := p_operation_sign;
  ELSIF v_eff_operation_type IN ('salary_base', 'bonus_other', 'accrual_connection', 'accrual_maintenance') THEN
    v_eff_sign := '+';
  ELSE
    v_eff_sign := '-';
  END IF;

  -- Категория
  IF v_eff_operation_type = 'advance' THEN
    v_eff_category := 'аванс';
  ELSIF v_eff_operation_type = 'deduction' OR v_eff_operation_type = 'fine' THEN
    v_eff_category := 'удержание';
  ELSIF v_eff_operation_type IN ('salary_base', 'accrual_maintenance') THEN
    v_eff_category := 'прочие начисления';
  ELSIF v_eff_operation_type IN ('bonus_other', 'accrual_connection') THEN
    v_eff_category := 'бонус';
  ELSE
    v_eff_category := COALESCE(p_payout_category, 'выплата зп');
  END IF;

  INSERT INTO public.employee_payouts (
    user_id, employee_id, accrual_month, settlement_month, actual_date, payout_date, amount,
    operation_sign, operation_type, payout_category, payment_method, connection_id, seller_phone,
    note, comment, description, status, created_by, created_at
  ) VALUES (
    p_user_id, p_user_id, v_eff_settlement_month, v_eff_settlement_month, v_eff_date, v_eff_date, p_amount,
    v_eff_sign, v_eff_operation_type, v_eff_category, p_payment_method, p_connection_id, p_seller_phone,
    p_comment, p_comment, p_comment, 'paid', COALESCE(p_created_by, p_user_id), now()
  ) RETURNING payout_id INTO v_new_payout_id;

  -- Выбранные начисления закрываются выплатой: только этого сотрудника и еще не оплаченные
  IF p_accrual_ids IS NOT NULL AND array_length(p_accrual_ids, 1) > 0 THEN
    SELECT count(DISTINCT x) INTO v_requested FROM unnest(p_accrual_ids) AS x;

    UPDATE public.connection_accruals
    SET is_paid = true,
        payout_id = v_new_payout_id,
        paid_at = now()
    WHERE id = ANY(p_accrual_ids)
      AND employee_id = p_user_id
      AND is_paid = false
      AND payout_id IS NULL;
    GET DIAGNOSTICS v_marked = ROW_COUNT;

    IF v_marked <> v_requested THEN
      RAISE EXCEPTION 'Часть выбранных начислений принадлежит другому сотруднику или уже выплачена — выплата не проведена';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'payout_id', v_new_payout_id,
    'operation_sign', v_eff_sign,
    'operation_type', v_eff_operation_type
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. Месяц бонуса — месяц подтверждения (по Бишкеку)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_connection_confirmation_month()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.confirmation_status = 'confirmed'
     AND (TG_OP = 'INSERT' OR OLD.confirmation_status IS DISTINCT FROM 'confirmed')
     AND (TG_OP = 'INSERT' OR NOT EXISTS (
       SELECT 1 FROM public.employee_payouts
       WHERE connection_id = NEW.connection_id AND operation_type = 'accrual_connection'
     )) THEN
    NEW.accrual_month := public.bishkek_month(now());
    NEW.maintenance_month_start := public.bishkek_next_month(now());
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_connection_confirmation_month
BEFORE INSERT OR UPDATE OF confirmation_status ON public.connections
FOR EACH ROW EXECUTE FUNCTION public.fn_connection_confirmation_month();

-- Начисление за подключение при подтверждении: месяц и даты по Бишкеку
CREATE OR REPLACE FUNCTION public.fn_connection_auto_accrual()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fee NUMERIC(12, 2);
  v_rate NUMERIC(12, 2);
  v_month VARCHAR(7);
  v_label TEXT;
  v_seller_store TEXT;
  v_users UUID[];
  v_n INT;
  v_i INT;
  v_share NUMERIC(12, 2);
  v_share_label TEXT;
BEGIN
  IF NEW.manager_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Начисление только после подтверждения администратором (037)
  IF COALESCE(NEW.confirmation_status, 'confirmed') <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  -- Повторное срабатывание только при смене куратора или статуса
  IF TG_OP = 'UPDATE'
     AND NEW.manager_id IS NOT DISTINCT FROM OLD.manager_id
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.confirmation_status IS NOT DISTINCT FROM OLD.confirmation_status THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.status, '') IN ('отменен', 'отменён') OR NEW.client_status::text = 'отменен' THEN
    RETURN NEW;
  END IF;

  -- Начисление за подключение по этому подключению уже есть
  IF EXISTS (
    SELECT 1 FROM public.employee_payouts
    WHERE connection_id = NEW.connection_id AND operation_type = 'accrual_connection'
  ) THEN
    RETURN NEW;
  END IF;

  -- Ставка за подключение: как в accrue_connection_bonuses_v2
  v_fee := COALESCE(NULLIF(NEW.connection_fee, 0), NULLIF(NEW.connection_fee_amount, 0), 0);
  IF v_fee <= 0 AND COALESCE(NEW.plan_price, 0) > 0 THEN
    v_fee := ROUND(NEW.plan_price * COALESCE(NEW.connection_fee_percent, 30) / 100);
  END IF;
  IF v_fee <= 0 THEN
    SELECT COALESCE(rate_amount, 0) INTO v_rate
    FROM public.rates
    WHERE rate_type IN ('fixed', 'connection')
    ORDER BY created_at DESC LIMIT 1;
    v_fee := CASE WHEN COALESCE(v_rate, 0) > 0 THEN v_rate ELSE 500.00 END;
  END IF;

  -- Месяц подтверждения (061): accrual_month ставит trg_connection_confirmation_month
  v_month := COALESCE(NULLIF(NEW.accrual_month, ''), public.bishkek_month(now()));

  -- Порядок начислений (034): подключение не позже уже начисленного сопровождения
  IF public.payroll_connection_order_error('accrual_connection', v_month, NEW.seller_phone, NEW.connection_id) IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT s.store INTO v_seller_store FROM public.sellers s WHERE s.seller_phone = NEW.seller_phone;
  v_label := 'Бонус за подключение: '
    || COALESCE(NULLIF(v_seller_store, ''), NULLIF(NEW.store, ''), NULLIF(NEW.seller_name, ''), 'контрагент');

  -- Участники подключения (043): доли поровну
  v_users := public.connection_participants_of(NEW.connection_id);
  v_n := COALESCE(cardinality(v_users), 0);
  IF v_n = 0 THEN
    v_users := ARRAY[NEW.manager_id];
    v_n := 1;
  END IF;

  FOR v_i IN 1..v_n LOOP
    v_share := public.connection_split_amount(v_fee, v_n, v_i);
    v_share_label := v_label || CASE WHEN v_n > 1 THEN ' (доля ' || v_i || '/' || v_n || ')' ELSE '' END;

    INSERT INTO public.employee_payouts (
      user_id, employee_id, connection_id, seller_phone, seller_id,
      operation_sign, operation_type, payout_category, payment_method, amount,
      settlement_month, accrual_month, actual_date, payout_date, status,
      note, comment, created_by
    ) VALUES (
      v_users[v_i], v_users[v_i], NEW.connection_id, NEW.seller_phone, NEW.seller_phone,
      '+', 'accrual_connection', 'бонус', 'система', v_share,
      v_month, v_month, public.bishkek_today(), public.bishkek_today(), 'completed',
      v_share_label, v_share_label, COALESCE(NEW.confirmed_by, NEW.assigned_by, NEW.manager_id)
    );

    -- Пару в реестре подключений создает обратная синхронизация (061); вставка оставлена как страховка
    INSERT INTO public.connection_accruals (
      connection_id, seller_phone, employee_id, accrual_type, settlement_month, amount, is_paid, notes
    ) VALUES (
      NEW.connection_id, NEW.seller_phone, v_users[v_i], 'connection', v_month, v_share, false, v_share_label
    )
    ON CONFLICT (connection_id, accrual_type, settlement_month, employee_id) DO NOTHING;
  END LOOP;

  -- Фактическая ставка сохраняется в подключении (как делает массовое начисление)
  UPDATE public.connections
  SET connection_fee = v_fee,
      connection_fee_amount = COALESCE(NULLIF(connection_fee_amount, 0), v_fee)
  WHERE connection_id = NEW.connection_id
    AND (COALESCE(connection_fee, 0) <= 0 OR COALESCE(connection_fee_amount, 0) <= 0);

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. Права на функции: только сервер (сервисный ключ)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'payroll_paid_accrual_ids',
        'payroll_accrual_is_paid',
        'connection_paid_accrual_ids',
        'connections_with_paid_accruals',
        'process_employee_payout_atomic'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
