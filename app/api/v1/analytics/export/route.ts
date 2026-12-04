import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/auth/check-role';
import { apiError, handleApiError } from '@/lib/api/handler';
import { createAdminClient } from '@/lib/supabase/admin';
import { parsePeriodParams, periodTimestampBounds } from '@/lib/analytics/period';
import { formatDateTime } from '@/lib/utils/format';
import { formatPhoneDisplay } from '@/lib/utils/phone';

/** Ячейка CSV: кавычки удваиваются */
function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

/** Текст, введенный сотрудниками: начало «=», «+», «-», «@» Excel не исполняет как формулу */
function csvText(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return csvCell(/^[=+\-@]/.test(text) ? `'${text}` : text);
}

/**
 * Выгрузка лидов в CSV (analytics.export): лиды, созданные за период (как в аналитике), — клиент, телефон,
 * статус, ответственный, причина отмены, дата создания (Бишкек), продавец. Без leads.view_all — только свои.
 * POST ?startDate=ГГГГ-ММ-ДД&endDate=ГГГГ-ММ-ДД (включительно); без них — за все время.
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('analytics.export');
    const { profile } = ctx;
    const period = parsePeriodParams(new URL(req.url).searchParams);
    if (period.error) return apiError(period.error, 'VALIDATION_ERROR', 400);
    const bounds = periodTimestampBounds(period);
    const admin = createAdminClient();

    // Все лиды периода постранично: PostgREST отдает не больше 1000 строк за запрос
    const PAGE = 1000;
    const leads: {
      lead_id: string;
      client_name: string | null;
      phone: string;
      country_code: string | null;
      status: string;
      assigned_to: string | null;
      cancel_reason: string | null;
      created_at: string;
      seller_phone: string | null;
    }[] = [];
    for (let from = 0; ; from += PAGE) {
      let query = admin
        .from('leads')
        .select('lead_id, client_name, phone, country_code, status, assigned_to, cancel_reason, created_at, seller_phone')
        .order('created_at', { ascending: false })
        .order('lead_id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (bounds.from) query = query.gte('created_at', bounds.from);
      if (bounds.to) query = query.lte('created_at', bounds.to);
      if (!ctx.canViewAll('leads')) {
        query = query.or(`assigned_to.eq.${profile.user_id},created_by.eq.${profile.user_id}`);
      }
      const { data, error } = await query;
      if (error) throw error;
      leads.push(...((data as typeof leads) || []));
      if (!data || data.length < PAGE) break;
    }

    // Имена ответственных
    const userIds = Array.from(new Set(leads.map((l) => l.assigned_to).filter((id): id is string => Boolean(id))));
    const names = new Map<string, string>();
    for (let i = 0; i < userIds.length; i += 200) {
      const { data: users, error } = await admin
        .from('users')
        .select('user_id, full_name')
        .in('user_id', userIds.slice(i, i + 200));
      if (error) throw error;
      for (const u of users || []) names.set(u.user_id, u.full_name);
    }

    const headers = ['ID лида', 'Клиент', 'Телефон', 'Статус', 'Ответственный', 'Причина отмены', 'Дата создания', 'Продавец'];
    const rows = leads.map((l) => [
      csvCell(l.lead_id),
      csvText(l.client_name),
      // «996 700 123 456» без «+»: Excel не принимает номер за формулу или число
      csvCell(formatPhoneDisplay(l.phone, l.country_code).replace(/^\+/, '')),
      csvCell(l.status),
      csvText(l.assigned_to ? names.get(l.assigned_to) || '' : ''),
      csvText(l.status === 'Отмена' ? l.cancel_reason : ''),
      csvCell(formatDateTime(l.created_at)),
      csvCell(l.seller_phone),
    ]);

    const csvContent = [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\r\n');
    const suffix = period.fromDate || period.toDate ? `_${period.fromDate || 'начало'}_${period.toDate || 'сегодня'}` : '_все';
    const filename = `sotkacrm_leads${suffix}.csv`;

    // BOM — для кириллицы в Excel
    return new NextResponse('﻿' + csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="sotkacrm_leads.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
