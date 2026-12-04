// Проверка пакета «Телефон консультанта»: срок шага лида в строке списка и сортировка по нему, прошедшие встречи
// во вкладке «На сегодня», варианты «через 1 ч / сегодня», поиск по номеру в любой форме и по имени, каркас
// загрузки таблиц, защита введенного текста в окнах, ошибки сети по-русски.
// Запуск: node --experimental-strip-types scripts/verify-consultant-phone.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readApiClientSource } from './lib/api-client-source.mjs';
import { readDataJournalSource } from './lib/data-journal-source.mjs';
import {
  describeNextStepWhen,
  nextStepIso,
  nextStepState,
  nextStepSummary,
  nextStepTime,
  overdueSpan,
} from '../lib/leads/next-step.ts';
import {
  countLeadStatuses,
  dueTodayCount,
  isLeadDueToday,
  isMeetingDue,
  isMeetingToday,
  leadCountsFromAggregate,
} from '../lib/leads/stats.ts';
import { phoneQueryDigits, phoneSearchForms, rowMatchesSearch, searchableText } from '../lib/utils/table-search.ts';
import { NETWORK_ERROR_MESSAGE, httpStatusMessage, humanizeErrorMessage, isNetworkFailure } from '../lib/api/network-errors.ts';
import { defaultLeadsSort } from '../lib/leads/registry.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// 28.11.2026 12:00 по Бишкеку (UTC+6)
const now = new Date('2026-11-28T06:00:00Z');
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();

// --- Срок шага лида ---------------------------------------------------------------------------------------
{
  assert.equal(nextStepIso({ status: 'Встреча', meeting_at: '2026-11-28T09:00:00Z' }), '2026-11-28T09:00:00Z');
  assert.equal(nextStepIso({ status: 'Перезвонить', next_contact_at: '2026-11-28T09:00:00Z' }), '2026-11-28T09:00:00Z');
  assert.equal(nextStepIso({ status: 'Отложен', postponed_until: '2026-12-28T06:00:00Z' }), '2026-12-28T06:00:00Z');
  assert.equal(nextStepIso({ status: 'Пробный период', trial_until: '2026-12-01T06:00:00Z' }), '2026-12-01T06:00:00Z');
  assert.equal(nextStepIso({ status: 'Открыт', meeting_at: '2026-11-28T09:00:00Z' }), null, 'у статуса нет шага');
  assert.equal(nextStepIso({ status: 'Встреча', meeting_at: null }), null);
  assert.equal(nextStepIso({ status: 'Встреча', meeting_at: 'мусор' }), null);
  assert.equal(nextStepTime({ status: 'Встреча', meeting_at: '2026-11-28T09:00:00Z' }), Date.parse('2026-11-28T09:00:00Z'));
  assert.equal(nextStepTime({ status: 'Назначен' }), null);

  assert.equal(nextStepState(iso(now.getTime() - MIN), now), 'overdue');
  assert.equal(nextStepState('2026-11-28T17:59:00Z', now), 'today', '23:59 по Бишкеку — еще сегодня');
  assert.equal(nextStepState('2026-11-28T18:00:00Z', now), 'future', '00:00 следующего дня — позже');

  assert.equal(overdueSpan(now.getTime() - 25 * MIN, now), '25 мин');
  assert.equal(overdueSpan(now.getTime() - 20 * 1000, now), '1 мин', 'меньше минуты — 1 мин');
  assert.equal(overdueSpan(now.getTime() - 3 * HOUR - 10 * MIN, now), '3 ч');
  assert.equal(overdueSpan(now.getTime() - 2 * DAY - HOUR, now), '2 дн.');

  assert.equal(describeNextStepWhen(iso(now.getTime() - 25 * MIN), now), 'просрочено 25 мин');
  assert.equal(describeNextStepWhen('2026-11-28T09:00:00Z', now), 'сегодня 15:00');
  assert.equal(describeNextStepWhen('2026-11-29T06:00:00Z', now), 'завтра 12:00');
  assert.equal(describeNextStepWhen('2026-11-29T17:59:00Z', now), 'завтра 23:59');
  assert.equal(describeNextStepWhen('2026-11-29T18:00:00Z', now), '30.11 00:00', 'послезавтра — с датой');
  assert.equal(describeNextStepWhen('2026-12-05T06:00:00Z', now), '05.12 12:00');
  assert.equal(describeNextStepWhen('2027-01-10T06:00:00Z', now), '10.01.2027 12:00', 'другой год — с годом');

  assert.deepEqual(nextStepSummary({ status: 'Встреча', meeting_at: '2026-11-28T09:00:00Z' }, now), {
    text: 'Встреча сегодня 15:00',
    state: 'today',
  });
  assert.deepEqual(nextStepSummary({ status: 'Перезвонить', next_contact_at: iso(now.getTime() - 2 * DAY - HOUR) }, now), {
    text: 'Звонок: просрочено 2 дн.',
    state: 'overdue',
  });
  assert.equal(nextStepSummary({ status: 'Отложен', postponed_until: '2026-11-29T06:00:00Z' }, now).text, 'Вернуться завтра 12:00');
  assert.equal(nextStepSummary({ status: 'Пробный период', trial_until: '2026-12-05T06:00:00Z' }, now).text, 'Конец пробного 05.12 12:00');
  assert.equal(nextStepSummary({ status: 'Подписан' }, now), null);
}

// --- «На сегодня»: прошедшие встречи без итога -------------------------------------------------------------
{
  const yesterday = { status: 'Встреча', meeting_at: '2026-11-27T09:00:00Z' };
  const today = { status: 'Встреча', meeting_at: '2026-11-28T09:00:00Z' };
  const tomorrow = { status: 'Встреча', meeting_at: '2026-11-29T09:00:00Z' };
  assert.equal(isMeetingToday(yesterday, now), false);
  assert.equal(isMeetingDue(yesterday, now), true, 'вчерашняя встреча — в «На сегодня»');
  assert.equal(isMeetingDue(today, now), true);
  assert.equal(isMeetingDue(tomorrow, now), false);
  assert.equal(isLeadDueToday(yesterday, now), true);
  assert.equal(isLeadDueToday(tomorrow, now), false);

  const counts = countLeadStatuses(
    [yesterday, today, tomorrow, { status: 'Перезвонить', next_contact_at: '2026-11-26T05:00:00Z' }, { status: 'Открыт' }],
    now
  );
  assert.equal(counts.meetingsToday, 1);
  assert.equal(counts.meetingsDue, 2);
  assert.equal(dueTodayCount(counts), 3, 'две встречи и просроченный звонок');

  const agg = leadCountsFromAggregate({ meetings_today: 1, meetings_due: 4, callback_due: 2, postponed_due: 1, trial_due: 0 });
  assert.equal(agg.meetingsDue, 4);
  assert.equal(dueTodayCount(agg), 7);
}

// --- Поиск по таблице: номер в любой форме, имя связанной записи ---------------------------------------------
{
  assert.equal(searchableText({ user_id: 'u1', full_name: 'Айбек Асанов' }), 'Айбек Асанов');
  assert.equal(searchableText([{ full_name: 'Айбек' }, { name: 'Бермет' }]), 'Айбек Бермет');
  assert.equal(searchableText(null), '');
  assert.equal(searchableText(700123456), '700123456');

  const forms = phoneSearchForms('+996 700 123 456');
  for (const f of ['996700123456', '700123456', '0700123456']) assert.ok(forms.split(' ').includes(f), `нет формы ${f}`);
  assert.ok(phoneSearchForms('+7 701 123 45 67').split(' ').includes('87011234567'), 'Казахстан — с «8»');
  assert.equal(phoneSearchForms(''), '');

  assert.equal(phoneQueryDigits('0700 123 456'), '0700123456');
  assert.equal(phoneQueryDigits('+996 (700) 12-34-56'), '996700123456');
  assert.equal(phoneQueryDigits('70'), null, 'меньше 3 цифр — не номер');
  assert.equal(phoneQueryDigits('Айбек 700'), null, 'с буквами — не номер');

  const entry = { text: ['лид', '700123456', 'айбек асанов', 'магазин береке'].join('\u0001'), phones: phoneSearchForms('+996 700 123 456') };
  for (const q of ['0700 123 456', '+996 700 123 456', '996700123456', '700123', '123 456', 'Айбек', 'береке']) {
    assert.ok(rowMatchesSearch(entry, q), `не нашлось по «${q}»`);
  }
  for (const q of ['0555 123 456', 'Бермет']) assert.ok(!rowMatchesSearch(entry, q), `лишнее совпадение по «${q}»`);
  assert.ok(rowMatchesSearch(entry, '   '), 'пустой запрос — все строки');
}

// --- Ошибки сети ------------------------------------------------------------------------------------------
{
  for (const msg of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'fetch failed']) {
    assert.ok(isNetworkFailure(msg), msg);
    assert.equal(humanizeErrorMessage(msg), NETWORK_ERROR_MESSAGE);
  }
  assert.ok(isNetworkFailure(new TypeError('Failed to fetch')));
  assert.equal(isNetworkFailure('Лид не найден'), false);
  assert.equal(humanizeErrorMessage('Лид не найден'), 'Лид не найден', 'ответ сервера — как есть');
  for (const status of [401, 403, 404, 413, 429, 500, 502, 503, 504]) assert.match(httpStatusMessage(status), /[А-Яа-я]/, `код ${status}`);
  assert.match(httpStatusMessage(502), /временно недоступен/);
}

// --- Код: где это подключено -------------------------------------------------------------------------------
{
  const leadsPage = read('app/leads/page.tsx');
  assert.ok(leadsPage.includes('dueTodayCount(stats)'), 'вкладка «На сегодня» считает прошедшие встречи');
  assert.ok(leadsPage.includes('sortValue: (row) => nextStepTime(row)'), 'колонка «Следующий шаг» сортируется по сроку');
  // Серверный режим реестра (пакет 10): «На сегодня» без своей сортировки — по сроку шага, самые давние первыми
  assert.deepEqual(defaultLeadsSort('today'), [{ field: 'next_step', order: 'asc' }], '«На сегодня» — по сроку');
  assert.deepEqual(defaultLeadsSort('all'), [{ field: 'created_at', order: 'desc' }]);
  assert.match(read('lib/services/leads-registry.ts'), /defaultLeadsSort\(tab\)/);
  assert.ok(leadsPage.includes('<LeadNextStepInline'), 'срок шага в строке списка на телефоне');
  assert.ok(!leadsPage.includes('На сегодня: встречи и звонки'), 'подпись фильтра без «встречи и звонки»');

  const dialog = read('components/leads/LeadStatusDialog.tsx');
  assert.match(dialog, /LEAD_SOON_PRESET_HOURS = \[1, 2\]/);
  assert.ok(dialog.includes('label: `Через ${h} ч`'), 'варианты «Через 1 ч», «Через 2 ч»');
  assert.ok(dialog.includes('Сегодня ${LEAD_TODAY_PRESET_HOUR}:00'), 'вариант «Сегодня 18:00»');
  assert.ok(dialog.includes('Эта дата уже прошла'), 'предупреждение о прошедшей дате');
  assert.ok(dialog.includes('current.getTime() > Date.now()'), 'при переносе прошедшая дата не ставится по умолчанию');

  const journal = readDataJournalSource();
  assert.ok(journal.includes('const showSkeleton = refreshing && data.length === 0'), 'каркас строк при загрузке');
  assert.ok(journal.includes('Ничего не найдено по поиску или фильтрам'));
  assert.ok(journal.includes('rowMatchesSearch(searchEntryOf(item), q)'), 'поиск через table-search');
  assert.ok(journal.includes('if (col?.sortValue) return col.sortValue(row)'), 'сортировка вычисляемых колонок');
  assert.ok(!read('app/sellers/page.tsx').includes('Загрузка базы продавцов'), 'продавцы: таблица не заменяется спиннером');

  const modal = read('components/ui/Modal.tsx');
  assert.ok(modal.includes('Отменить изменения?'));
  assert.ok(modal.includes('const guardUnsaved = guardUnsavedProp ?? Boolean(formId)'));
  assert.ok(modal.includes('useModalBehavior(open, requestClose'), 'Escape — через вопрос');
  assert.ok(modal.includes('requestClose();'), 'подложка — через вопрос');
  assert.ok(read('components/ui/ConfirmDialog.tsx').includes('guardUnsaved={Boolean(children)}'));
  assert.ok(read('components/ui/EntityModal.tsx').includes("guardUnsaved={mode !== 'view'}"));
  assert.ok(read('components/leads/LeadCommentsModal.tsx').includes('guardUnsaved'));
  assert.ok(read('components/leads/WhatsAppScriptModal.tsx').includes('data-discard-ignore'), 'поиск скрипта не считается вводом');

  const client = readApiClientSource();
  assert.ok(client.includes("err.code = 'NETWORK_ERROR'"), 'клиент API: сбой сети — по-русски');
  assert.ok(client.includes('httpStatusMessage(response.status)'), 'страница ошибки шлюза — текст по коду');
  assert.ok(read('components/ui/Toast.tsx').includes('humanizeErrorMessage(message)'), 'уведомления переводят сбой сети');
  assert.ok(read('components/layout/AppShell.tsx').includes('<NetworkStatusBanner />'), 'плашка «Нет подключения»');

  const mapping = read('app/leads/mapping-actions.ts');
  assert.ok(mapping.includes('phoneQueryDigits(searchQuery)'), 'окно привязки: номер в любой форме');
  assert.ok(mapping.includes('limited: enriched.length >= MAPPING_SELLERS_LIMIT'));
  assert.ok(read('components/leads/LeadSellerMappingModal.tsx').includes('Показаны первые 50 продавцов'));

  const sql = read('supabase/migrations/064_meetings_due.sql');
  assert.ok(sql.includes("'meetings_due'"), 'счетчик прошедших встреч в базе');
  assert.ok(sql.includes("'meetings_today'"), 'прежний счетчик сохранен');
  assert.doesNotMatch(sql, /\b(DROP|DELETE|TRUNCATE)\b/);
  assert.ok(sql.includes('GRANT EXECUTE ON FUNCTION public.crm_lead_counts(uuid, text, timestamptz, timestamptz) TO service_role'));
  assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));
}

console.log('verify-consultant-phone: OK');
