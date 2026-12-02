// Проверка скриптов продаж (lib/sales): подстановки, тарифы в текстах, уникальность и разделы.
// Запуск: node --experimental-strip-types scripts/verify-sales-scripts.mjs
import assert from 'node:assert/strict';
import { SALES_SCRIPTS, SALES_SCRIPT_CATEGORIES, buildDefaultScripts, fillScript, manualFieldsOf, matchesScript } from '../lib/sales/scripts.ts';
import { DEFAULT_SALES_CATALOG, buildSalesCatalog, mergeScripts, mergeTariffs, parseLines, parseTags } from '../lib/sales/catalog.ts';
import { readFileSync } from 'node:fs';
import { PLATFORM_TARIFFS, formatTariffPrice, plural } from '../lib/sales/tariffs.ts';
import {
  applyScriptFields,
  dateInputValue,
  defaultFieldValues,
  fieldLabelsOf,
  formatFieldDate,
  formatFieldValue,
  parseScriptFields,
} from '../lib/sales/fields.ts';

// Уникальные id, известные разделы, непустые тексты
assert.equal(new Set(SALES_SCRIPTS.map((s) => s.id)).size, SALES_SCRIPTS.length, 'id скриптов уникальны');
for (const s of SALES_SCRIPTS) {
  assert.ok(SALES_SCRIPT_CATEGORIES.includes(s.category), `${s.id}: неизвестный раздел ${s.category}`);
  assert.ok(s.text.trim().length > 20, `${s.id}: пустой текст`);
  assert.ok(!/\[Имя\]|undefined|NaN/.test(s.text), `${s.id}: необработанная подстановка`);
}
for (const c of SALES_SCRIPT_CATEGORIES) assert.ok(SALES_SCRIPTS.some((s) => s.category === c), `раздел ${c} пуст`);

// Цены и тарифы — из каталога
assert.equal(formatTariffPrice(1499), '1 499 сом');
assert.equal(plural(1, 'точка', 'точки', 'точек'), 'точка');
assert.equal(plural(3, 'точка', 'точки', 'точек'), 'точки');
assert.equal(plural(30, 'сотрудника', 'сотрудников', 'сотрудников'), 'сотрудников');
const prices = SALES_SCRIPTS.find((s) => s.id === 'tariffs-prices').text;
for (const t of PLATFORM_TARIFFS) {
  assert.ok(prices.includes(`${t.name} — ${formatTariffPrice(t.price)}`), `в ценах нет тарифа ${t.name}`);
  assert.ok(SALES_SCRIPTS.some((s) => s.id === `tariff-${t.id}` && s.text.includes(formatTariffPrice(t.price))), `нет скрипта тарифа ${t.name}`);
}
assert.match(SALES_SCRIPTS.find((s) => s.id === 'tariff-premium').text, /модуль рассрочек/);
assert.match(SALES_SCRIPTS.find((s) => s.id === 'tariff-basic').text, /Модуля рассрочек в «Базовом» нет/);
assert.match(SALES_SCRIPTS.find((s) => s.id === 'tariff-business').text, /IMEI/);
assert.match(SALES_SCRIPTS.find((s) => s.id === 'objection-price').text, /около 50 сом в день/);
const byId = (id) => SALES_SCRIPTS.find((s) => s.id === id);
assert.match(byId('greet-price').text, /Подключение бесплатное/);
assert.ok(byId('greet-price').text.includes(formatTariffPrice(PLATFORM_TARIFFS[0].price)), 'в ответе о цене — цена «Базового»');
assert.match(byId('tariff-recommend-premium').text, /2 599 сом/);
const about = byId('about-platform').text;
for (const part of ['Sotka Market', 'IMEI', 'POS-терминал', 'https://sotka.kg']) assert.ok(about.includes(part), `о платформе: нет «${part}»`);
// Emoji запрещены в интерфейсе CRM — тексты скриптов показываются в нем
for (const s of SALES_SCRIPTS) assert.ok(!/\p{Extended_Pictographic}/u.test(s.text + s.title), `${s.id}: emoji в тексте`);

// Подстановки
const greet = 'Здравствуйте, {имя}! Меня зовут {менеджер}, Sotka.kg.';
assert.equal(fillScript(greet, { clientName: 'Азамат', managerName: 'Кутман' }), 'Здравствуйте, Азамат! Меня зовут Кутман, Sotka.kg.');
assert.equal(fillScript(greet, { clientName: '  ', managerName: 'Кутман' }), 'Здравствуйте! Меня зовут Кутман, Sotka.kg.');
assert.equal(fillScript(greet, {}), 'Здравствуйте! Меня зовут [ваше имя], Sotka.kg.');
assert.equal(fillScript('{имя}, подскажите, вы ИП?', {}), 'Подскажите, вы ИП?');
// «Без имени» — имени нет: в обращение не подставляется
assert.equal(fillScript(greet, { clientName: 'Без имени', managerName: 'Кутман' }), 'Здравствуйте! Меня зовут Кутман, Sotka.kg.');
assert.equal(fillScript('{имя}, подскажите, вы ИП?', { clientName: 'без имени' }), 'Подскажите, вы ИП?');
assert.equal(fillScript('{имя}, подскажите, вы ИП?', { clientName: 'Айгуль' }), 'Айгуль, подскажите, вы ИП?');
assert.equal(fillScript('Строка 1\n• пункт  два', {}), 'Строка 1\n• пункт два');
assert.equal(fillScript('Записал вас, {имя}. Будем к [16:00].', {}), 'Записал вас. Будем к [16:00].');
assert.equal(fillScript('Абзац\n\nВторой', {}), 'Абзац\n\nВторой');
for (const s of SALES_SCRIPTS) {
  const filled = fillScript(s.text, {});
  assert.ok(!/\{имя\}|\{менеджер\}/.test(filled), `${s.id}: подстановка осталась без имени клиента`);
}

// Поля для ручного заполнения и поиск
assert.deepEqual(manualFieldsOf('Удобно [дата и время] в [ТЦ / рынок]?'), ['дата и время', 'ТЦ / рынок']);
assert.ok(matchesScript(SALES_SCRIPTS.find((s) => s.id === 'qualify-legal'), 'осоо'));
assert.ok(!matchesScript(SALES_SCRIPTS.find((s) => s.id === 'qualify-legal'), 'imei'));

// --- Поля шаблонов: дата, время, интервал, дата и время, выбор, текст --------------------
const tpl = 'Будем [дата:День выезда] к [интервал:Время приезда]. Вы [дата:День выезда] на месте? [выбор:Формат|выезд|видеозвонок] в [ТЦ / рынок], [дата-время:Созвон]';
const fields = parseScriptFields(tpl);
assert.deepEqual(
  fields.map((f) => [f.key, f.type]),
  [
    ['день выезда', 'date'],
    ['время приезда', 'timeRange'],
    ['формат', 'choice'],
    ['тц / рынок', 'text'],
    ['созвон', 'datetime'],
  ],
  'поля по порядку, одинаковая подпись — одно поле'
);
assert.deepEqual(fields[2].options, ['выезд', 'видеозвонок']);
assert.deepEqual(fieldLabelsOf(tpl), ['День выезда', 'Время приезда', 'День выезда', 'Формат', 'ТЦ / рынок', 'Созвон']);
assert.equal(
  applyScriptFields(tpl, {}),
  'Будем [День выезда] к [Время приезда]. Вы [День выезда] на месте? [Формат] в [ТЦ / рынок], [Созвон]',
  'без значений — подписи без типов'
);
assert.equal(
  applyScriptFields('Будем [дата:День выезда], Вы [дата:День выезда]?', { 'день выезда': '30 ноября (завтра)' }),
  'Будем 30 ноября (завтра), Вы 30 ноября (завтра)?',
  'значение подставляется во все места'
);

// Даты по календарю устройства: «сейчас» — 29.11.2026 (воскресенье)
const now = new Date(2026, 10, 29, 12, 0);
assert.equal(formatFieldDate('2026-11-29', now), '29 ноября (сегодня)');
assert.equal(formatFieldDate('2026-11-30', now), '30 ноября (завтра)');
assert.equal(formatFieldDate('2026-12-01', now), '1 декабря (послезавтра)');
assert.equal(formatFieldDate('2026-12-02', now), '2 декабря (среда)');
assert.equal(formatFieldDate('2027-01-04', now), '4 января 2027 (понедельник)');
assert.equal(formatFieldValue({ type: 'time' }, '9:05'), '09:05');
assert.equal(formatFieldValue({ type: 'timeRange' }, '16:00-17:00'), '16:00–17:00');
assert.equal(formatFieldValue({ type: 'timeRange' }, '16:00-'), '16:00');
assert.equal(formatFieldValue({ type: 'datetime' }, '2026-11-30T16:00', now), '30 ноября (завтра) в 16:00');
assert.equal(formatFieldValue({ type: 'datetime' }, '2026-11-30T', now), '30 ноября (завтра)');
assert.equal(formatFieldValue({ type: 'datetime' }, 'T16:00', now), '');
assert.equal(formatFieldValue({ type: 'choice' }, ' выезд '), 'выезд');
assert.equal(dateInputValue(1, now), '2026-11-30');
assert.equal(dateInputValue(3, now), '2026-12-02');

// Дата встречи лида — в первое поле каждого типа
const appointment = new Date(2026, 10, 30, 16, 0).toISOString();
assert.deepEqual(defaultFieldValues(fields, appointment), {
  'день выезда': '2026-11-30',
  'время приезда': '16:00-17:00',
  созвон: '2026-11-30T16:00',
});
assert.deepEqual(defaultFieldValues(parseScriptFields('[дата-время:А] [дата-время:Б]'), appointment), { а: '2026-11-30T16:00' });
assert.deepEqual(defaultFieldValues(fields, null), {});

// Скрипты встреч используют поля с выбором, а не текст «[завтра]»
const meetingTexts = SALES_SCRIPTS.filter((s) => s.category === 'Встреча').map((s) => s.text).join(' ');
assert.ok(!/\[завтра\]|\[16:00/.test(meetingTexts), 'в скриптах встреч нет «[завтра]» и «[16:00…]»');
assert.ok(parseScriptFields(SALES_SCRIPTS.find((s) => s.id === 'meeting-confirm').text).some((f) => f.type === 'timeRange'));
assert.ok(!/\[(дата|время|интервал|дата-время|выбор):/.test(fillScript(meetingTexts, {})), 'fillScript скрывает типы полей');
assert.ok(/\[дата:День выезда\]/.test(fillScript(meetingTexts, { keepFieldTypes: true })));

// --- Условия тарифов: Премиум — до 5 сотрудников, лимиты сообщений 100 / 300 в месяц -----------
{
  const premium = PLATFORM_TARIFFS.find((t) => t.id === 'premium');
  const business = PLATFORM_TARIFFS.find((t) => t.id === 'business');
  assert.equal(premium.employees, 5);
  assert.equal(premium.messages, 100);
  assert.equal(business.messages, 300);
  assert.equal(PLATFORM_TARIFFS.find((t) => t.id === 'basic').messages, null);
  const text = (id) => SALES_SCRIPTS.find((x) => x.id === id).text;
  assert.match(text('tariffs-prices'), /Премиум — 2 599 сом: 2 точки, до 5 сотрудников, 100 сообщений в месяц/);
  assert.match(text('tariffs-prices'), /Бизнес — 4 999 сом: 3 точки, до 30 сотрудников, 300 сообщений в месяц/);
  assert.ok(!/Базовый[^\n]*сообщени/.test(text('tariffs-prices')), 'у «Базового» лимита нет');
  assert.match(text('tariff-premium'), /до 5 сотрудников/);
  assert.match(text('tariff-premium'), /Лимит отправки сообщений — 100 в месяц/);
  assert.match(text('tariff-business'), /Лимит отправки сообщений — 300 в месяц/);
  assert.match(text('tariff-difference'), /«Премиум» — 2 точки, до 5 сотрудников, 100 сообщений в месяц/);
  for (const s of SALES_SCRIPTS) assert.ok(!/до 6 сотрудников/.test(s.text), `${s.id}: старое число сотрудников`);
}

// --- Шаблоны из параметров тарифов и правки администратора (lib/sales/catalog.ts) ---------------
{
  // Изменили тариф — изменились все стандартные тексты о нем
  const changed = PLATFORM_TARIFFS.map((t) => (t.id === 'premium' ? { ...t, price: 2999, employees: 7, messages: 150 } : t));
  const rebuilt = buildDefaultScripts(changed);
  const premiumText = rebuilt.find((x) => x.id === 'tariff-premium').text;
  assert.match(premiumText, /2 999 сом за 30 дней/);
  assert.match(premiumText, /до 7 сотрудников/);
  assert.match(premiumText, /150 в месяц/);
  assert.match(rebuilt.find((x) => x.id === 'tariff-recommend-premium').text, /2 999 сом/);
  assert.equal(rebuilt.length, SALES_SCRIPTS.length);

  // Тарифы: правка поверх значений по умолчанию
  const tariffs = mergeTariffs([
    { tariff_id: 'premium', name: 'Премиум', price: '3100.00', period_days: 30, points: 2, employees: 5, messages_per_month: 120, modules: ['Склад', 'Рассрочки'], features: null },
    { tariff_id: 'unknown', name: 'X', price: 1, period_days: 30, points: 1, employees: 1, messages_per_month: null, modules: [], features: [] },
  ]);
  assert.equal(tariffs.length, 3, 'неизвестный тариф не добавляется');
  const p = tariffs.find((t) => t.id === 'premium');
  assert.equal(p.price, 3100);
  assert.equal(p.messages, 120);
  assert.equal(p.edited, true);
  assert.deepEqual(p.features, PLATFORM_TARIFFS.find((t) => t.id === 'premium').features, 'пустые features — по умолчанию');
  assert.equal(tariffs.find((t) => t.id === 'basic').edited, false);

  // Шаблоны: правка стандартного на его месте, скрытый, свой — в конце раздела
  const rows = [
    { script_id: 'greet-name', category: 'Знакомство', stage: 'Открыт', title: 'Приветствие (новое)', body: 'Добрый день, {имя}!', tags: ['привет'], sort_order: 0, is_active: true, is_custom: false },
    { script_id: 'about-video', category: 'О платформе', stage: 'Открыт', title: 'Видео', body: 'Видео: ссылка', tags: [], sort_order: 0, is_active: false, is_custom: false },
    { script_id: 'custom-ab12cd34ef', category: 'Знакомство', stage: 'Открыт', title: 'Свой шаблон', body: 'Свой текст для клиента', tags: null, sort_order: 10, is_active: true, is_custom: true },
    { script_id: 'custom-bad', category: 'Нет такого', stage: 'Открыт', title: 'X', body: 'Y', tags: [], sort_order: 0, is_active: true, is_custom: true },
  ];
  const merged = mergeScripts(rows);
  const ids = merged.map((x) => x.id);
  const greet = merged.find((x) => x.id === 'greet-name');
  assert.equal(greet.source, 'edited');
  assert.equal(greet.text, 'Добрый день, {имя}!');
  assert.equal(ids.indexOf('greet-name'), SALES_SCRIPTS.findIndex((x) => x.id === 'greet-name'), 'правка остается на месте стандартного');
  const custom = merged.find((x) => x.id === 'custom-ab12cd34ef');
  assert.equal(custom.source, 'custom');
  assert.deepEqual(custom.tags, []);
  const lastGreeting = ids.filter((id) => merged.find((x) => x.id === id).category === 'Знакомство').at(-1);
  assert.equal(lastGreeting, 'custom-ab12cd34ef', 'свой шаблон — в конце раздела');
  assert.ok(!ids.includes('custom-bad'), 'неизвестный раздел отбрасывается');
  assert.equal(merged.find((x) => x.id === 'about-video').is_active, false);
  // Сотрудники скрытых не видят, администратор — видит
  const forStaff = buildSalesCatalog(rows, []);
  assert.ok(!forStaff.scripts.some((x) => x.id === 'about-video'));
  assert.ok(buildSalesCatalog(rows, [], { includeHidden: true }).scripts.some((x) => x.id === 'about-video'));
  // Правка тарифа доходит до стандартных шаблонов, но не до измененных вручную
  const cat = buildSalesCatalog(
    [{ script_id: 'tariff-business', category: 'Тарифы', stage: 'Обработан', title: 'Бизнес', body: 'Свой текст о Бизнесе', tags: [], sort_order: 0, is_active: true, is_custom: false }],
    [{ tariff_id: 'premium', name: 'Премиум', price: 2599, period_days: 30, points: 2, employees: 4, messages_per_month: 80, modules: ['Склад', 'Рассрочки'], features: [] }]
  );
  assert.match(cat.scripts.find((x) => x.id === 'tariff-premium').text, /до 4 сотрудников/);
  assert.match(cat.scripts.find((x) => x.id === 'tariff-premium').text, /80 в месяц/);
  assert.equal(cat.scripts.find((x) => x.id === 'tariff-business').text, 'Свой текст о Бизнесе');
  assert.equal(cat.storage_ready, true);
  assert.equal(buildSalesCatalog([], [], { storageReady: false }).storage_ready, false);
  assert.equal(DEFAULT_SALES_CATALOG.scripts.length, SALES_SCRIPTS.length);

  // Теги и строки списков
  assert.deepEqual(parseTags(' цена, #Тариф ,, цена, премиум '), ['цена', 'тариф', 'премиум']);
  assert.deepEqual(parseLines('• Склад\n- Продажи\n\n  Рассрочки ', 10, 40), ['Склад', 'Продажи', 'Рассрочки']);

  // Миграция 053 и права: правки — только с leads.scripts_manage
  const migration = readFileSync(new URL('../supabase/migrations/053_sales_scripts_editable.sql', import.meta.url), 'utf8');
  for (const token of ['CREATE TABLE IF NOT EXISTS public.sales_scripts', 'CREATE TABLE IF NOT EXISTS public.sales_tariffs', 'messages_per_month', 'ENABLE ROW LEVEL SECURITY', "NOTIFY pgrst, 'reload schema'"]) {
    assert.ok(migration.includes(token), `миграция 053: нет «${token}»`);
  }
  for (const cat of SALES_SCRIPT_CATEGORIES) assert.ok(migration.includes(`'${cat}'`), `миграция 053: раздел «${cat}» не разрешен`);
  for (const f of ['app/api/v1/leads/scripts/[id]/route.ts', 'app/api/v1/leads/scripts/tariffs/[id]/route.ts']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.ok((src.match(/requirePermission\('leads\.scripts_manage'\)/g) || []).length >= 2, `${f}: изменения без права leads.scripts_manage`);
  }
}

console.log(`verify-sales-scripts: OK (${SALES_SCRIPTS.length} скриптов)`);
