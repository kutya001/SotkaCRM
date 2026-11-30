-- 057. Журнал изменений лидов и короткое имя сотрудника. Идемпотентна.
--  - lead_events — каждое создание и изменение лида: что было → что стало, кто и когда. Пишет триггер
--    базы, поэтому в журнал попадают все пути (таблица, канбан, массовые действия, привязка, API).
--    Автор: для сервисных запросов CRM — заголовок x-crm-actor (сервер ставит его после проверки прав),
--    для запросов сотрудника напрямую — get_current_crm_user_id(); иначе NULL («Система»).
--  - users.short_name — короткое имя для отображения в интерфейсе (полное ФИО остается для документов).

-- 1. Журнал изменений лидов
CREATE TABLE IF NOT EXISTS public.lead_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(lead_id) ON DELETE CASCADE,
  actor_id UUID NULL,
  event_type TEXT NOT NULL,
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT lead_events_type_chk CHECK (event_type IN ('created', 'updated'))
);

COMMENT ON TABLE public.lead_events IS 'Журнал изменений лидов: changes = {поле: [было, стало]}; пишет триггер trg_leads_log_event';

CREATE INDEX IF NOT EXISTS idx_lead_events_lead_created ON public.lead_events (lead_id, created_at DESC);

ALTER TABLE public.lead_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'lead_events' AND policyname = 'lead_events_select'
  ) THEN
    CREATE POLICY lead_events_select ON public.lead_events
      FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.leads l WHERE l.lead_id = lead_events.lead_id));
  END IF;
END $$;

-- 2. Автор изменения
CREATE OR REPLACE FUNCTION public.lead_events_actor()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers jsonb;
  v_claims jsonb;
  v_actor text;
BEGIN
  BEGIN
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN others THEN
    v_headers := NULL;
  END;
  BEGIN
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  EXCEPTION WHEN others THEN
    v_claims := NULL;
  END;

  -- Заголовку верим только у сервисного ключа: его ставит сервер CRM после проверки прав
  IF coalesce(v_claims ->> 'role', '') = 'service_role' THEN
    v_actor := v_headers ->> 'x-crm-actor';
    IF v_actor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN v_actor::uuid;
    END IF;
    RETURN NULL;
  END IF;

  RETURN public.get_current_crm_user_id();
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- 3. Триггер: создание — начальные значения, изменение — только изменившиеся поля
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
    'meeting_at', 'next_contact_at', 'trial_until', 'cancel_reason', 'seller_phone'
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

CREATE OR REPLACE TRIGGER trg_leads_log_event
AFTER INSERT OR UPDATE ON public.leads
FOR EACH ROW EXECUTE FUNCTION public.leads_log_event();

-- 4. Короткое имя сотрудника
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS short_name VARCHAR(40) NULL;
COMMENT ON COLUMN public.users.short_name IS 'Короткое имя для интерфейса (меняет сам сотрудник или администратор); пусто — полное ФИО';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_short_name_len') THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_short_name_len CHECK (short_name IS NULL OR char_length(btrim(short_name)) BETWEEN 1 AND 40);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
