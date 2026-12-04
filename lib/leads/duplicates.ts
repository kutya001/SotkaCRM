/**
 * Дубликаты номера телефона среди лидов: ключ — полный номер цифрами (код страны + национальный).
 * Файл чистый: используется в реестре (метка «Дубль»), сервисе проверки и скриптах проверки.
 */
import { fullDigitsFrom } from '../utils/phone.ts';

/** Ключ номера лида: «996700123456»; пустой номер — '' */
export function leadPhoneKey(phone: string | null | undefined, countryCode?: string | null): string {
  if (!phone) return '';
  return fullDigitsFrom(phone, countryCode || undefined);
}

/**
 * Варианты записи номера продавца для поиска: ключ продавца «+996XXXXXXXXX» (formatSellerPhone, синхронизация
 * Sotka), а также полный номер без «+» и национальный — как у записей, созданных до единого формата.
 */
export function sellerPhoneVariants(fullDigits: string, national?: string | null): string[] {
  const digits = (fullDigits || '').replace(/\D/g, '');
  if (!digits) return [];
  return Array.from(new Set([`+${digits}`, digits, ...(national ? [national.replace(/\D/g, '')] : [])].filter(Boolean)));
}

/** Сколько лидов с каждым номером (в выборке, которую видит сотрудник) */
export function countPhoneKeys(leads: { phone: string | null; country_code?: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const lead of leads) {
    const key = leadPhoneKey(lead.phone, lead.country_code);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}
