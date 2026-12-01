-- 059. «Отложен»: дата возврата к клиенту, журнал изменений, права. Идемпотентна.
--  - postponed_until — когда вернуться к клиенту, обязательна для статуса «Отложен»;
--  - журнал lead_events (057) пишет и postponed_until;
--  - leads.status.Отложен — консультанту (администратор — через is_admin).

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS postponed_until TIMESTAMPTZ;
COMMENT ON COLUMN public.leads.postponed_until IS 'Когда вернуться к клиенту (статус «Отложен»)';

CREATE INDEX IF NOT EXISTS idx_leads_postponed_until ON public.leads (postponed_until) WHERE status = 'Отложен';

-- 1. Дата обязательна для «Встреча», «Перезвонить», «Отложен» и «Пробный период»
CREATE OR REPLACE FUNCTION public.leads_enforce_status_dates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status::text = 'Встреча' AND NEW.meeting_at IS NULL THEN
    RAISE EXCEPTION 'Для статуса «Встреча» укажите дату и время встречи'
      USING ERRCODE = 'P0001', HINT = 'meeting_at_required';
  END IF;
  IF NEW.status::text = 'Перезвонить' AND NEW.next_contact_at IS NULL THEN
    RAISE EXCEPTION 'Для статуса «Перезвонить» укажите дату следующего контакта'
      USING ERRCODE = 'P0001', HINT = 'next_contact_at_required';
  END IF;
  IF NEW.status::text = 'Отложен' AND NEW.postponed_until IS NULL THEN
    RAISE EXCEPTION 'Для статуса «Отложен» укажите, когда вернуться к клиенту'
      USING ERRCODE = 'P0001', HINT = 'postponed_until_required';
  END IF;
  IF NEW.status::text = 'Пробный период' AND NEW.trial_until IS NULL THEN
    RAISE EXCEPTION 'Для статуса «Пробный период» укажите дату окончания пробного периода'
      USING ERRCODE = 'P0001', HINT = 'trial_until_required';
  END IF;
  IF NEW.status::text <> 'Отмена' THEN
    NEW.cancel_reason_code := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_leads_status_dates
BEFORE INSERT OR UPDATE OF status, meeting_at, next_contact_at, postponed_until, trial_until, cancel_reason_code ON public.leads
FOR EACH ROW EXECUTE FUNCTION public.leads_enforce_status_dates();

-- 2. Журнал изменений (057): дата возврата тоже пишется
CREATE OR REPLACE FUNCTION public.leads_log_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb := to_jsonb(NEW);
  v_changes jsonb := '{}'::jsonb;
  v_field text;
  v_fields text[] := ARRAY[
    'status', 'assigned_to', 'client_name', 'phone', 'country_code', 'instagram',
    'point_name', 'owner_name', 'address', 'preferred_plan_id',
    'meeting_at', 'next_contact_at', 'postponed_until', 'trial_until', 'cancel_reason', 'seller_phone'
  ];
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOREACH v_field IN ARRAY v_fields LOOP
      IF v_new ? v_field AND jsonb_typeof(v_new -> v_field) <> 'null' THEN
        v_changes := v_changes || jsonb_build_object(v_field, jsonb_build_array(NULL, v_new -> v_field));
      END IF;
    END LOOP;
    INSERT INTO public.lead_events (lead_id, actor_id, event_type, changes)
    VALUES (NEW.lead_id, coalesce(public.lead_events_actor(), NEW.created_by), 'created', v_changes);
    RETURN NEW;
  END IF;

  v_old := to_jsonb(OLD);
  FOREACH v_field IN ARRAY v_fields LOOP
    IF (v_old -> v_field) IS DISTINCT FROM (v_new -> v_field) THEN
      v_changes := v_changes || jsonb_build_object(v_field, jsonb_build_array(v_old -> v_field, v_new -> v_field));
    END IF;
  END LOOP;

  IF v_changes <> '{}'::jsonb THEN
    INSERT INTO public.lead_events (lead_id, actor_id, event_type, changes)
    VALUES (NEW.lead_id, public.lead_events_actor(), 'updated', v_changes);
  END IF;
  RETURN NEW;
END;
$$;

-- 3. RLS UPDATE: консультант работает и с «Отложен» (API проверяет правила сам)
ALTER POLICY leads_update_policy ON public.leads
USING (
  (SELECT public.get_current_user_role()) = 'admin'::user_role
  OR ((SELECT public.get_current_user_role()) = 'smm'::user_role
      AND created_by = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Открыт'::lead_status, 'Нет ответа'::lead_status, 'Обработан'::lead_status]))
  OR ((SELECT public.get_current_user_role()) = 'consultant'::user_role
      AND assigned_to = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Нет ответа'::lead_status, 'Назначен'::lead_status, 'Встреча'::lead_status,
                              'Перезвонить'::lead_status, 'Отложен'::lead_status, 'Пробный период'::lead_status,
                              'Подписан'::lead_status, 'Отмена'::lead_status]))
)
WITH CHECK (
  (SELECT public.get_current_user_role()) = 'admin'::user_role
  OR ((SELECT public.get_current_user_role()) = 'smm'::user_role
      AND created_by = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Открыт'::lead_status, 'Нет ответа'::lead_status, 'Обработан'::lead_status, 'Отмена'::lead_status]))
  OR ((SELECT public.get_current_user_role()) = 'consultant'::user_role
      AND assigned_to = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Нет ответа'::lead_status, 'Назначен'::lead_status, 'Встреча'::lead_status,
                              'Перезвонить'::lead_status, 'Отложен'::lead_status, 'Пробный период'::lead_status,
                              'Подписан'::lead_status, 'Отмена'::lead_status]))
);

-- 4. Право на статус консультанту
INSERT INTO public.role_permissions (role_id, permission)
SELECT r.role_id, p.permission
FROM public.roles r
JOIN (VALUES ('consultant', 'leads.status.Отложен')) AS p(code, permission) ON p.code = r.code
ON CONFLICT (role_id, permission) DO NOTHING;

NOTIFY pgrst, 'reload schema';
