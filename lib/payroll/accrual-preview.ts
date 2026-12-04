/**
 * Предпросмотр начислений и долей при подтверждении (миграция 065: crm_preview_accruals, crm_preview_confirmation).
 * База выполняет то же начисление и откатывает его, здесь — разбор ответа и сводка по сотрудникам.
 * Файл чистый: используется окнами начисления и подтверждения и scripts/verify-admin-payroll.mjs.
 */

import type { AccrualSkips } from './accrual-skips.ts';

export interface PreviewAccrualRow {
  employee_id: string;
  operation_type: 'accrual_connection' | 'accrual_maintenance';
  settlement_month: string;
  amount: number;
  connection_id: string | null;
  note: string;
}

export interface AccrualPreview {
  rows: PreviewAccrualRow[];
  /** Что не будет начислено и почему (066): ждет платного тарифа, сгоревший месяц, нет сопровождающих… */
  skips: AccrualSkips;
}

export interface EmployeeAccrualSummary {
  employee_id: string;
  connectionCount: number;
  connectionAmount: number;
  maintenanceCount: number;
  maintenanceAmount: number;
  total: number;
  rows: PreviewAccrualRow[];
}

function toTiyin(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function parseAccrualPreviewRows(raw: unknown): PreviewAccrualRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && typeof (r as any).employee_id === 'string')
    .map((r) => ({
      employee_id: String(r.employee_id),
      operation_type: r.operation_type === 'accrual_maintenance' ? 'accrual_maintenance' : 'accrual_connection',
      settlement_month: String(r.settlement_month ?? ''),
      amount: toTiyin(r.amount) / 100,
      connection_id: typeof r.connection_id === 'string' ? r.connection_id : null,
      note: String(r.note ?? ''),
    }));
}

/** Сводка по сотрудникам: сначала с большей суммой */
export function groupAccrualPreview(rows: PreviewAccrualRow[]): EmployeeAccrualSummary[] {
  const map = new Map<string, EmployeeAccrualSummary & { _c: number; _m: number }>();
  for (const row of rows) {
    let s = map.get(row.employee_id);
    if (!s) {
      s = {
        employee_id: row.employee_id,
        connectionCount: 0,
        connectionAmount: 0,
        maintenanceCount: 0,
        maintenanceAmount: 0,
        total: 0,
        rows: [],
        _c: 0,
        _m: 0,
      };
      map.set(row.employee_id, s);
    }
    if (row.operation_type === 'accrual_maintenance') {
      s.maintenanceCount += 1;
      s._m += toTiyin(row.amount);
    } else {
      s.connectionCount += 1;
      s._c += toTiyin(row.amount);
    }
    s.rows.push(row);
  }
  return Array.from(map.values())
    .map(({ _c, _m, ...s }) => ({
      ...s,
      connectionAmount: _c / 100,
      maintenanceAmount: _m / 100,
      total: (_c + _m) / 100,
    }))
    .sort((a, b) => b.total - a.total || a.employee_id.localeCompare(b.employee_id));
}

export function previewTotal(rows: PreviewAccrualRow[]): number {
  return rows.reduce((sum, r) => sum + toTiyin(r.amount), 0) / 100;
}

// ---------------------------------------------------------------------------
// Подтверждение подключения: доли участников
// ---------------------------------------------------------------------------

export interface ConfirmationShare {
  employee_id: string;
  amount: number;
  /** «1/2», «1/3»; пусто — один участник */
  share: string;
}

export interface ConnectionConfirmationPreview {
  connection_id: string;
  /** Ожидало подтверждения (иначе бонус не создается) */
  wasPending: boolean;
  /** Месяц бонуса за подключение «ГГГГ-ММ» (месяц подтверждения) */
  bonusMonth: string | null;
  /** Первый месяц сопровождения «ГГГГ-ММ» */
  maintenanceStart: string | null;
  total: number;
  shares: ConfirmationShare[];
}

// В примечании начисления «(доля i/n)» — номер участника i из n; бонус делится поровну, поэтому доля — 1/n
const SHARE_RE = /\(доля \d+\/(\d+)\)/;

/** Ответ crm_preview_confirmation → по подключениям: доли, месяц бонуса, начало сопровождения */
export function parseConfirmationPreview(raw: unknown): ConnectionConfirmationPreview[] {
  const data = (raw && typeof raw === 'object' ? raw : {}) as { connections?: unknown; rows?: unknown };
  const conns = Array.isArray(data.connections) ? data.connections : [];
  const rows = Array.isArray(data.rows) ? data.rows : [];
  return conns
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object' && typeof (c as any).connection_id === 'string')
    .map((c) => {
      const id = String(c.connection_id);
      const own = rows.filter(
        (r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && (r as any).connection_id === id
      );
      const shares: ConfirmationShare[] = own.map((r) => ({
        employee_id: String(r.employee_id ?? ''),
        amount: toTiyin(r.amount) / 100,
        share: (() => {
          const n = String(r.note ?? '').match(SHARE_RE)?.[1];
          return n ? `1/${n}` : '';
        })(),
      }));
      return {
        connection_id: id,
        wasPending: c.was_pending === true,
        bonusMonth: typeof c.accrual_month === 'string' && c.accrual_month ? c.accrual_month : null,
        maintenanceStart:
          typeof c.maintenance_month_start === 'string' && c.maintenance_month_start ? c.maintenance_month_start : null,
        total: shares.reduce((sum, s) => sum + toTiyin(s.amount), 0) / 100,
        shares,
      };
    });
}

/** Итог по сотрудникам для массового подтверждения: кто сколько получит */
export function sumConfirmationShares(previews: ConnectionConfirmationPreview[]): { employee_id: string; amount: number; count: number }[] {
  const map = new Map<string, { amount: number; count: number }>();
  for (const p of previews) {
    if (!p.wasPending) continue;
    for (const s of p.shares) {
      const cur = map.get(s.employee_id) || { amount: 0, count: 0 };
      cur.amount += toTiyin(s.amount);
      cur.count += 1;
      map.set(s.employee_id, cur);
    }
  }
  return Array.from(map.entries())
    .map(([employee_id, v]) => ({ employee_id, amount: v.amount / 100, count: v.count }))
    .sort((a, b) => b.amount - a.amount || a.employee_id.localeCompare(b.employee_id));
}
