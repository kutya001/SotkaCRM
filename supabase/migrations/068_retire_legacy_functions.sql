-- ============================================================================
-- Миграция 068: вывод из работы устаревших функций (пакет 9 «Чистка архитектуры»)
-- ============================================================================
-- link_lead_to_seller_legacy_4args / _5args — старые сигнатуры привязки лида (замена — link_lead_to_seller);
-- run_maintenance_billing — старый биллинг сопровождения (замена — движок crm_accrue_connections, 066,
-- кнопки «Начисления» и «Начислить выбранным»). Код CRM их больше не вызывает, другие функции и триггеры — тоже.
--
-- Функции не удаляются (удаление через Supabase MCP требует ручного подтверждения): у них отзывается право
-- вызова у всех ролей API, включая service_role. Вызвать их может только владелец (postgres).
-- Окончательно удалить можно вручную в SQL Editor (DB.md, раздел 58).
-- Миграция идемпотентна: отсутствующая функция пропускается.

DO $$
DECLARE
  fn regprocedure;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    to_regprocedure('public.link_lead_to_seller_legacy_4args(uuid, character varying, uuid, uuid)'),
    to_regprocedure('public.link_lead_to_seller_legacy_5args(uuid, character varying, uuid, uuid, uuid)'),
    to_regprocedure('public.run_maintenance_billing(character varying)')
  ]
  LOOP
    CONTINUE WHEN fn IS NULL;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn);
    EXECUTE format(
      'COMMENT ON FUNCTION %s IS %L',
      fn,
      'Устарела (миграция 068): не вызывается кодом CRM, право вызова отозвано у ролей API. Замена — '
        || CASE WHEN fn::text LIKE '%run_maintenance_billing%'
             THEN 'crm_accrue_connections (066).'
             ELSE 'link_lead_to_seller.'
           END
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
