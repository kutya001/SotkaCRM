-- 052. Анкета лида: название точки, имя владельца, адрес и желаемый тариф из справочника plans.
-- Идемпотентна: колонки IF NOT EXISTS, ограничения и индекс — с проверкой существования.

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS point_name TEXT NULL;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS owner_name TEXT NULL;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS address TEXT NULL;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS preferred_plan_id VARCHAR(50) NULL;

COMMENT ON COLUMN public.leads.point_name IS 'Название торговой точки (магазин, отдел)';
COMMENT ON COLUMN public.leads.owner_name IS 'Имя владельца точки, если отличается от контакта (client_name)';
COMMENT ON COLUMN public.leads.address IS 'Адрес точки: город, улица, ориентир';
COMMENT ON COLUMN public.leads.preferred_plan_id IS 'Тариф, который клиент хочет предварительно (справочник plans)';

DO $$
BEGIN
  -- Ссылка на справочник тарифов: удаление тарифа очищает выбор у лидов, переименование кода переносится
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_preferred_plan_id_fkey') THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_preferred_plan_id_fkey
      FOREIGN KEY (preferred_plan_id) REFERENCES public.plans(plan_id)
      ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_point_name_len') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_point_name_len CHECK (point_name IS NULL OR char_length(point_name) <= 200);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_owner_name_len') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_owner_name_len CHECK (owner_name IS NULL OR char_length(owner_name) <= 150);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_address_len') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_address_len CHECK (address IS NULL OR char_length(address) <= 300);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_leads_preferred_plan
  ON public.leads (preferred_plan_id)
  WHERE preferred_plan_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
