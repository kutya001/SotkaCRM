-- 056. Причина отмены «Не продлил после пробного периода» (код trial_not_renewed).
-- Отдельной миграцией: замена CHECK содержит DROP CONSTRAINT, а такие операторы через Supabase MCP
-- ждут ручного подтверждения. До применения API сохраняет такую отмену с кодом other и тем же текстом.

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_cancel_reason_code_check;
ALTER TABLE public.leads
  ADD CONSTRAINT leads_cancel_reason_code_check
  CHECK (cancel_reason_code IS NULL OR cancel_reason_code IN
    ('no_legal_entity', 'too_expensive', 'has_software', 'no_answer', 'not_target', 'trial_not_renewed', 'other'));

NOTIFY pgrst, 'reload schema';
