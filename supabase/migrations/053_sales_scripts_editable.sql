-- 053. Шаблоны скриптов продаж и тарифы для них — правки администратора.
-- Шаблоны по умолчанию живут в коде (lib/sales/scripts.ts, lib/sales/tariffs.ts); здесь хранятся
-- только изменения: правка стандартного шаблона (тот же script_id), скрытие (is_active = false),
-- свои шаблоны (is_custom = true) и измененные параметры тарифов. Запись — сервисным клиентом
-- после проверки права leads.scripts_manage; чтение — всем вошедшим.

CREATE TABLE IF NOT EXISTS public.sales_scripts (
  script_id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'Открыт',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_custom BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sales_scripts_id_chk CHECK (script_id ~ '^[a-z0-9-]{2,80}$'),
  CONSTRAINT sales_scripts_category_chk CHECK (category IN ('Знакомство', 'О платформе', 'Тарифы', 'Квалификация', 'Возражения', 'Встреча', 'Оплата и запуск')),
  CONSTRAINT sales_scripts_stage_chk CHECK (stage IN ('Открыт', 'Обработан', 'Назначен', 'Подписан')),
  CONSTRAINT sales_scripts_title_len CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  CONSTRAINT sales_scripts_body_len CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000)
);

COMMENT ON TABLE public.sales_scripts IS 'Правки шаблонов скриптов продаж и свои шаблоны администратора (стандартные — в коде)';

CREATE TABLE IF NOT EXISTS public.sales_tariffs (
  tariff_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price NUMERIC(12,2) NOT NULL,
  period_days INTEGER NOT NULL DEFAULT 30,
  points INTEGER NOT NULL,
  employees INTEGER NOT NULL,
  messages_per_month INTEGER NULL,
  modules TEXT[] NOT NULL DEFAULT '{}',
  features TEXT[] NOT NULL DEFAULT '{}',
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sales_tariffs_id_chk CHECK (tariff_id IN ('basic', 'premium', 'business')),
  CONSTRAINT sales_tariffs_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  CONSTRAINT sales_tariffs_price_chk CHECK (price >= 0),
  CONSTRAINT sales_tariffs_period_chk CHECK (period_days BETWEEN 1 AND 366),
  CONSTRAINT sales_tariffs_points_chk CHECK (points BETWEEN 1 AND 1000),
  CONSTRAINT sales_tariffs_employees_chk CHECK (employees BETWEEN 1 AND 10000),
  CONSTRAINT sales_tariffs_messages_chk CHECK (messages_per_month IS NULL OR messages_per_month BETWEEN 0 AND 1000000)
);

COMMENT ON TABLE public.sales_tariffs IS 'Параметры тарифов для скриптов продаж и шпаргалки, измененные администратором';
COMMENT ON COLUMN public.sales_tariffs.messages_per_month IS 'Лимит отправки сообщений клиентам в месяц; NULL — не упоминается';

ALTER TABLE public.sales_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_tariffs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_scripts' AND policyname = 'sales_scripts_select') THEN
    CREATE POLICY sales_scripts_select ON public.sales_scripts FOR SELECT TO authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_tariffs' AND policyname = 'sales_tariffs_select') THEN
    CREATE POLICY sales_tariffs_select ON public.sales_tariffs FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
