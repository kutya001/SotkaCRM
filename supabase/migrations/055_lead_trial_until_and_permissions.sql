-- 055. «Пробный период»: дата окончания, причина отмены «Не продлил после пробного периода»,
-- права на статус и на уточнение данных клиента. Идемпотентна.
--  - trial_until — дата окончания пробного периода, обязательна для статуса «Пробный период»;
--  - код причины отмены trial_not_renewed разрешает отдельная миграция 056 (замена CHECK);
--  - leads.status.Пробный период и leads.edit_details (имя клиента, точка, владелец, адрес, тариф) —
--    консультанту; номер телефона меняет только право leads.edit_phone (по умолчанию — администратор).

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS trial_until TIMESTAMPTZ;
COMMENT ON COLUMN public.leads.trial_until IS 'Окончание пробного периода на платформе (статус «Пробный период»)';

CREATE INDEX IF NOT EXISTS idx_leads_trial_until ON public.leads (trial_until) WHERE status = 'Пробный период';

-- 1. Дата обязательна для «Встреча», «Перезвонить» и «Пробный период»; код причины живет только в «Отмена»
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
BEFORE INSERT OR UPDATE OF status, meeting_at, next_contact_at, trial_until, cancel_reason_code ON public.leads
FOR EACH ROW EXECUTE FUNCTION public.leads_enforce_status_dates();

-- 2. RLS UPDATE: консультант работает и с «Пробным периодом» (API проверяет правила сам)
ALTER POLICY leads_update_policy ON public.leads
USING (
  (SELECT public.get_current_user_role()) = 'admin'::user_role
  OR ((SELECT public.get_current_user_role()) = 'smm'::user_role
      AND created_by = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Открыт'::lead_status, 'Нет ответа'::lead_status, 'Обработан'::lead_status]))
  OR ((SELECT public.get_current_user_role()) = 'consultant'::user_role
      AND assigned_to = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Нет ответа'::lead_status, 'Назначен'::lead_status, 'Встреча'::lead_status,
                              'Перезвонить'::lead_status, 'Пробный период'::lead_status, 'Подписан'::lead_status,
                              'Отмена'::lead_status]))
)
WITH CHECK (
  (SELECT public.get_current_user_role()) = 'admin'::user_role
  OR ((SELECT public.get_current_user_role()) = 'smm'::user_role
      AND created_by = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Открыт'::lead_status, 'Нет ответа'::lead_status, 'Обработан'::lead_status, 'Отмена'::lead_status]))
  OR ((SELECT public.get_current_user_role()) = 'consultant'::user_role
      AND assigned_to = (SELECT public.get_current_crm_user_id())
      AND status = ANY (ARRAY['Нет ответа'::lead_status, 'Назначен'::lead_status, 'Встреча'::lead_status,
                              'Перезвонить'::lead_status, 'Пробный период'::lead_status, 'Подписан'::lead_status,
                              'Отмена'::lead_status]))
);

-- 3. Права системным ролям (администратор имеет все через is_admin)
INSERT INTO public.role_permissions (role_id, permission)
SELECT r.role_id, p.permission
FROM public.roles r
JOIN (VALUES
  ('consultant', 'leads.status.Пробный период'),
  ('consultant', 'leads.edit_details')
) AS p(code, permission) ON p.code = r.code
ON CONFLICT (role_id, permission) DO NOTHING;

NOTIFY pgrst, 'reload schema';
