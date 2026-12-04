-- 067: синхронизация Sotka с курсором и единый формат номера продавца (пакет 7б).
--
-- 1. sotka_sync_state — где остановилась синхронизация продавцов. Реестр Sotka проходится страницами;
--    если запуск не уложился в бюджет времени (Vercel ограничивает длительность функции), следующий
--    запуск — кнопкой «Синхронизировать» или ежедневным Vercel Cron — продолжает с next_offset, а не с нуля.
--    Пишет и читает только сервер (lib/services/sotka-sync.ts) сервисным клиентом.
-- 2. Ключ продавца — «+996XXXXXXXXX» (formatSellerPhone). Сообщения базы дописывали к нему еще один «+»
--    («Продавец ++996…»): link_lead_to_seller и Telegram-уведомление о добавлении в подключение
--    теперь убирают ведущий «+» перед своим (ltrim).
-- Функции только заменяются (CREATE OR REPLACE), права на них сохраняются.

-- ---------------------------------------------------------------------------
-- 1. Курсор синхронизации
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sotka_sync_state (
  key text PRIMARY KEY,
  next_offset integer NOT NULL DEFAULT 0 CHECK (next_offset >= 0),
  total integer,
  last_run_at timestamptz,
  last_done_at timestamptz,
  last_full_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.sotka_sync_state IS
  'Курсор синхронизации с Sotka HQ: с какого смещения продолжить следующий запуск (ключ sellers).';
COMMENT ON COLUMN public.sotka_sync_state.next_offset IS 'Смещение следующей страницы реестра; 0 — следующий запуск с начала';
COMMENT ON COLUMN public.sotka_sync_state.total IS 'Всего записей в реестре Sotka на момент запуска';
COMMENT ON COLUMN public.sotka_sync_state.last_done_at IS 'Когда реестр в последний раз пройден до конца';
COMMENT ON COLUMN public.sotka_sync_state.last_full_at IS 'Когда реестр в последний раз пройден целиком за один проход (с отметкой удаленных)';
COMMENT ON COLUMN public.sotka_sync_state.last_error IS 'Ошибка последнего запуска (пусто — без ошибки)';

-- Только сервер: RLS включена без политик, у сотрудников и анонимов прав нет
ALTER TABLE public.sotka_sync_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sotka_sync_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.sotka_sync_state TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Привязка лида к продавцу: номер в ошибках без двойного «+»
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.link_lead_to_seller(p_lead_id uuid, p_seller_phone character varying, p_user_id uuid DEFAULT NULL::uuid, p_manager_id uuid DEFAULT NULL::uuid, p_assigned_by uuid DEFAULT NULL::uuid, p_confirmation_status text DEFAULT 'confirmed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lead RECORD;
  v_seller RECORD;
  v_collision_lead RECORD;
  v_manager_id UUID;
  v_now TIMESTAMPTZ := now();
BEGIN
  SELECT * INTO v_lead FROM public.leads WHERE lead_id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Лид не найден в системе');
  END IF;
  IF v_lead.seller_phone IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Этот лид уже связан с продавцом +' || ltrim(v_lead.seller_phone, '+'));
  END IF;
  IF v_lead.status = 'Отмена' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Нельзя привязать отмененный лид');
  END IF;

  SELECT seller_phone INTO v_seller FROM public.sellers WHERE seller_phone = p_seller_phone FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Продавец не найден в базе данных Sotka');
  END IF;

  SELECT lead_id, client_name INTO v_collision_lead
  FROM public.leads WHERE seller_phone = p_seller_phone LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Продавец +' || ltrim(p_seller_phone, '+') || ' уже привязан к другому лиду («' || v_collision_lead.client_name || '»)');
  END IF;

  v_manager_id := COALESCE(p_manager_id, v_lead.assigned_to, p_assigned_by, p_user_id);

  UPDATE public.leads
  SET seller_phone = p_seller_phone,
      status = 'Подписан',
      linked_at = v_now,
      assigned_to = v_manager_id,
      updated_at = v_now
  WHERE lead_id = p_lead_id;

  RETURN jsonb_build_object(
    'success', true,
    'lead_id', p_lead_id,
    'seller_phone', p_seller_phone,
    'manager_id', v_manager_id
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Telegram «Вы добавлены в подключение»: номер без двойного «+»
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_telegram_on_participant_added()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_conn RECORD;
  v_adder TEXT;
  v_n INT;
  v_share NUMERIC(12, 2);
BEGIN
  IF NEW.added_by IS NOT NULL AND NEW.added_by = NEW.user_id THEN
    RETURN NEW;
  END IF;
  SELECT c.seller_name, c.seller_phone, c.store, c.confirmation_status, c.accrual_month
  INTO v_conn
  FROM public.connections c WHERE c.connection_id = NEW.connection_id;
  IF NOT FOUND OR COALESCE(v_conn.confirmation_status, 'confirmed') <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  v_n := COALESCE(cardinality(public.connection_participants_of(NEW.connection_id)), 1);
  SELECT COALESCE(SUM(amount), 0) INTO v_share
  FROM public.employee_payouts
  WHERE connection_id = NEW.connection_id
    AND operation_type = 'accrual_connection'
    AND operation_sign = '+'
    AND COALESCE(employee_id, user_id) = NEW.user_id;
  IF NEW.added_by IS NOT NULL THEN
    SELECT full_name INTO v_adder FROM public.users WHERE user_id = NEW.added_by;
  END IF;

  PERFORM public.telegram_enqueue(
    NEW.user_id,
    'connections',
    'Вы добавлены в подключение',
    'Продавец: ' || COALESCE(NULLIF(v_conn.seller_name, ''), '—')
      || E'\nТелефон: +' || ltrim(v_conn.seller_phone, '+')
      || E'\nМагазин: ' || COALESCE(NULLIF(v_conn.store, ''), '—')
      || E'\nУчастников: ' || v_n || ' — бонусы делятся поровну'
      || CASE WHEN COALESCE(v_share, 0) > 0
           THEN E'\nНачислено: +' || public.telegram_format_amount(v_share) || ' сом (' || COALESCE(v_conn.accrual_month, '—') || ')'
           ELSE '' END
      || CASE WHEN v_adder IS NOT NULL THEN E'\nДобавил: ' || v_adder ELSE '' END
  );
  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';
