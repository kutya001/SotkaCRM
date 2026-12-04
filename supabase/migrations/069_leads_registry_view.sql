-- 069. Серверный режим реестра лидов: представление для страницы, поиска, сортировки и фильтров. Идемпотентна.
--  - crm_leads_registry — лид и все, что реестр показывает и сортирует: дата следующего шага
--    (next_step_at — дата текущего статуса), имена ответственного и автора (короткое имя или ФИО),
--    код оператора (phone_prefix — первые 3 цифры национального номера, только для +996);
--  - читает только сервер (service_role) после проверки прав и области данных в коде:
--    маршрут GET /api/v1/leads сам ограничивает выборку своими лидами без leads.view_all;
--  - триграммные индексы для поиска подстроки по полям анкеты, Instagram и комментарию.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_leads_comment_trgm ON public.leads USING gin (comment gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_instagram_trgm ON public.leads USING gin (instagram gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_point_name_trgm ON public.leads USING gin (point_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_owner_name_trgm ON public.leads USING gin (owner_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_address_trgm ON public.leads USING gin (address gin_trgm_ops);

CREATE OR REPLACE VIEW public.crm_leads_registry
WITH (security_invoker = true) AS
SELECT
  l.lead_id,
  l.lead_id::text AS lead_id_text,
  l.client_name,
  l.phone,
  l.country_code,
  CASE WHEN l.country_code = '996' THEN left(regexp_replace(l.phone, '^0', ''), 3) END AS phone_prefix,
  l.status,
  l.status::text AS status_text,
  l.instagram,
  l.comment,
  l.created_by,
  l.assigned_to,
  l.seller_phone,
  l.linked_at,
  l.cancel_reason,
  l.cancelled_at,
  l.cancel_reason_code,
  l.meeting_at,
  l.next_contact_at,
  l.postponed_until,
  l.trial_until,
  l.point_name,
  l.owner_name,
  l.address,
  l.preferred_plan_id,
  l.created_at,
  l.updated_at,
  CASE l.status
    WHEN 'Встреча' THEN l.meeting_at
    WHEN 'Перезвонить' THEN l.next_contact_at
    WHEN 'Отложен' THEN l.postponed_until
    WHEN 'Пробный период' THEN l.trial_until
  END AS next_step_at,
  COALESCE(NULLIF(btrim(au.short_name), ''), au.full_name) AS assigned_name,
  au.full_name AS assigned_full_name,
  au.role AS assigned_role,
  au.color AS assigned_color,
  COALESCE(NULLIF(btrim(cu.short_name), ''), cu.full_name) AS created_name,
  cu.full_name AS created_full_name,
  cu.role AS created_role,
  cu.color AS created_color
FROM public.leads l
LEFT JOIN public.users au ON au.user_id = l.assigned_to
LEFT JOIN public.users cu ON cu.user_id = l.created_by;

COMMENT ON VIEW public.crm_leads_registry IS
  'Реестр лидов для серверного режима таблицы (поиск, сортировка, фильтры, страницы); читает только сервер после проверки прав';

REVOKE ALL ON public.crm_leads_registry FROM PUBLIC;
REVOKE ALL ON public.crm_leads_registry FROM anon, authenticated;
GRANT SELECT ON public.crm_leads_registry TO service_role;

NOTIFY pgrst, 'reload schema';
