// Проверка скриптов продаж (lib/sales): подстановки, тарифы в текстах, уникальность и разделы.
// Запуск: node --experimental-strip-types scripts/verify-sales-scripts.mjs
import assert from 'node:assert/strict';
import { SALES_SCRIPTS, SALES_SCRIPT_CATEGORIES, fillScript, manualFieldsOf, matchesScript } from '../lib/sales/scripts.ts';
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

console.log(`verify-sales-scripts: OK (${SALES_SCRIPTS.length} скриптов)`);
