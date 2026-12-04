/**
 * Сводка лидов «сотрудник × статус» для главной страницы (администратор, право leads.view_all):
 * строки — сотрудники (ответственные), столбцы — статусы воронки, итоги по строкам и столбцам.
 * Файл чистый: используется маршрутом /api/v1/dashboard/lead-matrix и проверкой verify-lead-funnel.
 */
import { LEAD_STATUSES } from './status-rules.ts';

export interface MatrixEmployee {
  user_id: string;
  full_name: string;
  color?: string | null;
  is_active?: boolean | null;
}

export interface LeadMatrixRow {
  /** null — лиды без ответственного */
  user_id: string | null;
  full_name: string;
  color: string | null;
  is_active: boolean;
  /** Число лидов по статусам (ключ — статус) */
  counts: Record<string, number>;
  total: number;
  /** В работе — все, кроме «Подписан» и «Отмена» */
  in_work: number;
}

export interface LeadStatusMatrix {
  statuses: string[];
  rows: LeadMatrixRow[];
  /** Итоги по статусам */
  totals: Record<string, number>;
  total: number;
  in_work: number;
}

export const UNASSIGNED_LABEL = 'Без ответственного';
export const REMOVED_EMPLOYEE_LABEL = 'Сотрудник удален';

const CLOSED_STATUSES = new Set(['Подписан', 'Отмена']);

const emptyCounts = (statuses: readonly string[]) => Object.fromEntries(statuses.map((s) => [s, 0])) as Record<string, number>;

/**
 * Строки: все действующие сотрудники; отключенные и удаленные — только если на них есть лиды;
 * «Без ответственного» — последней, если такие лиды есть. Порядок — по числу лидов, затем по имени.
 */
export function buildLeadStatusMatrix(
  /** Лиды или готовые ячейки: `count` — сколько лидов в ячейке (SQL-счетчик `crm_lead_matrix`), по умолчанию 1 */
  leads: { assigned_to: string | null; status: string; count?: number }[],
  employees: MatrixEmployee[],
  statuses: readonly string[] = LEAD_STATUSES
): LeadStatusMatrix {
  const byId = new Map<string, LeadMatrixRow>();
  for (const e of employees) {
    byId.set(e.user_id, {
      user_id: e.user_id,
      full_name: e.full_name || 'Без имени',
      color: e.color ?? null,
      is_active: e.is_active !== false,
      counts: emptyCounts(statuses),
      total: 0,
      in_work: 0,
    });
  }
  const unassigned: LeadMatrixRow = {
    user_id: null,
    full_name: UNASSIGNED_LABEL,
    color: null,
    is_active: true,
    counts: emptyCounts(statuses),
    total: 0,
    in_work: 0,
  };
  const totals = emptyCounts(statuses);
  let total = 0;
  let inWork = 0;

  for (const lead of leads) {
    const n = lead.count === undefined ? 1 : Math.max(0, Math.trunc(Number(lead.count) || 0));
    if (n === 0) continue;
    let row: LeadMatrixRow;
    if (!lead.assigned_to) {
      row = unassigned;
    } else {
      const found = byId.get(lead.assigned_to);
      if (found) {
        row = found;
      } else {
        row = {
          user_id: lead.assigned_to,
          full_name: REMOVED_EMPLOYEE_LABEL,
          color: null,
          is_active: false,
          counts: emptyCounts(statuses),
          total: 0,
          in_work: 0,
        };
        byId.set(lead.assigned_to, row);
      }
    }
    if (lead.status in row.counts) {
      row.counts[lead.status] += n;
      totals[lead.status] += n;
    }
    row.total += n;
    total += n;
    if (!CLOSED_STATUSES.has(lead.status)) {
      row.in_work += n;
      inWork += n;
    }
  }

  const rows = Array.from(byId.values())
    .filter((r) => r.is_active || r.total > 0)
    .sort((a, b) => b.total - a.total || a.full_name.localeCompare(b.full_name, 'ru'));
  if (unassigned.total > 0) rows.push(unassigned);

  return { statuses: [...statuses], rows, totals, total, in_work: inWork };
}

/** Ссылка на реестр лидов с фильтром ответственного и статуса */
export function leadMatrixHref(userId: string | null, status?: string | null): string {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  params.set('assigned', userId ?? 'unassigned');
  return `/leads?${params.toString()}`;
}
