// Проверка пакета «Единый формат телефона и синхронизация Sotka с курсором» (миграция 067):
// один сервис синхронизации для кнопки и Vercel Cron, курсор продолжения, ключ продавца «+996…»
// во всех путях создания, поля Sotka только для чтения, номер без двойного «+».
// Запуск: node --experimental-strip-types scripts/verify-sotka-sync.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatSellerPhone } from '../lib/sotka/normalizers.ts';
import { leadPhoneKey, sellerPhoneVariants } from '../lib/leads/duplicates.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- Ключ продавца ------------------------------------------------------------------------------------------
{
  for (const raw of ['+996700123456', '996700123456', '700123456', '0700123456', '+996 (700) 12-34-56']) {
    assert.equal(formatSellerPhone(raw), '+996700123456', `формат ключа: ${raw}`);
  }
  assert.equal(formatSellerPhone(''), '');
  assert.equal(formatSellerPhone(null), '');
}

// --- Поиск продавца по номеру лида (дубль «номер уже у продавца») -------------------------------------------
{
  const key = leadPhoneKey('700123456', '996');
  assert.equal(key, '996700123456');
  const variants = sellerPhoneVariants(key, '700123456');
  assert.ok(variants.includes('+996700123456'), 'ключ продавца «+996…» — среди вариантов');
  assert.ok(variants.includes(formatSellerPhone('700123456')), 'совпадает с formatSellerPhone');
  assert.ok(variants.includes('996700123456'), 'старые записи без «+»');
  assert.ok(variants.includes('700123456'), 'национальный номер');
  assert.equal(new Set(variants).size, variants.length, 'без повторов');
  assert.deepEqual(sellerPhoneVariants('', null), []);
  assert.deepEqual(sellerPhoneVariants('996700123456'), ['+996700123456', '996700123456']);
  const svc = read('lib/services/lead-duplicates.ts');
  assert.ok(svc.includes('sellerPhoneVariants('), 'сервис дублей ищет продавца по всем вариантам номера');
}

// --- Один сервис синхронизации с курсором -------------------------------------------------------------------
{
  const sync = read('lib/services/sotka-sync.ts');
  assert.ok(sync.includes('export async function syncSotkaSellers('));
  assert.ok(sync.includes("from('sotka_sync_state')"), 'курсор в sotka_sync_state');
  assert.ok(!/manager_id:\s*s\./.test(sync), 'upsert не передает manager_id');
  assert.ok(sync.includes('if (fullPass)'), 'удаленные в Sotka помечаются только после полного прохода');
  assert.ok(sync.includes('ignoreDuplicates: true'), 'существующий тариф и его цену синхронизация не трогает');

  const action = read('lib/services/seller-management.ts');
  const cron = read('app/api/sync/sotka/route.ts');
  for (const [name, src] of [['lib/services/seller-management.ts', action], ['app/api/sync/sotka/route.ts', cron]]) {
    assert.ok(src.includes('syncSotkaSellers('), `${name}: через общий сервис`);
    assert.ok(!src.includes('fetchSellersOverview('), `${name}: своей выгрузки реестра нет`);
    assert.ok(!src.includes("from('sellers')\n      .upsert") && !src.includes(".from('sellers').upsert"), `${name}: свой upsert продавцов не пишет`);
  }
  assert.ok(read('app/api/v1/sellers/sync/route.ts').includes('next_offset'), 'ответ кнопки сообщает, где остановились');
  assert.ok(read('app/sellers/page.tsx').includes('синхронизация продолжится с этого места'), 'подсказка продолжить');
}

// --- Номер продавца в путях создания -----------------------------------------------------------------------
{
  for (const f of ['app/api/v1/sellers/route.ts', 'app/api/v1/connections/route.ts']) {
    const src = read(f);
    const post = src.slice(src.indexOf('export async function POST('));
    assert.ok(post.includes('formatSellerPhone('), `${f}: номер в формате ключа продавца`);
    assert.ok(!post.includes("seller_phone || '').replace(/\\D/g, '')"), `${f}: номер не обрезается до цифр`);
  }
  const notif = read('lib/services/connection-notifications.ts');
  assert.ok(!/`\+\$\{p\.seller_phone\}`/.test(notif), 'Telegram: без двойного «+»');
  assert.ok(!/`\+\$\{conn\.seller_phone\}`/.test(notif), 'Telegram: без двойного «+»');
}

// --- Поля Sotka только для чтения ---------------------------------------------------------------------------
{
  const src = read('app/api/v1/sellers/[id]/route.ts');
  const patch = src.slice(src.indexOf('export async function PATCH('), src.indexOf('export async function DELETE('));
  assert.ok(src.includes('SOTKA_SELLER_FIELDS'), 'список полей Sotka');
  for (const f of ['seller_name', 'store', 'plan_id', 'plan_name', 'moderation', 'is_active', 'brands', 'outlets_count', 'employees_count']) {
    assert.ok(src.slice(src.indexOf('SOTKA_SELLER_FIELDS = ['), src.indexOf('] as const;')).includes(`'${f}'`), `поле ${f} только для чтения`);
  }
  assert.ok(patch.includes("'SOTKA_FIELDS_READ_ONLY'"), 'правка полей Sotka отклоняется');
  assert.ok(patch.includes('меняются только синхронизацией'), 'русская ошибка');
  assert.ok(!patch.includes(".update(updates"), 'PATCH не пишет поля карточки');
}

// --- Миграция 067 -------------------------------------------------------------------------------------------
{
  const sql = read('supabase/migrations/067_sotka_sync_cursor_and_phone.sql');
  assert.ok(!/\b(DROP|DELETE|TRUNCATE)\b/i.test(sql), 'без DROP/DELETE/TRUNCATE (MCP ждет ручного подтверждения)');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.sotka_sync_state'));
  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('REVOKE ALL ON TABLE public.sotka_sync_state FROM PUBLIC, anon, authenticated'));
  assert.ok(sql.includes('GRANT ALL ON TABLE public.sotka_sync_state TO service_role'));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.link_lead_to_seller('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.trg_telegram_on_participant_added('));
  assert.ok(sql.includes("'Продавец +' || ltrim(p_seller_phone, '+')"), 'ошибка привязки без двойного «+»');
  assert.ok(sql.includes("'Этот лид уже связан с продавцом +' || ltrim(v_lead.seller_phone, '+')"));
  assert.ok(sql.includes("Телефон: +' || ltrim(v_conn.seller_phone, '+')"), 'Telegram без двойного «+»');
  assert.ok(!/\+'\s*\|\|\s*[a-z_.]*seller_phone/.test(sql), 'нигде не дописывается «+» к ключу');
  assert.ok(sql.includes("NOTIFY pgrst, 'reload schema'"));
  assert.ok(read('types/database.types.ts').includes('sotka_sync_state: {'), 'тип таблицы курсора');
}

console.log('verify-sotka-sync: OK');
