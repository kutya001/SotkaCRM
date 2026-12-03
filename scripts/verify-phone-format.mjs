// Проверка телефонов (lib/utils/phone.ts) и форматов дат (lib/utils/format.ts).
// Запуск: node --experimental-strip-types scripts/verify-phone-format.mjs
import assert from 'node:assert/strict';
import {
  PHONE_COUNTRIES,
  normalizeNational,
  isValidNational,
  splitFullNumber,
  toFullDigits,
  toE164,
  formatPhoneDisplay,
  fullDigitsFrom,
  telHref,
  waHref,
  detectMobileOperator,
  KG_OPERATORS,
  KG_OPERATOR_IDS,
  DEFAULT_KG_OPERATOR_PREFIXES,
  formatPrefixList,
  getOperatorPrefixes,
  parsePrefixList,
  setOperatorPrefixes,
  validateOperatorPrefixes,
} from '../lib/utils/phone.ts';
import { readFileSync } from 'node:fs';
import { formatDate, formatDateTime, formatDateOnly, formatMonth } from '../lib/utils/format.ts';

// --- Нормализация национального номера ---------------------------------------------------
assert.equal(normalizeNational('+996 700 123 456', '996'), '700123456', 'код страны срезается');
assert.equal(normalizeNational('0700123456', '996'), '700123456', 'ведущий ноль срезается');
assert.equal(normalizeNational('700123456', '996'), '700123456');
assert.equal(normalizeNational('+7 900 123 45 67', '7'), '9001234567');
assert.equal(normalizeNational('998901234567', '998'), '901234567');
assert.equal(normalizeNational('65123456', '993'), '65123456', 'Туркменистан: 8 цифр');
assert.equal(normalizeNational('7001234', '996'), '7001234', 'короткий номер не трогаем');

// --- Длина по стране --------------------------------------------------------------------
for (const c of PHONE_COUNTRIES) {
  assert.equal(isValidNational(c.placeholder, c.code), true, `${c.iso}: placeholder валиден`);
  assert.equal(isValidNational(c.placeholder.slice(1), c.code), false, `${c.iso}: на цифру короче`);
  assert.equal(isValidNational(`${c.placeholder}1`, c.code), false, `${c.iso}: на цифру длиннее`);
}
assert.equal(isValidNational('070012345', '996'), false, 'ведущий ноль недопустим');
assert.equal(isValidNational('', '996'), false);
assert.equal(isValidNational('700123456', 'xx'), true, 'неизвестный код → длина по умолчанию 9');

// --- Разбор полного номера ---------------------------------------------------------------
assert.deepEqual(splitFullNumber('+996700123456'), { countryCode: '996', national: '700123456' });
assert.deepEqual(splitFullNumber('996700123456'), { countryCode: '996', national: '700123456' });
assert.deepEqual(splitFullNumber('79001234567'), { countryCode: '7', national: '9001234567' });
assert.deepEqual(splitFullNumber('87011234567'), { countryCode: '7', national: '7011234567' }, 'через 8');
assert.deepEqual(splitFullNumber('700123456'), { countryCode: '996', national: '700123456' }, 'без кода → KG');
assert.deepEqual(splitFullNumber('375291234567'), { countryCode: '375', national: '291234567' });
assert.deepEqual(splitFullNumber('37491123456'), { countryCode: '374', national: '91123456' });
assert.equal(splitFullNumber('12345'), null);
assert.equal(splitFullNumber(''), null);
assert.equal(splitFullNumber(null), null);

// --- Сборка полного номера ---------------------------------------------------------------
assert.equal(toFullDigits('996', '700 123 456'), '996700123456');
assert.equal(toFullDigits(null, '700123456'), '996700123456', 'код по умолчанию');
assert.equal(toE164('7', '9001234567'), '+79001234567');

// --- Отображение: никогда «++» -----------------------------------------------------------
assert.equal(formatPhoneDisplay('+996700123456'), '+996 700 123 456');
assert.equal(formatPhoneDisplay('996700123456'), '+996 700 123 456');
assert.equal(formatPhoneDisplay('700123456', '996'), '+996 700 123 456');
assert.equal(formatPhoneDisplay('+996700123456', '996'), '+996 700 123 456', 'лид с кодом в номере');
assert.equal(formatPhoneDisplay('9001234567', '7'), '+7 900 123 45 67');
assert.equal(formatPhoneDisplay('65123456', '993'), '+993 65 12 34 56');
assert.equal(formatPhoneDisplay(''), '—');
assert.equal(formatPhoneDisplay(null), '—');
assert.equal(formatPhoneDisplay('12345'), '+12345', 'нераспознанный номер выводится как есть');
for (const raw of ['+996700123456', '996700123456', '+79001234567']) {
  assert.ok(!formatPhoneDisplay(raw).includes('++'), `нет «++» для ${raw}`);
}

// --- Ссылки tel:/wa.me -------------------------------------------------------------------
assert.equal(fullDigitsFrom('+996 700 123 456'), '996700123456');
assert.equal(fullDigitsFrom('700123456', '996'), '996700123456');
assert.equal(telHref('700123456', '996'), 'tel:+996700123456');
assert.equal(waHref('+996700123456'), 'https://wa.me/996700123456');
assert.equal(telHref(''), '#');
assert.equal(waHref(null), '#');
// Готовый текст сообщения (скрипт продаж) — в параметре text, пустой текст не добавляется
assert.equal(
  waHref('700123456', '996', 'Здравствуйте! Цена: 1 499 сом?\nИП & ОсОО'),
  'https://wa.me/996700123456?text=' + encodeURIComponent('Здравствуйте! Цена: 1 499 сом?\nИП & ОсОО')
);
assert.equal(waHref('+996700123456', null, '   '), 'https://wa.me/996700123456');
assert.equal(waHref('', null, 'текст'), '#');

// --- Мобильный оператор Кыргызстана по первым 3 цифрам номера -----------------------------
const op = (raw, code) => detectMobileOperator(raw, code)?.id ?? null;
const prefixes = {
  beeline: ['600', '770', '771', '772', '773', '774', '775', '776', '777', '778', '779', '220', '221', '222', '223', '224', '225', '226', '227', '228', '996'],
  o: ['700', '701', '702', '703', '704', '705', '706', '707', '708', '709', '500', '501', '502', '503', '504', '505', '507', '508', '509'],
  mega: ['550', '551', '552', '553', '554', '555', '556', '557', '558', '559', '990', '995', '997', '998', '999', '755', '880', '888'],
};
for (const [id, list] of Object.entries(prefixes)) {
  for (const p of list) assert.equal(op(`${p}123456`, '996'), id, `${p} → ${id}`);
}
// Коды вне списка — оператор не определяется
for (const p of ['506', '229', '991', '992', '993', '994', '756', '881', '312', '601']) assert.equal(op(`${p}123456`, '996'), null, `${p} → нет`);
// Форматы записи
assert.equal(op('+996 226 080 802'), 'beeline');
assert.equal(op('0700 123 456'), 'o');
assert.equal(op('0700123456'), 'o');
assert.equal(op('996555123456'), 'mega');
assert.equal(op('996996123456'), 'beeline', '+996 996… — Beeline');
assert.equal(op('996123456', '996'), 'beeline', 'национальный 996… с кодом страны отдельно');
assert.equal(op('555123456'), 'mega', 'национальный номер без кода — Кыргызстан');
// Во время ввода — по первым 3 цифрам
assert.equal(op('70', '996'), null);
assert.equal(op('700', '996'), 'o');
assert.equal(op('0550'), 'mega');
assert.equal(op('0550', '996'), 'mega', 'набор «0550…» в поле с кодом страны');
assert.equal(op('055', '996'), null);
// Другая страна и пустой номер
assert.equal(op('9001234567', '7'), null);
assert.equal(op('+7 900 123 45 67'), null);
assert.equal(op(''), null);
assert.equal(KG_OPERATORS.mega.company, 'Альфа Телеком');

// --- Коды операторов, которые правит администратор (060) ------------------------------------
assert.deepEqual(parsePrefixList('770-779, 220–228 600; 996'), {
  prefixes: ['220', '221', '222', '223', '224', '225', '226', '227', '228', '600', '770', '771', '772', '773', '774', '775', '776', '777', '778', '779', '996'],
  invalid: [],
});
assert.deepEqual(parsePrefixList('700, 70, abc, 779-770, 100-300').invalid, ['70', 'abc', '779-770', '100-300'], 'плохие коды и диапазоны');
assert.deepEqual(parsePrefixList('').prefixes, []);
// Пробелы вокруг дефиса не разрывают диапазон
assert.deepEqual(parsePrefixList('770 - 779, 600'), {
  prefixes: ['600', '770', '771', '772', '773', '774', '775', '776', '777', '778', '779'],
  invalid: [],
}, 'диапазон с пробелами вокруг дефиса');
assert.deepEqual(parsePrefixList('220 –228').prefixes.length, 9, 'тире с пробелом с одной стороны');
assert.equal(formatPrefixList(DEFAULT_KG_OPERATOR_PREFIXES.beeline), '220–228, 600, 770–779, 996');
assert.equal(formatPrefixList(['501', '500', '507']), '500, 501, 507', 'два подряд — через запятую');
assert.deepEqual(parsePrefixList(formatPrefixList(DEFAULT_KG_OPERATOR_PREFIXES.mega)).prefixes, [...DEFAULT_KG_OPERATOR_PREFIXES.mega].sort());
{
  const ok = validateOperatorPrefixes({ beeline: ['770'], o: ['700', '700', '500'], mega: ['550'] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.lists.o, ['500', '700'], 'без повторов, по возрастанию');
  assert.match(validateOperatorPrefixes({ beeline: ['770'], o: ['770'], mega: ['550'] }).message, /770.*Beeline.*О!/, 'один код у двух операторов');
  assert.match(validateOperatorPrefixes({ beeline: ['77'], o: ['700'], mega: ['550'] }).message, /не код из 3 цифр/);
  assert.match(validateOperatorPrefixes({ beeline: [], o: ['700'], mega: ['550'] }).message, /хотя бы один код/);
  assert.match(validateOperatorPrefixes({ beeline: ['770'], o: ['700'] }).message, /Нет списка кодов для MEGA/);
}
// Правка кодов меняет определение оператора; null — обратно к кодам по умолчанию
setOperatorPrefixes({ ...DEFAULT_KG_OPERATOR_PREFIXES, mega: [...DEFAULT_KG_OPERATOR_PREFIXES.mega, '506'] });
assert.equal(op('506123456', '996'), 'mega', 'новый код MEGA');
assert.deepEqual(getOperatorPrefixes().mega.includes('506'), true);
setOperatorPrefixes({ o: ['506'] });
assert.equal(op('506123456', '996'), 'o', 'у оператора без своего списка — коды по умолчанию, у О! — свой');
assert.equal(op('700123456', '996'), null, '700 убран из О!');
assert.equal(op('550123456', '996'), 'mega');
setOperatorPrefixes(null);
assert.equal(op('700123456', '996'), 'o');
assert.equal(op('506123456', '996'), null);
assert.deepEqual(KG_OPERATOR_IDS, ['beeline', 'o', 'mega']);
const opMigration = readFileSync(new URL('../supabase/migrations/060_mobile_operator_prefixes.sql', import.meta.url), 'utf8');
for (const t of ['mobile_operator_prefixes', "operator_id IN ('beeline', 'o', 'mega')", 'ENABLE ROW LEVEL SECURITY', "NOTIFY pgrst"]) {
  assert.ok(opMigration.includes(t), `060: нет ${t}`);
}
assert.ok(!/\bDROP\b|\bDELETE\b/.test(opMigration), '060 без DROP/DELETE');

// --- Даты: «ДД.ММ.ГГГГ - чч:мм:сс», DATE без сдвига, «ММ.ГГГГ» ---------------------------
assert.equal(formatDateTime('2026-03-05T18:04:09Z'), '06.03.2026 - 00:04:09', 'UTC → Бишкек (+6)');
assert.equal(formatDateTime('2026-03-05T05:04:09.123Z'), '05.03.2026 - 11:04:09');
assert.equal(formatDate('2026-03-05T18:04:09Z'), '06.03.2026');
assert.equal(formatDateTime('2026-03-05'), '05.03.2026', 'DATE без времени — только дата');
assert.equal(formatDate('2026-03-05'), '05.03.2026');
assert.equal(formatDateOnly('2026-03-05'), '05.03.2026', 'без сдвига пояса');
assert.equal(formatDateOnly('2026-12-31'), '31.12.2026');
assert.equal(formatMonth('2026-03'), '03.2026');
assert.equal(formatMonth('2026-03-05T18:04:09Z'), '03.2026');
assert.equal(formatDateTime(null), '—');
assert.equal(formatDateTime(''), '—');
assert.equal(formatDateTime('мусор'), '—');
assert.equal(formatMonth('abc'), '—');
assert.equal(formatDateOnly(null), '—');

console.log('verify-phone-format: OK');
