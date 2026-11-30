import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { createAdminClient } from '@/lib/supabase/admin';
import { apiSuccess, apiError, handleApiError } from '@/lib/api/handler';
import { isLeadInScope, leadActorFrom } from '@/lib/leads/status-rules';
import { listLeadEvents } from '@/lib/services/lead-history';

/**
 * GET /api/v1/leads/[id]/history — журнал изменений лида (057): кто, когда и что изменил.
 * Право leads.menu и лид в области видимости — как у комментариев.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requirePermission('leads.menu');
    const { data: lead } = await createAdminClient()
      .from('leads')
      .select('lead_id, created_by, assigned_to')
      .eq('lead_id', id)
      .maybeSingle();
    if (!lead) return apiError('Лид не найден', 'NOT_FOUND', 404);
    if (!isLeadInScope(leadActorFrom(ctx), lead)) {
      return apiError('Лид вне вашей области видимости', 'FORBIDDEN', 403);
    }
    return apiSuccess(await listLeadEvents(id));
  } catch (err) {
    return handleApiError(err);
  }
}
