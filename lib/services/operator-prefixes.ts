/**
 * Коды мобильных операторов (миграция 060, таблица mobile_operator_prefixes): правки администратора
 * поверх кодов по умолчанию из lib/utils/phone.ts. Права проверяет маршрут (leads.operators на запись).
 * До миграции таблицы нет: чтение отдает коды по умолчанию, запись — понятная ошибка.
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { isMissingRelationError } from '@/lib/supabase/missing';
import {
  DEFAULT_KG_OPERATOR_PREFIXES,
  KG_OPERATOR_IDS,
  KG_OPERATORS,
  type MobileOperatorId,
  type OperatorPrefixLists,
} from '@/lib/utils/phone';

export interface OperatorPrefixesDto {
  /** Действующие коды: правка администратора или значения по умолчанию */
  operators: { id: MobileOperatorId; name: string; company: string; prefixes: string[]; customized: boolean }[];
  /** Коды по умолчанию — для кнопки «Вернуть стандартные» */
  defaults: OperatorPrefixLists;
  /** false — миграция 060 не применена, правки не сохраняются */
  schema_ready: boolean;
}

export class OperatorPrefixesStorageError extends Error {
  code = 'OPERATORS_SCHEMA_MISSING';
  constructor() {
    super('Сохранение кодов операторов включится после миграции 060_mobile_operator_prefixes.sql');
  }
}

function defaultLists(): OperatorPrefixLists {
  return {
    beeline: [...DEFAULT_KG_OPERATOR_PREFIXES.beeline],
    o: [...DEFAULT_KG_OPERATOR_PREFIXES.o],
    mega: [...DEFAULT_KG_OPERATOR_PREFIXES.mega],
  };
}

export async function loadOperatorPrefixes(): Promise<OperatorPrefixesDto> {
  const admin = createAdminClient();
  const { data, error } = await admin.from('mobile_operator_prefixes').select('operator_id, prefixes');
  if (error && !isMissingRelationError(error)) throw error;

  const custom = new Map((data || []).map((row) => [row.operator_id, row.prefixes || []]));
  return {
    operators: KG_OPERATOR_IDS.map((id) => ({
      ...KG_OPERATORS[id],
      prefixes: [...(custom.get(id) ?? DEFAULT_KG_OPERATOR_PREFIXES[id])].sort(),
      customized: custom.has(id),
    })),
    defaults: defaultLists(),
    schema_ready: !error,
  };
}

/** Сохранить коды всех операторов (списки уже проверены validateOperatorPrefixes) */
export async function saveOperatorPrefixes(lists: OperatorPrefixLists, userId: string): Promise<OperatorPrefixesDto> {
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const { error } = await admin.from('mobile_operator_prefixes').upsert(
    KG_OPERATOR_IDS.map((id) => ({ operator_id: id, prefixes: lists[id], updated_by: userId, updated_at: now })),
    { onConflict: 'operator_id' }
  );
  if (error) {
    if (isMissingRelationError(error)) throw new OperatorPrefixesStorageError();
    throw error;
  }
  return loadOperatorPrefixes();
}
