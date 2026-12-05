-- 071. Динамика статусов лидов для аналитики: сколько смен статуса в день сделал каждый сотрудник,
--      на какой статус и по каким лидам. Источник — журнал lead_events (057): changes->'status' = [было, стало],
--      actor_id — кто сделал (создание лида — переход в начальный статус). Идемпотентна.
--  - crm_lead_status_dynamics — ячейки «день (по Бишкеку) × сотрудник × новый статус» и итоги по сотрудникам;
--  - crm_lead_status_leads — лиды сотрудника за период с его переходами статусов (страницами);
--  - вызывает только сервер (service_role) после проверки прав в коде.

-- Выборки смен статуса по времени и по сотруднику
CREATE INDEX IF NOT EXISTS idx_lead_events_status_created
  ON public.lead_events (created_at) WHERE changes ? 'status';
CREATE INDEX IF NOT EXISTS idx_lead_events_status_actor
  ON public.lead_events (actor_id, created_at) WHERE changes ? 'status';

-- Ячейки динамики за период.
--  p_from / p_to — границы отметок времени включительно (NULL — без границы);
--  p_actor — только этот сотрудник (NULL — все).
-- Ответ: cells — [день, сотрудник, статус, число] без нулевых ячеек; actors — [сотрудник, лидов затронуто,
-- лидов создано]; leads — лидов затронуто всего; journal_start — с какого момента ведется журнал.
CREATE OR REPLACE FUNCTION public.crm_lead_status_dynamics(
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_actor uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH ev AS (
    SELECT
      (e.created_at AT TIME ZONE 'Asia/Bishkek')::date AS day,
      e.actor_id,
      e.changes -> 'status' ->> 1 AS status,
      e.lead_id,
      e.event_type
    FROM public.lead_events e
    WHERE e.changes ? 'status'
      AND (p_from IS NULL OR e.created_at >= p_from)
      AND (p_to IS NULL OR e.created_at <= p_to)
      AND (p_actor IS NULL OR e.actor_id = p_actor)
  )
  SELECT jsonb_build_object(
    'cells', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(c.day, c.actor_id, c.status, c.n) ORDER BY c.day, c.actor_id, c.status)
      FROM (
        SELECT day, actor_id, status, count(*) AS n
        FROM ev
        WHERE status IS NOT NULL
        GROUP BY day, actor_id, status
      ) c
    ), '[]'::jsonb),
    'actors', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(a.actor_id, a.leads, a.created) ORDER BY a.actor_id)
      FROM (
        SELECT actor_id, count(DISTINCT lead_id) AS leads, count(*) FILTER (WHERE event_type = 'created') AS created
        FROM ev
        GROUP BY actor_id
      ) a
    ), '[]'::jsonb),
    'leads', (SELECT count(DISTINCT lead_id) FROM ev),
    'journal_start', (SELECT min(created_at) FROM public.lead_events)
  );
$$;

COMMENT ON FUNCTION public.crm_lead_status_dynamics(timestamptz, timestamptz, uuid) IS
  'Динамика смен статуса лидов: день по Бишкеку × сотрудник × новый статус (lead_events, 057); вызывает только сервер';

REVOKE ALL ON FUNCTION public.crm_lead_status_dynamics(timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_lead_status_dynamics(timestamptz, timestamptz, uuid) TO service_role;

-- Лиды сотрудника за период: каждый лид — с переходами статуса, которые сделал этот сотрудник.
--  p_status — только лиды, переведенные им в этот статус (NULL — любые смены);
--  p_lead_scope — только лиды, где этот сотрудник ответственный или автор (NULL — все лиды);
--  порядок — по последнему подходящему переходу, новые сверху; p_limit до 200.
CREATE OR REPLACE FUNCTION public.crm_lead_status_leads(
  p_actor uuid,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_lead_scope uuid DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH ev AS (
    SELECT
      e.lead_id,
      e.created_at,
      e.event_type,
      e.changes -> 'status' ->> 0 AS from_status,
      e.changes -> 'status' ->> 1 AS to_status
    FROM public.lead_events e
    WHERE e.changes ? 'status'
      AND e.actor_id = p_actor
      AND (p_from IS NULL OR e.created_at >= p_from)
      AND (p_to IS NULL OR e.created_at <= p_to)
  ),
  matched AS (
    SELECT ev.lead_id, max(ev.created_at) AS last_at
    FROM ev
    WHERE p_status IS NULL OR ev.to_status = p_status
    GROUP BY ev.lead_id
  ),
  scoped AS (
    SELECT m.lead_id, m.last_at, l.client_name, l.phone, l.country_code, l.status, l.assigned_to
    FROM matched m
    JOIN public.leads l ON l.lead_id = m.lead_id
    WHERE p_lead_scope IS NULL OR l.assigned_to = p_lead_scope OR l.created_by = p_lead_scope
  ),
  page AS (
    SELECT *
    FROM scoped
    ORDER BY last_at DESC, lead_id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM scoped),
    'items', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'lead_id', p.lead_id,
          'client_name', p.client_name,
          'phone', p.phone,
          'country_code', p.country_code,
          'status', p.status,
          'assigned_to', p.assigned_to,
          'last_at', p.last_at,
          'changes', (
            SELECT jsonb_agg(
              jsonb_build_object('at', ev.created_at, 'from', ev.from_status, 'to', ev.to_status, 'created', ev.event_type = 'created')
              ORDER BY ev.created_at
            )
            FROM ev
            WHERE ev.lead_id = p.lead_id
          )
        )
        ORDER BY p.last_at DESC, p.lead_id
      )
      FROM page p
    ), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.crm_lead_status_leads(uuid, timestamptz, timestamptz, text, uuid, integer, integer) IS
  'Лиды сотрудника за период с его переходами статуса (lead_events, 057), страницами; вызывает только сервер';

REVOKE ALL ON FUNCTION public.crm_lead_status_leads(uuid, timestamptz, timestamptz, text, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_lead_status_leads(uuid, timestamptz, timestamptz, text, uuid, integer, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
