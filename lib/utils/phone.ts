/**
 * Телефоны: коды стран СНГ, длина национального номера, нормализация и отображение.
 *
 * Хранение: лиды — country_code + phone (национальный номер без кода);
 * сотрудники — полный номер цифрами («996555123456»); продавцы (Sotka) — «+996…».
 */

export interface PhoneCountry {
  iso: 'KG' | 'RU' | 'KZ' | 'UZ' | 'TJ' | 'TM' | 'BY' | 'UA' | 'AM' | 'AZ' | 'MD';
  code: string;
  name: string;
  flag: string;
  /** Длина национального номера (без кода страны) */
  nationalLength: number;
  placeholder: string;
}

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: 'KG', code: '996', name: 'Кыргызстан', flag: '🇰🇬', nationalLength: 9, placeholder: '700123456' },
  { iso: 'RU', code: '7', name: 'Россия', flag: '🇷🇺', nationalLength: 10, placeholder: '9001234567' },
  { iso: 'KZ', code: '7', name: 'Казахстан', flag: '🇰🇿', nationalLength: 10, placeholder: '7011234567' },
  { iso: 'UZ', code: '998', name: 'Узбекистан', flag: '🇺🇿', nationalLength: 9, placeholder: '901234567' },
  { iso: 'TJ', code: '992', name: 'Таджикистан', flag: '🇹🇯', nationalLength: 9, placeholder: '901234567' },
  { iso: 'TM', code: '993', name: 'Туркменистан', flag: '🇹🇲', nationalLength: 8, placeholder: '65123456' },
  { iso: 'BY', code: '375', name: 'Беларусь', flag: '🇧🇾', nationalLength: 9, placeholder: '291234567' },
  { iso: 'UA', code: '380', name: 'Украина', flag: '🇺🇦', nationalLength: 9, placeholder: '501234567' },
  { iso: 'AM', code: '374', name: 'Армения', flag: '🇦🇲', nationalLength: 8, placeholder: '91123456' },
  { iso: 'AZ', code: '994', name: 'Азербайджан', flag: '🇦🇿', nationalLength: 9, placeholder: '501234567' },
  { iso: 'MD', code: '373', name: 'Молдова', flag: '🇲🇩', nationalLength: 8, placeholder: '69123456' },
];

export const DEFAULT_COUNTRY_CODE = '996';

/** Уникальные коды стран (RU и KZ делят «7») */
export const PHONE_COUNTRY_CODES: readonly string[] = Array.from(new Set(PHONE_COUNTRIES.map((c) => c.code)));

export function digitsOnly(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '');
}

export function findPhoneCountry(code: string | null | undefined): PhoneCountry | undefined {
  const clean = digitsOnly(code);
  return PHONE_COUNTRIES.find((c) => c.code === clean);
}

export function nationalLengthFor(code: string | null | undefined): number {
  return findPhoneCountry(code)?.nationalLength ?? 9;
}

/**
 * Национальный номер из пользовательского ввода: убираются нецифры, код страны
 * (если ввели вместе с ним) и ведущий ноль («0700123456» → «700123456»).
 */
export function normalizeNational(raw: unknown, countryCode: string | null | undefined): string {
  const code = digitsOnly(countryCode) || DEFAULT_COUNTRY_CODE;
  const expected = nationalLengthFor(code);
  let digits = digitsOnly(raw);

  if (digits.length > expected && digits.startsWith(code)) {
    digits = digits.slice(code.length);
  }
  if (digits.length === expected + 1 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

export function isValidNational(national: unknown, countryCode: string | null | undefined): boolean {
  const digits = digitsOnly(national);
  return digits.length > 0 && digits.length === nationalLengthFor(countryCode) && !digits.startsWith('0');
}

export function isKnownCountryCode(code: unknown): boolean {
  return PHONE_COUNTRY_CODES.includes(digitsOnly(code));
}

/**
 * Разбор полного номера («+996700123456», «996700123456», «87011234567») на код и национальный номер.
 * Коды сравниваются от длинных к коротким, «7» — последним, чтобы «700…» не считалось Россией.
 */
export function splitFullNumber(raw: unknown): { countryCode: string; national: string } | null {
  const digits = digitsOnly(raw);
  if (!digits) return null;

  const codes = [...PHONE_COUNTRY_CODES].sort((a, b) => b.length - a.length);
  for (const code of codes) {
    if (digits.startsWith(code) && digits.length === code.length + nationalLengthFor(code)) {
      return { countryCode: code, national: digits.slice(code.length) };
    }
  }

  // Казахстанский/российский номер через «8»
  if (digits.length === 11 && digits.startsWith('8')) {
    return { countryCode: '7', national: digits.slice(1) };
  }

  // Национальный номер без кода: принимаем за Кыргызстан, если длина подходит
  if (digits.length === nationalLengthFor(DEFAULT_COUNTRY_CODE)) {
    return { countryCode: DEFAULT_COUNTRY_CODE, national: digits };
  }

  return null;
}

/** «996700123456» — хранение полного номера цифрами */
export function toFullDigits(countryCode: string | null | undefined, national: unknown): string {
  return `${digitsOnly(countryCode) || DEFAULT_COUNTRY_CODE}${digitsOnly(national)}`;
}

/** «+996700123456» */
export function toE164(countryCode: string | null | undefined, national: unknown): string {
  return `+${toFullDigits(countryCode, national)}`;
}

function groupNational(national: string): string {
  // 700 123 456 / 900 123 45 67 / 65 12 34 56
  if (national.length === 10) return `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6, 8)} ${national.slice(8)}`;
  if (national.length === 9) return `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
  if (national.length === 8) return `${national.slice(0, 2)} ${national.slice(2, 4)} ${national.slice(4, 6)} ${national.slice(6)}`;
  return national;
}

/**
 * Отображение номера: «+996 700 123 456». Принимает «+996…», «996…», или
 * национальный номер с отдельным кодом; никогда не выводит «++».
 */
export function formatPhoneDisplay(raw: unknown, countryCode?: string | null): string {
  const digits = digitsOnly(raw);
  if (!digits) return '—';

  if (countryCode) {
    const code = digitsOnly(countryCode) || DEFAULT_COUNTRY_CODE;
    const national = normalizeNational(digits, code);
    return `+${code} ${groupNational(national)}`;
  }

  const parts = splitFullNumber(digits);
  if (parts) return `+${parts.countryCode} ${groupNational(parts.national)}`;
  return `+${digits}`;
}

/** Полный номер цифрами для ссылок tel:/wa.me из любого хранимого формата */
export function fullDigitsFrom(raw: unknown, countryCode?: string | null): string {
  const digits = digitsOnly(raw);
  if (!digits) return '';
  if (countryCode) return toFullDigits(countryCode, normalizeNational(digits, countryCode));
  const parts = splitFullNumber(digits);
  return parts ? toFullDigits(parts.countryCode, parts.national) : digits;
}

export function telHref(raw: unknown, countryCode?: string | null): string {
  const full = fullDigitsFrom(raw, countryCode);
  return full ? `tel:+${full}` : '#';
}

/** Ссылка на чат WhatsApp; text — готовое сообщение в поле ввода */
export function waHref(raw: unknown, countryCode?: string | null, text?: string | null): string {
  const full = fullDigitsFrom(raw, countryCode);
  if (!full) return '#';
  const message = text?.trim();
  return message ? `https://wa.me/${full}?text=${encodeURIComponent(message)}` : `https://wa.me/${full}`;
}

// --- Мобильный оператор Кыргызстана по номеру ---------------------------------------------

export type MobileOperatorId = 'beeline' | 'o' | 'mega';

export interface MobileOperator {
  id: MobileOperatorId;
  /** Бренд: «Beeline», «О!», «MEGA» */
  name: string;
  /** Компания-оператор */
  company: string;
}

export const KG_OPERATORS: Record<MobileOperatorId, MobileOperator> = {
  beeline: { id: 'beeline', name: 'Beeline', company: 'Скай Мобайл' },
  o: { id: 'o', name: 'О!', company: 'НУР Телеком' },
  mega: { id: 'mega', name: 'MEGA', company: 'Альфа Телеком' },
};

export const KG_OPERATOR_IDS: readonly MobileOperatorId[] = ['beeline', 'o', 'mega'];

const range = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

/** Коды операторов: списки по оператору — значения по умолчанию и правки администратора (миграция 060) */
export type OperatorPrefixLists = Record<MobileOperatorId, string[]>;

/**
 * Код оператора — первые 3 цифры национального номера (после 0 или +996). Значения по умолчанию:
 * Beeline: 600, 770–779, 220–228, 996. О!: 700–709, 500–505, 507–509.
 * MEGA: 550–559, 990, 995, 997–999, 755, 880, 888 (бывший Salam).
 * Администратор меняет списки в окне «Коды операторов» (таблица mobile_operator_prefixes).
 */
export const DEFAULT_KG_OPERATOR_PREFIXES: Readonly<OperatorPrefixLists> = {
  beeline: ['600', ...range(770, 779), ...range(220, 228), '996'],
  o: [...range(700, 709), ...range(500, 505), ...range(507, 509)],
  mega: [...range(550, 559), '990', '995', '997', '998', '999', '755', '880', '888'],
};

/** Код → оператор для быстрого поиска */
export function buildOperatorPrefixMap(lists: Readonly<OperatorPrefixLists>): Record<string, MobileOperatorId> {
  const map: Record<string, MobileOperatorId> = {};
  for (const id of KG_OPERATOR_IDS) for (const prefix of lists[id] || []) map[prefix] = id;
  return map;
}

let activeOperatorLists: OperatorPrefixLists = cloneOperatorLists(DEFAULT_KG_OPERATOR_PREFIXES);
let activeOperatorMap: Record<string, MobileOperatorId> = buildOperatorPrefixMap(activeOperatorLists);

function cloneOperatorLists(lists: Readonly<OperatorPrefixLists>): OperatorPrefixLists {
  return { beeline: [...lists.beeline], o: [...lists.o], mega: [...lists.mega] };
}

/**
 * Действующие коды для detectMobileOperator: правки администратора из базы (null — значения по умолчанию).
 * Оператор без своего списка берет список по умолчанию.
 */
export function setOperatorPrefixes(lists: Partial<OperatorPrefixLists> | null): void {
  const next = cloneOperatorLists(DEFAULT_KG_OPERATOR_PREFIXES);
  for (const id of KG_OPERATOR_IDS) {
    const custom = lists?.[id];
    if (custom) next[id] = [...custom];
  }
  activeOperatorLists = next;
  activeOperatorMap = buildOperatorPrefixMap(next);
}

/** Действующие коды операторов (копия) */
export function getOperatorPrefixes(): OperatorPrefixLists {
  return cloneOperatorLists(activeOperatorLists);
}

/**
 * Разбор списка кодов из поля ввода: «770-779, 220 – 228 600; 996» → коды по возрастанию без повторов.
 * Диапазон «770-779» раскрывается (не больше 100 кодов за раз); всё, что не код из 3 цифр, — в invalid.
 */
export function parsePrefixList(text: string): { prefixes: string[]; invalid: string[] } {
  const prefixes = new Set<string>();
  const invalid: string[] = [];
  // Пробелы вокруг дефиса («770 - 779») не разрывают диапазон
  const normalized = String(text || '').replace(/\s*([-–—])\s*/g, '$1');
  for (const token of normalized.split(/[\s,;]+/).filter(Boolean)) {
    const rangeMatch = token.match(/^(\d{3})[-–—](\d{3})$/);
    if (rangeMatch) {
      const from = Number(rangeMatch[1]);
      const to = Number(rangeMatch[2]);
      if (to < from || to - from >= 100) invalid.push(token);
      else range(from, to).forEach((p) => prefixes.add(p));
    } else if (/^\d{3}$/.test(token)) {
      prefixes.add(token);
    } else {
      invalid.push(token);
    }
  }
  return { prefixes: Array.from(prefixes).sort(), invalid };
}

/** Список кодов для показа: подряд идущие сворачиваются в диапазон — «220–228, 600, 770–779, 996» */
export function formatPrefixList(prefixes: readonly string[]): string {
  const sorted = Array.from(new Set(prefixes)).filter((p) => /^\d{3}$/.test(p)).sort();
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && Number(sorted[j + 1]) === Number(sorted[j]) + 1) j++;
    // Два соседних кода — через запятую, три и больше — диапазоном
    if (j - i >= 2) parts.push(`${sorted[i]}–${sorted[j]}`);
    else for (let k = i; k <= j; k++) parts.push(sorted[k]);
    i = j + 1;
  }
  return parts.join(', ');
}

/** Не больше кодов у одного оператора */
export const OPERATOR_PREFIXES_MAX = 300;

/**
 * Проверка списков кодов перед сохранением: только коды из 3 цифр, один код — у одного оператора,
 * у каждого оператора хотя бы один код. Возвращает списки по возрастанию.
 */
export function validateOperatorPrefixes(
  input: Partial<Record<MobileOperatorId, unknown>>
): { ok: true; lists: OperatorPrefixLists } | { ok: false; message: string } {
  const lists = {} as OperatorPrefixLists;
  const owner = new Map<string, MobileOperatorId>();
  for (const id of KG_OPERATOR_IDS) {
    const raw = input[id];
    if (!Array.isArray(raw)) return { ok: false, message: `Нет списка кодов для ${KG_OPERATORS[id].name}` };
    const bad = raw.find((p) => typeof p !== 'string' || !/^\d{3}$/.test(p));
    if (bad !== undefined) return { ok: false, message: `${KG_OPERATORS[id].name}: «${String(bad)}» — не код из 3 цифр` };
    const unique = Array.from(new Set(raw as string[])).sort();
    if (unique.length === 0) return { ok: false, message: `${KG_OPERATORS[id].name}: укажите хотя бы один код` };
    if (unique.length > OPERATOR_PREFIXES_MAX) {
      return { ok: false, message: `${KG_OPERATORS[id].name}: не больше ${OPERATOR_PREFIXES_MAX} кодов` };
    }
    for (const prefix of unique) {
      const other = owner.get(prefix);
      if (other) {
        return { ok: false, message: `Код ${prefix} указан и у ${KG_OPERATORS[other].name}, и у ${KG_OPERATORS[id].name}` };
      }
      owner.set(prefix, id);
    }
    lists[id] = unique;
  }
  return { ok: true, lists };
}

/**
 * Оператор кыргызстанского мобильного номера: «0700 123 456», «+996 700 123 456», национальный номер
 * с кодом страны отдельно. Номер другой страны или неизвестный код — null. Работает по первым 3 цифрам,
 * поэтому подсказывает оператора уже во время ввода.
 */
export function detectMobileOperator(raw: unknown, countryCode?: string | null): MobileOperator | null {
  let code: string;
  let national: string;
  if (countryCode) {
    code = digitsOnly(countryCode) || DEFAULT_COUNTRY_CODE;
    national = normalizeNational(raw, code);
  } else {
    const digits = digitsOnly(raw);
    const parts = splitFullNumber(digits);
    if (parts) {
      code = parts.countryCode;
      national = parts.national;
    } else if (digits.startsWith('0') && digits.length >= 4) {
      // Неполный местный номер «0700…» во время ввода
      code = DEFAULT_COUNTRY_CODE;
      national = digits.slice(1);
    } else {
      return null;
    }
  }
  if (code !== DEFAULT_COUNTRY_CODE) return null;
  // Местный формат «0550…» во время ввода: мобильные номера Кыргызстана не начинаются с 0
  if (national.startsWith('0')) national = national.slice(1);
  if (national.length < 3) return null;
  const id = activeOperatorMap[national.slice(0, 3)];
  return id ? KG_OPERATORS[id] : null;
}
