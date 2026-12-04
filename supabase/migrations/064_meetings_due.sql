-- 064: «На сегодня» — и прошедшие встречи без итога.
--
-- Вкладка «На сегодня» показывала только сегодняшние встречи: вчерашняя встреча в статусе «Встреча»
-- пропадала из рабочего списка, и итог никто не вносил. Теперь в нее входят встречи сегодня и прошедшие
-- (как звонки, возвраты к клиенту и пробные периоды — сегодня и просроченные).
-- crm_lead_counts (063) отдает новый счетчик meetings_due; meetings_today остается.
-- Функция заменяется с той же сигнатурой, ничего не удаляется (применяется через MCP без подтверждения).

CREATE OR REPLACE FUNCTION public.crm_lead_counts(
  p_user_id uuid DEFAULT NULL,
  p_scope text DEFAULT 'any',
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH bounds AS (
    SELECT
      (date_trunc('day', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') AS day_start,
      (date_trunc('week', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') AS week_start,
      (date_trunc('month', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek') AS month_start
  ),
  l AS (
    SELECT
      ld.status::text AS status,
      ld.meeting_at,
      ld.next_contact_at,
      ld.postponed_until,
      ld.trial_until,
      ld.cancel_reason_code,
      ld.created_at
    FROM public.leads ld
    WHERE (
        p_user_id IS NULL
        OR (p_scope = 'assigned' AND ld.assigned_to = p_user_id)
        OR (p_scope = 'created' AND ld.created_by = p_user_id)
        OR (COALESCE(p_scope, 'any') NOT IN ('assigned', 'created')
            AND (ld.assigned_to = p_user_id OR ld.created_by = p_user_id))
      )
      AND (p_from IS NULL OR ld.created_at >= p_from)
      AND (p_to IS NULL OR ld.created_at <= p_to)
  ),
  by_status AS (
    SELECT status, count(*)::int AS n FROM l GROUP BY status
  ),
  reasons AS (
    SELECT COALESCE(NULLIF(cancel_reason_code, ''), 'unknown') AS code, count(*)::int AS n
    FROM l
    WHERE status = 'Отмена'
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM l),
    'by_status', COALESCE((SELECT jsonb_object_agg(status, n) FROM by_status), '{}'::jsonb),
    'callback_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Перезвонить' AND l.next_contact_at < b.day_start + interval '1 day'
    ),
    'meetings_today', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Встреча' AND l.meeting_at >= b.day_start AND l.meeting_at < b.day_start + interval '1 day'
    ),
    'meetings_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Встреча' AND l.meeting_at < b.day_start + interval '1 day'
    ),
    'postponed_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Отложен' AND l.postponed_until < b.day_start + interval '1 day'
    ),
    'trial_due', (
      SELECT count(*) FROM l, bounds b
      WHERE l.status = 'Пробный период' AND l.trial_until < b.day_start + interval '1 day'
    ),
    'created_today', (SELECT count(*) FROM l, bounds b WHERE l.created_at >= b.day_start),
    'created_week', (SELECT count(*) FROM l, bounds b WHERE l.created_at >= b.week_start),
    'created_month', (SELECT count(*) FROM l, bounds b WHERE l.created_at >= b.month_start),
    'cancel_reasons', COALESCE((SELECT jsonb_object_agg(code, n) FROM reasons), '{}'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.crm_lead_counts(uuid, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_lead_counts(uuid, text, timestamptz, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
