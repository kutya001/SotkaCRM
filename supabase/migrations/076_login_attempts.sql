-- ============================================================================
-- Миграция 076: общий счетчик попыток входа и ввода кода сброса пароля
-- ============================================================================
-- Лимит на логин (10 попыток за 10 минут) считался в памяти процесса: у каждого экземпляра сервера —
-- свой счетчик, и перебор пароля сдерживался слабее, чем задумано. Теперь счетчик один, в базе.
--
-- Ключ — SHA-256 (lib/auth/login-limit.ts): сам логин в таблице не хранится, потому что в поле «Логин»
-- по ошибке вводят и пароль. Отклоненная попытка в счетчик не попадает и блокировку не продлевает.
-- Миграция идемпотентна.

CREATE TABLE IF NOT EXISTS public.login_attempts (
  key text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
  attempts timestamptz[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_expires_at ON public.login_attempts (expires_at);

COMMENT ON TABLE public.login_attempts IS
  'Попытки входа и сброса пароля за последнее окно, по хешу логина (076). Пишет только crm_take_login_attempt.';

-- Только сервер: RLS включена без политик, у сотрудников и анонимов прав нет
ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.login_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.login_attempts TO service_role;

CREATE OR REPLACE FUNCTION public.crm_take_login_attempt(p_key text, p_limit integer, p_window_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempts timestamptz[];
  v_now timestamptz;
  v_window interval := make_interval(secs => p_window_seconds);
  v_allowed boolean;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'Неверные параметры лимита попыток';
  END IF;

  -- Строка блокируется: одновременные попытки на один логин считаются по очереди
  INSERT INTO login_attempts AS la (key, expires_at)
  VALUES (p_key, clock_timestamp() + v_window)
  ON CONFLICT (key) DO UPDATE SET key = EXCLUDED.key
  RETURNING la.attempts INTO v_attempts;

  v_now := clock_timestamp();
  v_attempts := ARRAY(SELECT t FROM unnest(v_attempts) AS t WHERE t > v_now - v_window ORDER BY t);
  v_allowed := cardinality(v_attempts) < p_limit;
  IF v_allowed THEN
    v_attempts := v_attempts || v_now;
  END IF;

  UPDATE login_attempts
  SET attempts = v_attempts, expires_at = v_attempts[cardinality(v_attempts)] + v_window
  WHERE key = p_key;

  -- Уборка устаревших строк — после своей блокировки и без ожидания чужих, чтобы не было взаимных блокировок
  DELETE FROM login_attempts
  WHERE key IN (
    SELECT key FROM login_attempts
    WHERE expires_at < v_now
    ORDER BY expires_at
    LIMIT 50
    FOR UPDATE SKIP LOCKED
  );

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'remaining', p_limit - least(cardinality(v_attempts), p_limit),
    -- до освобождения места: когда самая ранняя из учтенных попыток выйдет из окна
    'retry_after', CASE WHEN v_allowed THEN 0
      ELSE greatest(1, ceil(extract(epoch FROM v_attempts[1] + v_window - v_now)))::integer END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_take_login_attempt(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_take_login_attempt(text, integer, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
