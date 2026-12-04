-- 070. Серверный режим реестра продавцов: представление для страницы, поиска, сортировки и фильтров
--      и счетчики вкладок и подписки по всему отбору. Идемпотентна.
--  - crm_sellers_registry — продавец и все, что реестр показывает и сортирует: консультант (короткое имя
--    или ФИО), привязанный лид (leads.seller_phone уникален), текущее подключение (самое свежее по assigned_at);
--  - crm_seller_registry_facets — числа вкладок «Все / Мои / Без консультанта», подписки и «Организации»,
--    варианты фильтров «Тариф подписки» и «Тариф», признак устаревших итогов Sotka — в области сотрудника;
--  - читает и вызывает только сервер (service_role) после проверки прав в коде.

CREATE OR REPLACE VIEW public.crm_sellers_registry
WITH (security_invoker = true) AS
SELECT
  s.seller_phone,
  s.seller_name,
  s.store,
  s.plan_id,
  s.plan_name,
  s.balance,
  s.moderation,
  s.is_active,
  s.registered_at,
  s.last_activity,
  s.employees_count,
  s.outlets_count,
  s.brands,
  s.organization_id,
  s.organization_seq,
  s.manager_id,
  s.synced_at,
  s.is_deleted_from_source,
  s.hq_topups_total,
  s.hq_charges_total,
  s.hq_tx_synced_at,
  s.subscription_state,
  s.hq_subscription_status,
  s.hq_tariff,
  s.hq_subscription_until,
  s.hq_subscription_synced_at,
  COALESCE(NULLIF(btrim(mu.short_name), ''), mu.full_name) AS manager_name,
  mu.full_name AS manager_full_name,
  mu.role AS manager_role,
  mu.login AS manager_login,
  mu.color AS manager_color,
  ll.lead_id AS linked_lead_id,
  ll.client_name AS linked_lead_client_name,
  ll.status AS linked_lead_status,
  ll.created_at AS linked_lead_created_at,
  cc.connection_id,
  cc.manager_id AS connection_manager_id,
  cc.confirmation_status AS connection_confirmation,
  cc.rejection_reason AS connection_rejection_reason
FROM public.sellers s
LEFT JOIN public.users mu ON mu.user_id = s.manager_id
LEFT JOIN public.leads ll ON ll.seller_phone = s.seller_phone
LEFT JOIN LATERAL (
  SELECT c.connection_id, c.manager_id, c.confirmation_status, c.rejection_reason
  FROM public.connections c
  WHERE c.seller_phone = s.seller_phone
  ORDER BY c.assigned_at DESC NULLS LAST, c.connection_id
  LIMIT 1
) cc ON true;

COMMENT ON VIEW public.crm_sellers_registry IS
  'Реестр продавцов для серверного режима таблицы (поиск, сортировка, фильтры, страницы); читает только сервер после проверки прав';

REVOKE ALL ON public.crm_sellers_registry FROM PUBLIC;
REVOKE ALL ON public.crm_sellers_registry FROM anon, authenticated;
GRANT SELECT ON public.crm_sellers_registry TO service_role;

-- Счетчики реестра продавцов в области сотрудника.
--  p_scope_user — NULL: все продавцы (sellers.view_all), иначе свои и свободные одобренные (как в реестре);
--  p_me — сотрудник для вкладки «Мои продавцы»;
--  p_others — false: «Прошедшие модерацию», true: «Другие» (на модерации, отклоненные, заблокированные).
-- Вкладки и подписка считаются в выбранной группе организаций, «Организации» и признак итогов — по всей области.
CREATE OR REPLACE FUNCTION public.crm_seller_registry_facets(
  p_scope_user uuid DEFAULT NULL,
  p_me uuid DEFAULT NULL,
  p_others boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH scoped AS (
    SELECT s.*,
           (s.moderation <> 'approved') = COALESCE(p_others, false) AS in_group
    FROM public.sellers s
    WHERE p_scope_user IS NULL
       OR s.manager_id = p_scope_user
       OR (s.manager_id IS NULL AND s.moderation = 'approved')
  )
  SELECT jsonb_build_object(
    'approved', count(*) FILTER (WHERE moderation = 'approved'),
    'others', count(*) FILTER (WHERE moderation <> 'approved'),
    'tab_all', count(*) FILTER (WHERE in_group),
    'tab_my', count(*) FILTER (WHERE in_group AND p_me IS NOT NULL AND manager_id = p_me),
    'tab_unassigned', count(*) FILTER (WHERE in_group AND manager_id IS NULL),
    'subscription_active', count(*) FILTER (WHERE in_group AND subscription_state = 'active'),
    'subscription_inactive', count(*) FILTER (WHERE in_group AND subscription_state = 'inactive'),
    'subscription_unknown', count(*) FILTER (WHERE in_group AND subscription_state = 'unknown'),
    'hq_tariffs', COALESCE(
      (SELECT jsonb_agg(t ORDER BY t) FROM (SELECT DISTINCT hq_tariff AS t FROM scoped WHERE NULLIF(btrim(hq_tariff), '') IS NOT NULL) x),
      '[]'::jsonb
    ),
    'plan_names', COALESCE(
      (SELECT jsonb_agg(t ORDER BY t) FROM (SELECT DISTINCT plan_name AS t FROM scoped WHERE NULLIF(btrim(plan_name), '') IS NOT NULL) x),
      '[]'::jsonb
    ),
    'hq_stale', COALESCE(bool_or(
      organization_id IS NOT NULL
      AND NOT COALESCE(is_deleted_from_source, false)
      AND (
        hq_tx_synced_at IS NULL
        OR hq_tx_synced_at < now() - interval '24 hours'
        OR hq_subscription_synced_at IS NULL
      )
    ), false)
  )
  FROM scoped;
$$;

COMMENT ON FUNCTION public.crm_seller_registry_facets(uuid, uuid, boolean) IS
  'Счетчики реестра продавцов (вкладки, подписка, организации), варианты фильтров тарифов и признак устаревших итогов Sotka; вызывает только сервер';

REVOKE ALL ON FUNCTION public.crm_seller_registry_facets(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_seller_registry_facets(uuid, uuid, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
