/**
 * Журнал изменений лида (миграция 057): события с автором и именами для показа.
 * Права проверяет вызывающий код (leads.menu и область видимости лида).
 * До миграции таблицы нет — журнал пустой (history_available: false).
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { isMissingRelationError } from '@/lib/supabase/missing';
import type { LeadEventDto } from '@/lib/leads/history';

export interface LeadHistoryResult {
  events: LeadEventDto[];
  /** Имена сотрудников, упомянутых в событиях (ответственный «было → стало») */
  users: Record<string, string>;
  /** Названия тарифов (желаемый тариф) */
  plans: Record<string, string>;
  history_available: boolean;
}

/** Имя для интерфейса: короткое, если задано, иначе полное ФИО */
export function displayEmployeeName(u: { full_name?: string | null; short_name?: string | null } | null | undefined): string {
  return (u?.short_name || '').trim() || (u?.full_name || '').trim() || 'Сотрудник';
}

export async function listLeadEvents(leadId: string): Promise<LeadHistoryResult> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('lead_events')
    .select('event_id, lead_id, actor_id, event_type, changes, created_at')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: true })
    .limit(500);

  if (error) {
    if (isMissingRelationError(error)) return { events: [], users: {}, plans: {}, history_available: false };
    throw error;
  }

  const rows = data || [];
  const userIds = new Set<string>();
  const planIds = new Set<string>();
  for (const r of rows) {
    if (r.actor_id) userIds.add(r.actor_id);
    const changes = (r.changes || {}) as Record<string, [unknown, unknown]>;
    for (const v of changes.assigned_to || []) if (typeof v === 'string') userIds.add(v);
    for (const v of changes.preferred_plan_id || []) if (typeof v === 'string') planIds.add(v);
  }

  const [usersRes, plansRes] = await Promise.all([
    userIds.size
      ? admin.from('users').select('user_id, full_name, short_name, color').in('user_id', Array.from(userIds))
      : Promise.resolve({ data: [] as { user_id: string; full_name: string; short_name: string | null; color: string | null }[] }),
    planIds.size
      ? admin.from('plans').select('plan_id, plan_name').in('plan_id', Array.from(planIds))
      : Promise.resolve({ data: [] as { plan_id: string; plan_name: string }[] }),
  ]);

  const userById = new Map((usersRes.data || []).map((u) => [u.user_id, u]));
  const users = Object.fromEntries((usersRes.data || []).map((u) => [u.user_id, displayEmployeeName(u)]));
  const plans = Object.fromEntries((plansRes.data || []).map((p) => [p.plan_id, p.plan_name]));

  return {
    history_available: true,
    users,
    plans,
    events: rows.map((r) => {
      const actor = r.actor_id ? userById.get(r.actor_id) : null;
      return {
        event_id: r.event_id,
        lead_id: r.lead_id,
        event_type: r.event_type === 'created' ? 'created' : 'updated',
        created_at: r.created_at,
        actor: actor ? { user_id: actor.user_id, name: displayEmployeeName(actor), color: actor.color ?? null } : null,
        changes: (r.changes || {}) as Record<string, [unknown, unknown]>,
      };
    }),
  };
}
