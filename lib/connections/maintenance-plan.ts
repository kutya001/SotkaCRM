/**
 * План сопровождения подключения по месяцам: какие месяцы и кому записать при смене состава или назначений.
 * Чистая функция — запись одной транзакцией ведет crm_save_connection_staff (074).
 */

export interface MaintenanceAssignmentInput {
  month_index: number;
  /** Пустой список — сопровождают все участники подключения (назначения месяца снимаются) */
  user_ids: string[];
}

export interface MaintenanceRow {
  month_index: number;
  user_id: string;
  status: string;
}

export interface MaintenancePlanParams {
  /** Срок сопровождения, месяцев */
  monthsTotal: number;
  /** Назначения, которые есть сейчас */
  rows: MaintenanceRow[];
  /** Состав до изменения */
  previousParticipants: string[];
  /** Новый состав; не указан — состав не меняется */
  participants?: string[];
  /** Месяцы, заданные явно */
  maintenance: MaintenanceAssignmentInput[];
  /** admin — любые изменения; participant — только исключать сопровождающих */
  mode: 'admin' | 'participant';
}

export const uniqueIds = (ids: string[]) => Array.from(new Set(ids.filter(Boolean)));

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function planMaintenance(params: MaintenancePlanParams): { writes: MaintenanceAssignmentInput[]; skipped: string[] } {
  const { monthsTotal, rows, previousParticipants, participants, maintenance, mode } = params;
  const rowsOf = (month: number) => rows.filter((r) => r.month_index === month);
  const isAccrued = (month: number) => rowsOf(month).some((r) => r.status === 'accrued');
  const input = [...maintenance];

  // Месяцы «по умолчанию» (без строк или с прежним составом) явно заполняются новым составом (044);
  // назначенные вручную сохраняются
  if (participants) {
    const explicit = new Set(maintenance.map((m) => Number(m.month_index)));
    for (let month = 1; month <= monthsTotal; month++) {
      if (explicit.has(month) || isAccrued(month)) continue;
      const ids = rowsOf(month).map((r) => r.user_id);
      if (ids.length === 0 || sameSet(ids, previousParticipants)) input.push({ month_index: month, user_ids: participants });
    }
  }

  const writes: MaintenanceAssignmentInput[] = [];
  const skipped: string[] = [];
  for (const item of input) {
    const month = Number(item.month_index);
    if (!Number.isInteger(month) || month < 1 || month > 24) {
      skipped.push(`месяц ${item.month_index}: неверный номер месяца`);
      continue;
    }
    if (isAccrued(month)) {
      skipped.push(`месяц ${month}: уже начислено, состав не меняется`);
      continue;
    }
    const next = uniqueIds(item.user_ids || []);
    if (next.length > 3) {
      skipped.push(`месяц ${month}: не более трех сопровождающих`);
      continue;
    }
    const currentIds = rowsOf(month).map((r) => r.user_id);
    if (mode === 'participant') {
      const effective = currentIds.length > 0 ? currentIds : participants || previousParticipants;
      if (next.length === 0 || next.some((id) => !effective.includes(id))) {
        skipped.push(`месяц ${month}: участник может только исключать сопровождающих`);
        continue;
      }
    }
    if (!sameSet(next, currentIds)) writes.push({ month_index: month, user_ids: next });
  }
  return { writes, skipped };
}
