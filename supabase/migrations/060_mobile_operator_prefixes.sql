-- 060. Коды мобильных операторов Кыргызстана, которые правит администратор. Идемпотентна.
--  - строка на оператора (beeline, o, mega): список кодов — первых 3 цифр национального номера;
--  - нет строки — оператор определяется по кодам по умолчанию из кода (lib/utils/phone.ts);
--  - читают все вошедшие сотрудники (метка оператора, фильтр в «Лидах»), пишет только сервер
--    после проверки права leads.operators (сервисный ключ, политик записи нет).

CREATE TABLE IF NOT EXISTS public.mobile_operator_prefixes (
  operator_id TEXT PRIMARY KEY,
  prefixes TEXT[] NOT NULL DEFAULT '{}'::text[],
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mobile_operator_prefixes_operator_chk CHECK (operator_id IN ('beeline', 'o', 'mega')),
  CONSTRAINT mobile_operator_prefixes_codes_chk CHECK (array_to_string(prefixes, ',') ~ '^([0-9]{3}(,[0-9]{3})*)?$')
);

COMMENT ON TABLE public.mobile_operator_prefixes IS 'Коды мобильных операторов Кыргызстана (первые 3 цифры номера), правки администратора; нет строки — коды по умолчанию';
COMMENT ON COLUMN public.mobile_operator_prefixes.prefixes IS 'Коды из 3 цифр, например {700,701,500}';

ALTER TABLE public.mobile_operator_prefixes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'mobile_operator_prefixes' AND policyname = 'mobile_operator_prefixes_select'
  ) THEN
    CREATE POLICY mobile_operator_prefixes_select ON public.mobile_operator_prefixes
      FOR SELECT TO authenticated
      USING (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
