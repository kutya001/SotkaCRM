import { NextResponse } from 'next/server';
import { requirePermission, PermissionError } from '@/lib/auth/check-role';
import { isCronRequestAuthorized } from '@/lib/auth/secret-compare';
import { createAdminClient } from '@/lib/supabase/admin';
import { authenticateSotkaAdmin, logoutSotkaSession, fetchTransactions } from '@/lib/services/sotka-api';
import { syncSotkaSellers } from '@/lib/services/sotka-sync';
import { roundMoney } from '@/lib/utils/money';
import { parseDateToISO } from '@/lib/sotka';
import type { Database } from '@/types/database.types';

export const dynamic = 'force-dynamic';
// Как у POST /api/v1/sellers/sync: продавцы — до SELLERS_BUDGET_MS, платежи — до MAX_EXECUTION_MS
export const maxDuration = 60;
const SELLERS_BUDGET_MS = 20_000;
const MAX_EXECUTION_MS = 40_000;

async function handleSync(request: Request) {
  const startTime = Date.now();
  let token = '';
  let syncedSellersCount = 0;
  let syncedPaymentsCount = 0;
  const warnings: string[] = [];

  try {
    // 0. Валидация серверной конфигурации окружения
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      console.error('[Sotka Sync] Отсутствует SUPABASE_SERVICE_ROLE_KEY в переменных среды');
      return NextResponse.json(
        {
          success: false,
          error:
            'Серверная конфигурация Supabase не завершена: переменная SUPABASE_SERVICE_ROLE_KEY отсутствует в Environment Variables.',
        },
        { status: 500 }
      );
    }

    const sotkaPhone = process.env.SOTKA_API_PHONE;
    const sotkaPassword = process.env.SOTKA_API_PASSWORD;
    if (!sotkaPhone || !sotkaPassword) {
      console.error('[Sotka Sync] Отсутствуют учетные данные SOTKA_API_PHONE или SOTKA_API_PASSWORD');
      return NextResponse.json(
        {
          success: false,
          error:
            'Учетные данные Sotka API (SOTKA_API_PHONE / SOTKA_API_PASSWORD) не заданы в Environment Variables.',
        },
        { status: 500 }
      );
    }

    // 1. Проверка прав: Bearer CRON_SECRET (для Vercel Cron) или активная сессия с правом «sellers.sync»
    const isCronAuthorized = isCronRequestAuthorized(request.headers.get('authorization'));

    if (!isCronAuthorized) {
      try {
        await requirePermission('sellers.sync');
      } catch (authErr: any) {
        if (authErr instanceof PermissionError) {
          return NextResponse.json(
            { error: 'Доступ запрещен. Запуск синхронизации требует право «Запускать синхронизацию API Sotka HQ».' },
            { status: 403 }
          );
        }
        const msg: string = authErr?.message || '';
        if (msg.includes('заблокирована')) {
          return NextResponse.json({ error: msg }, { status: 403 });
        }
        return NextResponse.json(
          { error: 'Требуется авторизация.' },
          { status: 401 }
        );
      }
    }

    const adminSupabase = createAdminClient();
    const CHUNK_SIZE = 200;

    // 2. Авторизация во внешнем API
    token = await authenticateSotkaAdmin();

    // 3. Продавцы — общий сервис с курсором (тот же путь, что кнопка «Синхронизировать»): если реестр
    // не уложился в бюджет, следующий запуск продолжит с той же позиции
    const sellersRes = await syncSotkaSellers({ token, startedAt: startTime, timeBudgetMs: SELLERS_BUDGET_MS });
    syncedSellersCount = sellersRes.syncedCount;
    if (!sellersRes.done) {
      warnings.push(
        `Продавцы синхронизированы частично (${sellersRes.nextOffset} из ${sellersRes.total}): следующий запуск продолжит с этой позиции.`
      );
    }

    // 4. Выгрузка транзакций (изолирована в try/catch для предотвращения отката синхронизации продавцов)
    try {
      let txOffset = 0;
      const txLimit = 100;
      let hasMoreTx = true;

      while (hasMoreTx) {
        if (Date.now() - startTime > MAX_EXECUTION_MS) {
          warnings.push('Лимит времени: синхронизация транзакций приостановлена.');
          break;
        }

        const { items, total } = await fetchTransactions(token, txOffset, txLimit);

        if (items.length === 0) {
          hasMoreTx = false;
          break;
        }

        const paymentsToUpsert: Database['public']['Tables']['payments']['Insert'][] = items.map((item) => {
          const rawDigits = item.user_phone ? String(item.user_phone).replace(/\D/g, '') : '';
          const normalizedPhone = rawDigits.startsWith('996')
            ? rawDigits
            : `996${rawDigits}`;

          return {
            payment_id: String(item.payment_id),
            user_phone: normalizedPhone,
            user_name: item.user_name || null,
            user_id: item.user_id ? String(item.user_id) : null,
            amount: roundMoney(item.amount),
            date_time: parseDateToISO(item.date_time) || new Date().toISOString(),
            tran_type: item.tran_type || 'topup',
            description: item.description || null,
            status: item.status || 'succeeded',
            synced_at: new Date().toISOString(),
          };
        });

        // Дедупликация платежей по payment_id в рамках текущего батча
        const paymentsMap = new Map<string, Database['public']['Tables']['payments']['Insert']>();
        for (const p of paymentsToUpsert) {
          paymentsMap.set(p.payment_id, p);
        }
        const uniquePayments = Array.from(paymentsMap.values());

        // Чанкинг вставки платежей порциями по CHUNK_SIZE
        let hasChunkError = false;
        for (let i = 0; i < uniquePayments.length; i += CHUNK_SIZE) {
          const chunk = uniquePayments.slice(i, i + CHUNK_SIZE);
          const { error: paymentsUpsertError } = await adminSupabase
            .from('payments')
            .upsert(chunk, { onConflict: 'payment_id' });

          if (paymentsUpsertError) {
            console.error('[Sotka Sync] Ошибка upsert платежей:', paymentsUpsertError);
            warnings.push(`Ошибка сохранения порции платежей: ${paymentsUpsertError.message}`);
            hasChunkError = true;
            break;
          }
        }

        if (hasChunkError) {
          break;
        }

        syncedPaymentsCount += uniquePayments.length;
        txOffset += items.length;

        if (txOffset >= total || items.length < txLimit) {
          hasMoreTx = false;
        }
      }
    } catch (txErr: any) {
      console.warn('[Sotka Sync] Выгрузка транзакций завершилась с предупреждением:', txErr?.message);
      warnings.push(`Транзакции не синхронизированы: ${txErr?.message || 'Маршрут недоступен'}`);
    }


    const durationMs = Date.now() - startTime;
    console.info(
      `[Sotka Sync] Успешно завершено за ${durationMs}ms: продавцов=${syncedSellersCount}, платежей=${syncedPaymentsCount}`
    );

    return NextResponse.json({
      success: true,
      syncedSellers: syncedSellersCount,
      sellersCount: syncedSellersCount,
      syncedPayments: syncedPaymentsCount,
      paymentsCount: syncedPaymentsCount,
      durationMs,
      timestamp: new Date().toISOString(),
      warnings: warnings.length > 0 ? warnings : undefined,
    });
  } catch (err: any) {
    console.error('[Sotka Sync] Критическая ошибка синхронизации Sotka API:', err);
    return NextResponse.json(
      {
        success: false,
        error: err?.message || 'Неизвестная ошибка при синхронизации',
        syncedSellers: syncedSellersCount,
        sellersCount: syncedSellersCount,
        syncedPayments: syncedPaymentsCount,
        paymentsCount: syncedPaymentsCount,
      },
      { status: 500 }
    );
  } finally {
    // 5. Гарантированная инвалидация сессии в Sotka API
    if (token) {
      await logoutSotkaSession(token);
    }
  }
}

export async function POST(request: Request) {
  return handleSync(request);
}

export async function GET(request: Request) {
  return handleSync(request);
}
