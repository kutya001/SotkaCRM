import { request, buildQuery, invalidateNamespaces } from '../http';
import type { SellersPageDto } from '../types';

/** Продавцы */
export const sellersApi = {
  /**
   * Страница реестра (серверный режим таблицы): page, limit, search, sort, filters из запроса таблицы;
   * tab (all | my | unassigned), orgs (approved | others), active, manager, subscription — фильтры страницы;
   * phone — один продавец по номеру-ключу (обновление открытой карточки)
   */
  getAll: ({ bypassCache, ...params }: {
    page?: number;
    limit?: number;
    search?: string;
    sort?: string;
    filters?: string;
    tab?: string;
    orgs?: 'approved' | 'others';
    active?: string;
    manager?: string;
    subscription?: string;
    phone?: string;
    bypassCache?: boolean;
  } = {}) =>
    request<SellersPageDto>(`/api/v1/sellers${buildQuery(params)}`, {
      method: 'GET',
      bypassCache,
    }),
  batch: async (data: {
    seller_ids: string[];
    action: 'change_manager' | 'delete';
    manager_id?: string | null;
  }) => {
    const res = await request<{ affected_count: number; errors?: string[] }>('/api/v1/sellers/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('sellers', 'connections', 'leads', 'payouts', 'dashboard', 'analytics');
    return res;
  },
  /** Консультант берет свободного одобренного продавца себе (подключение ждет подтверждения) */
  /** Подключить продавца с участниками и сопровождением по месяцам (043); создающий — обязательный участник */
  connect: async (
    sellerPhoneOrId: string,
    data: { participants: string[]; maintenance?: { month_index: number; user_ids: string[] }[] }
  ) => {
    const res = await request<{
      success: boolean;
      seller_phone: string;
      connection_id?: string;
      confirmation_status?: 'pending' | 'confirmed';
      skipped?: string[];
      message?: string;
    }>(`/api/v1/sellers/${encodeURIComponent(sellerPhoneOrId)}/connect`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('sellers', 'connections', 'leads', 'payouts', 'dashboard', 'analytics');
    return res;
  },
  checkAvailableLeads: (options?: { bypassCache?: boolean }) =>
    request<{ has_available_leads: boolean; available_count: number }>(
      '/api/v1/sellers/available-leads-check',
      {
        method: 'GET',
        bypassCache: options?.bypassCache,
      }
    ),
  linkLead: async (
    sellerPhone: string,
    leadId: string,
    options?: { participants?: string[]; maintenance?: { month_index: number; user_ids: string[] }[] }
  ) => {
    const res = await request<any>(`/api/v1/sellers/${encodeURIComponent(sellerPhone)}/link-lead`, {
      method: 'POST',
      body: JSON.stringify({ lead_id: leadId, participants: options?.participants, maintenance: options?.maintenance }),
    });
    invalidateNamespaces('sellers', 'leads', 'connections', 'dashboard', 'analytics');
    return res;
  },
  unlinkLead: async (sellerPhoneOrId: string) => {
    const res = await request<any>(`/api/v1/sellers/${encodeURIComponent(sellerPhoneOrId)}/unlink-lead`, {
      method: 'POST',
    });
    invalidateNamespaces('sellers', 'leads', 'connections', 'dashboard', 'analytics');
    return res;
  },
  getTransactions: (sellerPhoneOrId: string, options?: { bypassCache?: boolean }) =>
    request<{
      organization_id: string | number | null;
      seller_phone: string;
      transactions: {
        items: Array<{
          id?: string | number;
          date?: string;
          type?: string;
          description?: string;
          amount?: number;
          status?: string;
        }>;
        total: number;
        total_topups: number;
        total_charges: number;
        total_amount: number;
      };
      warning?: string;
    }>(`/api/v1/sellers/${encodeURIComponent(sellerPhoneOrId)}/transactions`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** Обновление итогов транзакций Sotka HQ (пополнения / списания) для продавцов без итогов или с устаревшими */
  refreshHqTotals: async (params?: { stale_hours?: number | null; limit?: number }) => {
    const res = await request<{ refreshed: number; queued: number; remaining: number }>('/api/v1/sellers/hq-totals', {
      method: 'POST',
      body: JSON.stringify(params || {}),
    });
    invalidateNamespaces('sellers');
    return res;
  },
  /** Без параметров — реестр Sotka HQ с позиции курсора до конца или бюджета времени (done = false — не весь); с limit — одну порцию */
  syncSotka: async (params?: { offset?: number; limit?: number }) => {
    const res = await request<{ synced_count: number; total_available: number; duration_ms: number; done?: boolean; next_offset?: number }>(
      '/api/v1/sellers/sync',
      {
        method: 'POST',
        body: JSON.stringify(params || {}),
      }
    );
    invalidateNamespaces('sellers', 'dashboard', 'analytics');
    return res;
  },
};
