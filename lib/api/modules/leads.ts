import { request, buildQuery, invalidateNamespaces } from '../http';
import type { LeadsPageDto, LeadHistoryDto, SalesCatalogDto, SalesScriptPayload, SalesTariffPayload, PhoneDuplicatesDto, LeadStatusExtra, LeadCommentDto, LeadCommentsResponse } from '../types';
import type { LeadPlanOption } from '@/lib/leads/profile';

/** Лиды: реестр, статусы, комментарии, история, скрипты продаж */
export const leadsApi = {
  /**
   * Страница реестра (серверный режим таблицы): page, limit, search, sort («поле:asc,поле:desc»),
   * filters (JSON фильтров колонок, registryQueryParams), tab — статус или «today», assigned_to — id или «unassigned»
   */
  getAll: ({ bypassCache, ...params }: {
    page?: number;
    limit?: number;
    search?: string;
    sort?: string;
    filters?: string;
    tab?: string;
    assigned_to?: string;
    bypassCache?: boolean;
  } = {}) =>
    request<LeadsPageDto>(`/api/v1/leads${buildQuery(params)}`, {
      method: 'GET',
      bypassCache,
    }),
  getById: (id: string, options?: { bypassCache?: boolean }) =>
    request<any>(`/api/v1/leads/${encodeURIComponent(id)}`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  /** Тарифы справочника для поля «Желаемый тариф» (052); кэш сбрасывают изменения лидов и тарифов */
  getPlanOptions: () =>
    request<{ items: LeadPlanOption[] }>('/api/v1/leads/plans', { method: 'GET' }),
  /** Дубликаты номера: лиды с тем же номером и продавец платформы (предупреждение, не запрет) */
  checkDuplicates: (phone: string, countryCode?: string | null, excludeLeadId?: string | null) =>
    request<PhoneDuplicatesDto>(
      `/api/v1/leads/duplicates${buildQuery({ phone, country_code: countryCode || undefined, exclude: excludeLeadId || undefined })}`,
      { method: 'GET', bypassCache: true }
    ),
  /** Журнал изменений лида (057): события «было → стало» с автором */
  getHistory: (id: string) =>
    request<LeadHistoryDto>(`/api/v1/leads/${encodeURIComponent(id)}/history`, {
      method: 'GET',
      bypassCache: true,
    }),
  /** Лента комментариев лида (от старых к новым) и право добавлять */
  getComments: (id: string) =>
    request<LeadCommentsResponse>(`/api/v1/leads/${encodeURIComponent(id)}/comments`, {
      method: 'GET',
      bypassCache: true,
    }),
  addComment: async (id: string, body: string) => {
    const res = await request<{ comment: LeadCommentDto; history_available: boolean }>(
      `/api/v1/leads/${encodeURIComponent(id)}/comments`,
      { method: 'POST', body: JSON.stringify({ body }) }
    );
    invalidateNamespaces('leads', 'dashboard');
    return res;
  },
  create: async (data: any) => {
    const res = await request<any>('/api/v1/leads', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('leads', 'dashboard', 'analytics');
    return res;
  },
  update: async (id: string, data: any) => {
    const res = await request<any>(`/api/v1/leads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('leads', 'dashboard', 'analytics');
    return res;
  },
  /**
   * Смена статуса. Третий аргумент — причина отмены (строка) или поля статуса: причина из списка,
   * дата встречи, дата следующего контакта. Тот же статус «Встреча» / «Перезвонить» с новой датой — перенос.
   */
  updateStatus: async (id: string, status: string, extra?: string | LeadStatusExtra) => {
    const fields = typeof extra === 'string' ? { cancel_reason: extra } : extra || {};
    const res = await request<any>(`/api/v1/leads/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, ...fields }),
    });
    invalidateNamespaces('leads', 'dashboard', 'analytics');
    return res;
  },
  updateAssigned: async (id: string, assignedTo: string | null) => {
    const res = await request<any>(`/api/v1/leads/${encodeURIComponent(id)}/assigned`, {
      method: 'PATCH',
      body: JSON.stringify({ assigned_to: assignedTo }),
    });
    invalidateNamespaces('leads', 'dashboard', 'analytics');
    return res;
  },
  delete: async (id: string) => {
    const res = await request<{ success: boolean; deleted_id: string }>(
      `/api/v1/leads/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
    invalidateNamespaces('leads', 'dashboard', 'analytics');
    return res;
  },
  linkSeller: async (
    id: string,
    sellerPhone: string,
    options?: {
      participants?: string[];
      maintenance?: { month_index: number; user_ids: string[] }[];
      managerId?: string | null;
      /** Комментарий к привязке — запись в истории лида («Статус «Подписан» (продавец …): …») */
      comment?: string;
    }
  ) => {
    const res = await request<any>(`/api/v1/leads/${encodeURIComponent(id)}/link-seller`, {
      method: 'POST',
      body: JSON.stringify({
        seller_phone: sellerPhone,
        participants: options?.participants,
        maintenance: options?.maintenance,
        manager_id: options?.managerId ?? undefined,
        comment: options?.comment || undefined,
      }),
    });
    invalidateNamespaces('leads', 'sellers', 'connections', 'dashboard', 'analytics');
    return res;
  },
  /** Отвязка от продавца; comment — запись в истории лида */
  unlinkSeller: async (id: string, comment?: string) => {
    const res = await request<any>(`/api/v1/leads/${encodeURIComponent(id)}/unlink-seller`, {
      method: 'POST',
      body: JSON.stringify({ comment: comment || undefined }),
    });
    invalidateNamespaces('leads', 'sellers', 'connections', 'dashboard', 'analytics');
    return res;
  },
  batch: async (data: {
    lead_ids: string[];
    action: 'change_status' | 'change_assigned' | 'delete';
    status?: string;
    cancel_reason?: string;
    cancel_reason_code?: string;
    meeting_at?: string;
    next_contact_at?: string;
    postponed_until?: string;
    trial_until?: string;
    comment?: string;
    assigned_to?: string | null;
  }) => {
    const res = await request<any>('/api/v1/leads/batch', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('leads', 'dashboard', 'analytics');
    return res;
  },
  /** Шаблоны скриптов продаж и тарифы с правками администратора; includeHidden — со скрытыми (для редактора) */
  getScriptCatalog: (options?: { includeHidden?: boolean; bypassCache?: boolean }) =>
    request<SalesCatalogDto>(`/api/v1/leads/scripts${buildQuery({ include_hidden: options?.includeHidden ? '1' : undefined })}`, {
      method: 'GET',
      bypassCache: options?.bypassCache,
    }),
  createScript: async (data: SalesScriptPayload) => {
    const res = await request<{ id: string }>('/api/v1/leads/scripts', { method: 'POST', body: JSON.stringify(data) });
    invalidateNamespaces('scripts');
    return res;
  },
  saveScript: async (id: string, data: SalesScriptPayload) => {
    const res = await request<{ id: string }>(`/api/v1/leads/scripts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('scripts');
    return res;
  },
  /** Вернуть стандартный шаблон к исходному тексту или удалить свой */
  resetScript: async (id: string) => {
    const res = await request<{ id: string }>(`/api/v1/leads/scripts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    invalidateNamespaces('scripts');
    return res;
  },
  saveScriptTariff: async (id: string, data: SalesTariffPayload) => {
    const res = await request<{ id: string }>(`/api/v1/leads/scripts/tariffs/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
    invalidateNamespaces('scripts');
    return res;
  },
  resetScriptTariff: async (id: string) => {
    const res = await request<{ id: string }>(`/api/v1/leads/scripts/tariffs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    invalidateNamespaces('scripts');
    return res;
  },
};
