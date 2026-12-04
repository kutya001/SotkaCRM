// Проверка счетчиков воронки лидов (lib/leads/stats.ts), «На сегодня» по Бишкеку и ключа дубля номера
// (lib/leads/duplicates.ts). Запуск: node --experimental-strip-types scripts/verify-lead-funnel.mjs
import assert from 'node:assert/strict';
import {
  STATUS_COUNT_KEY,
  bishkekDayBounds,
  countCancelReasons,
  countLeadStatuses,
  isCallbackDue,
  isLeadDueToday,
  isMeetingToday,
} from '../lib/leads/stats.ts';
import { countPhoneKeys, leadPhoneKey } from '../lib/leads/duplicates.ts';
import { LEAD_STATUSES } from '../lib/leads/status-rules.ts';
import { missingColumnName, missingEnumValue, schemaMismatchMessage } from '../lib/supabase/missing.ts';
import { buildLeadStatusMatrix, leadMatrixHref, UNASSIGNED_LABEL, REMOVED_EMPLOYEE_LABEL } from '../lib/leads/matrix.ts';
import { LEAD_PROFILE_FIELDS, describeProfileChanges, diffLeadProfile, isLeadProfileColumn, pickLeadProfile, planOptionLabel, planPriceLabel, planSelectOptions } from '../lib/leads/profile.ts';
import { buildStatusComment } from '../lib/leads/status-comment.ts';
import { LEAD_HISTORY_FIELDS, describeLeadEvent, formatHistoryValue } from '../lib/leads/history.ts';
import { UNNAMED_CLIENT, clientNameOrDefault, isUnnamedClient } from '../lib/leads/client-name.ts';
import { readFileSync } from 'node:fs';

// Каждому статусу — свой счетчик
for (const s of LEAD_STATUSES) assert.ok(STATUS_COUNT_KEY[s], `нет счетчика для «${s}»`);

// Сутки по Бишкеку (UTC+6): 28.11.2026 03:00 по Бишкеку = 27.11 21:00 UTC
const now = new Date('2026-11-27T21:00:00Z');
const { start, end } = bishkekDayBounds(now);
assert.equal(new Date(start).toISOString(), '2026-11-27T18:00:00.000Z', 'начало 28.11 по Бишкеку');
assert.equal(new Date(end).toISOString(), '2026-11-28T18:00:00.000Z');

const rows = [
  { status: 'Открыт' },
  { status: 'Нет ответа' },
  { status: 'Встреча', meeting_at: '2026-11-28T10:00:00Z' }, // 16:00 по Бишкеку сегодня
  { status: 'Встреча', meeting_at: '2026-11-29T04:00:00Z' }, // завтра
  { status: 'Перезвонить', next_contact_at: '2026-11-26T05:00:00Z' }, // просрочено
  { status: 'Перезвонить', next_contact_at: '2026-11-28T12:00:00Z' }, // сегодня
  { status: 'Перезвонить', next_contact_at: '2026-11-30T04:00:00Z' }, // позже
  { status: 'Отмена', cancel_reason_code: 'too_expensive' },
  { status: 'Отмена', cancel_reason_code: 'too_expensive' },
  { status: 'Отмена', cancel_reason_code: null },
  { status: 'Подписан' },
];
const c = countLeadStatuses(rows, now);
assert.equal(c.total, 11);
assert.equal(c.open, 1);
assert.equal(c.noAnswer, 1);
assert.equal(c.meeting, 2);
assert.equal(c.callback, 3);
assert.equal(c.cancelled, 3);
assert.equal(c.signed, 1);
assert.equal(c.meetingsToday, 1);
assert.equal(c.callbackDue, 2, 'сегодня и просроченные');
assert.equal(isMeetingToday(rows[3], now), false);
assert.equal(isCallbackDue(rows[6], now), false);
assert.equal(rows.filter((r) => isLeadDueToday(r, now)).length, 3);
assert.deepEqual(countCancelReasons(rows), [
  { code: 'too_expensive', label: 'Дорого', count: 2 },
  { code: 'unknown', label: 'Не указана', count: 1 },
]);

// Ключ номера: один номер в разных форматах — один ключ
assert.equal(leadPhoneKey('700123456', '996'), '996700123456');
assert.equal(leadPhoneKey('0700123456', '996'), '996700123456');
assert.equal(leadPhoneKey('+996 700 123 456', null), '996700123456');
assert.equal(leadPhoneKey('', '996'), '');
const counts = countPhoneKeys([
  { phone: '700123456', country_code: '996' },
  { phone: '996700123456', country_code: '996' },
  { phone: '555000111', country_code: '996' },
]);
assert.equal(counts.get('996700123456'), 2);
assert.equal(counts.get('996555000111'), 1);

// Код выкачен раньше миграции: ошибки базы распознаются, пользователь видит понятное сообщение
const cacheErr = { code: 'PGRST204', message: "Could not find the 'next_contact_at' column of 'leads' in the schema cache" };
assert.equal(missingColumnName(cacheErr), 'next_contact_at');
assert.equal(missingColumnName({ code: '42703', message: 'column leads.meeting_at does not exist' }), 'meeting_at');
assert.equal(missingColumnName({ code: '23505', message: 'duplicate key value violates unique constraint' }), null);
assert.equal(missingEnumValue({ code: '22P02', message: 'invalid input value for enum lead_status: "Перезвонить"' }), 'Перезвонить');
assert.match(schemaMismatchMessage(cacheErr), /нет колонки «next_contact_at».*миграции/);
assert.equal(schemaMismatchMessage({ message: 'other' }), null);

// --- Сводка «сотрудник × статус» на главной (lib/leads/matrix.ts) -------------------------
{
  const employees = [
    { user_id: 'u1', full_name: 'Айбек', color: '#f00', is_active: true },
    { user_id: 'u2', full_name: 'Нурлан', is_active: true },
    { user_id: 'u3', full_name: 'Ушедший', is_active: false },
    { user_id: 'u4', full_name: 'Бакыт', is_active: true },
  ];
  const m = buildLeadStatusMatrix(
    [
      { assigned_to: 'u1', status: 'Открыт' },
      { assigned_to: 'u1', status: 'Встреча' },
      { assigned_to: 'u1', status: 'Подписан' },
      { assigned_to: 'u2', status: 'Отмена' },
      { assigned_to: 'u3', status: 'Перезвонить' },
      { assigned_to: 'gone', status: 'Открыт' },
      { assigned_to: null, status: 'Открыт' },
      { assigned_to: null, status: 'Нет ответа' },
    ],
    employees
  );
  assert.deepEqual(m.statuses, [...LEAD_STATUSES]);
  assert.equal(m.total, 8);
  assert.equal(m.in_work, 6, 'в работе — без «Подписан» и «Отмена»');
  assert.equal(m.totals['Открыт'], 3);
  const byName = Object.fromEntries(m.rows.map((r) => [r.full_name, r]));
  assert.equal(byName['Айбек'].total, 3);
  assert.equal(byName['Айбек'].in_work, 2);
  assert.equal(byName['Айбек'].counts['Встреча'], 1);
  assert.equal(byName['Нурлан'].in_work, 0);
  assert.ok(byName['Ушедший'], 'отключенный с лидами остается');
  assert.equal(byName['Ушедший'].is_active, false);
  assert.ok(byName[REMOVED_EMPLOYEE_LABEL], 'лиды удаленного сотрудника не теряются');
  assert.ok(byName['Бакыт'] && byName['Бакыт'].total === 0, 'действующий без лидов — строка с нулями');
  assert.equal(m.rows[0].full_name, 'Айбек', 'сначала — у кого больше лидов');
  assert.equal(m.rows.at(-1).full_name, UNASSIGNED_LABEL, '«Без ответственного» — последней');
  assert.equal(m.rows.at(-1).user_id, null);
  // Сумма по строкам совпадает с итогами
  for (const s of LEAD_STATUSES) assert.equal(m.rows.reduce((n, r) => n + r.counts[s], 0), m.totals[s], s);
  // Отключенный без лидов не показывается, «Без ответственного» без лидов — тоже
  const m2 = buildLeadStatusMatrix([{ assigned_to: 'u1', status: 'Открыт' }], employees);
  assert.ok(!m2.rows.some((r) => r.full_name === 'Ушедший' || r.user_id === null));
  assert.equal(leadMatrixHref('u1', 'Нет ответа'), '/leads?status=%D0%9D%D0%B5%D1%82+%D0%BE%D1%82%D0%B2%D0%B5%D1%82%D0%B0&assigned=u1');
  assert.equal(leadMatrixHref(null), '/leads?assigned=unassigned');
}

// --- Анкета лида: точка, владелец, адрес, желаемый тариф (lib/leads/profile.ts, 052) -------
{
  assert.deepEqual([...LEAD_PROFILE_FIELDS], ['point_name', 'owner_name', 'address', 'preferred_plan_id']);
  assert.equal(isLeadProfileColumn('preferred_plan_id'), true);
  assert.equal(isLeadProfileColumn('meeting_at'), false);
  assert.equal(isLeadProfileColumn(null), false);
  assert.equal(planPriceLabel({ price: 1499, billing_period: 'Месяц' }), '1 499 сом в месяц');
  assert.equal(planPriceLabel({ price: '4999.00', billing_period: 'Год' }), '4 999 сом в год');
  const plans = [
    { plan_id: 'PLN-BIZ', plan_name: 'Бизнес', price: 4999, billing_period: 'Месяц', is_active: true },
    { plan_id: 'PLN-OLD', plan_name: 'Старый', price: 999, billing_period: 'Месяц', is_active: false },
    { plan_id: 'PLN-BASE', plan_name: 'Базовый', price: 1499, billing_period: 'Месяц', is_active: true },
  ];
  assert.deepEqual(planSelectOptions(plans).map((p) => p.plan_id), ['PLN-BASE', 'PLN-BIZ'], 'действующие по цене');
  assert.deepEqual(planSelectOptions(plans, 'PLN-OLD').map((p) => p.plan_id), ['PLN-OLD', 'PLN-BASE', 'PLN-BIZ']);
  assert.equal(planOptionLabel(plans[1]), 'Старый — 999 сом в месяц (не действует)');
  // Миграция 052: колонки, ссылка на справочник тарифов и сброс кэша схемы
  const migration = readFileSync(new URL('../supabase/migrations/052_lead_point_owner_address_plan.sql', import.meta.url), 'utf8');
  for (const f of LEAD_PROFILE_FIELDS) assert.match(migration, new RegExp(`ADD COLUMN IF NOT EXISTS ${f} `));
  assert.match(migration, /REFERENCES public\.plans\(plan_id\)/);
  assert.match(migration, /NOTIFY pgrst, 'reload schema'/);
  // Список лидов до миграции 052 повторяет запрос без анкеты
  const listRoute = readFileSync(new URL('../app/api/v1/leads/route.ts', import.meta.url), 'utf8');
  // Список читает представление реестра (069, lib/services/leads-registry.ts): анкета лида — в колонках строки
  const registryService = readFileSync(new URL('../lib/services/leads-registry.ts', import.meta.url), 'utf8');
  assert.match(listRoute, /listLeadsRegistryPage\(/);
  assert.match(registryService, /LEADS_REGISTRY_VIEW/);
  assert.match(registryService, /\.\.\.LEAD_PROFILE_FIELDS/);
  assert.match(registryService, /trial_schema_ready/);
  assert.match(registryService, /profile_schema_ready/);
}

// --- Уточнение анкеты клиента при встрече или звонке -----------------------------------------
{
  const before = { point_name: 'Береке', owner_name: null, address: '  ', preferred_plan_id: 'PLN-BASE', client_name: 'Айбек' };
  assert.deepEqual(pickLeadProfile(before), { client_name: 'Айбек', point_name: 'Береке', owner_name: null, address: null, preferred_plan_id: 'PLN-BASE' });
  assert.deepEqual(pickLeadProfile(null), { client_name: null, point_name: null, owner_name: null, address: null, preferred_plan_id: null });
  // Только изменившиеся и присланные поля; пробелы и пустое — без изменений
  assert.deepEqual(diffLeadProfile(before, { point_name: ' Береке ', address: '' }), {}, 'без изменений');
  assert.deepEqual(diffLeadProfile(before, { address: 'Ленина 5', preferred_plan_id: 'PLN-PREM' }), { address: 'Ленина 5', preferred_plan_id: 'PLN-PREM' });
  assert.deepEqual(diffLeadProfile(before, { point_name: '' }), { point_name: null }, 'очистка поля');
  assert.deepEqual(diffLeadProfile(before, { owner_name: undefined }), {}, 'undefined — поле не прислано');
  assert.deepEqual(diffLeadProfile(before, { client_name: ' Айбек Асанов ' }), { client_name: 'Айбек Асанов' }, 'имя клиента уточняется');
  assert.deepEqual(diffLeadProfile(before, { client_name: '' }), {}, 'имя не очищается');
  assert.ok(!('phone' in diffLeadProfile(before, { phone: '700123456' })), 'номер через уточнение не меняется');
  // Запись истории
  assert.equal(
    describeProfileChanges({ point_name: 'Береке', address: 'Ленина 5', preferred_plan_id: 'PLN-PREM' }, (id) => (id === 'PLN-PREM' ? 'Премиум' : null)),
    'Уточнено: точка «Береке», адрес «Ленина 5», тариф «Премиум»'
  );
  assert.equal(describeProfileChanges({ owner_name: null }), 'Уточнено: владелец: —');
  assert.equal(describeProfileChanges({ preferred_plan_id: 'PLN-X' }), 'Уточнено: тариф «PLN-X»', 'без названия — код');
  assert.equal(describeProfileChanges({}), null);
  // В истории — вместе с комментарием или без него
  const note = 'Уточнено: адрес «Ленина 5»';
  assert.equal(
    buildStatusComment({ status: 'Встреча', comment: 'Договорились.', date: '2026-11-30T06:00:00Z', profileNote: note }),
    'Статус «Встреча» (30.11.2026 - 12:00): Договорились. Уточнено: адрес «Ленина 5»'
  );
  assert.equal(
    buildStatusComment({ status: 'Перезвонить', date: '2026-11-30T06:00:00Z', profileNote: note }),
    'Статус «Перезвонить» (30.11.2026 - 12:00). Уточнено: адрес «Ленина 5»',
    'уточнение без комментария тоже попадает в историю'
  );
  assert.equal(
    buildStatusComment({ status: 'Встреча', date: '2026-12-01T09:00:00Z', reschedule: true, profileNote: note }),
    'Встреча перенесена на 01.12.2026 - 15:00. Уточнено: адрес «Ленина 5»'
  );
  // Маршрут /status: уточнение — только для встречи и звонка, без имени клиента
  const statusRoute = readFileSync(new URL('../app/api/v1/leads/[id]/status/route.ts', import.meta.url), 'utf8');
  assert.match(statusRoute, /PROFILE_NOT_ALLOWED/);
  assert.match(statusRoute, /LeadProfileUpdateSchema\.safeParse/);
  assert.match(statusRoute, /profileNote/);
  assert.match(statusRoute, /select\('client_name, point_name, owner_name, address, preferred_plan_id'\)/);
  assert.ok(!/['"]phone['"]/.test(statusRoute), 'номер телефона через /status не меняется');
  assert.equal(describeProfileChanges({ client_name: 'Айбек Асанов', address: 'Ленина 5' }), 'Уточнено: имя «Айбек Асанов», адрес «Ленина 5»');
}

// --- Журнал изменений лида (lib/leads/history.ts, миграция 057) -------------------------------
{
  const lookups = { userName: (id) => ({ u1: 'Айбек', u2: 'Нурлан' })[id], planName: (id) => ({ 'PLN-PREM': 'Премиум' })[id] };
  const status = describeLeadEvent({ event_type: 'updated', changes: { status: ['Назначен', 'Встреча'], meeting_at: [null, '2026-12-01T06:00:00+00:00'] } }, lookups);
  assert.equal(status.title, 'Смена статуса');
  assert.deepEqual(status.lines.map((l) => [l.label, l.from, l.to]), [
    ['Статус', 'Назначен', 'Встреча'],
    ['Встреча', '—', '01.12.2026 - 12:00'],
  ], 'порядок полей, дата по Бишкеку без секунд');
  const assign = describeLeadEvent({ event_type: 'updated', changes: { assigned_to: ['u1', 'u2'] } }, lookups);
  assert.equal(assign.title, 'Смена ответственного');
  assert.deepEqual([assign.lines[0].from, assign.lines[0].to], ['Айбек', 'Нурлан']);
  assert.equal(describeLeadEvent({ event_type: 'updated', changes: { seller_phone: [null, '+996555123456'] } }).title, 'Привязан к продавцу');
  assert.equal(describeLeadEvent({ event_type: 'updated', changes: { seller_phone: ['+996555123456', null] } }).title, 'Отвязан от продавца');
  assert.equal(describeLeadEvent({ event_type: 'updated', changes: { next_contact_at: ['2026-12-01T06:00:00Z', '2026-12-02T06:00:00Z'] } }).title, 'Перенос даты');
  assert.equal(describeLeadEvent({ event_type: 'created', changes: { status: [null, 'Открыт'] } }).title, 'Лид создан');
  assert.equal(describeLeadEvent({ event_type: 'updated', changes: { address: [null, 'Ленина 5'], client_name: ['Айбек', 'Айбек Асанов'] } }).title, 'Изменение данных');
  assert.equal(formatHistoryValue('phone', '700123456'), '+996 700 123 456');
  assert.equal(formatHistoryValue('preferred_plan_id', 'PLN-PREM', lookups), 'Премиум');
  assert.equal(formatHistoryValue('assigned_to', 'unknown', lookups), 'Сотрудник');
  assert.equal(formatHistoryValue('point_name', null), '—');
  // Триггер пишет те же поля, что умеет показать окно
  const m057 = readFileSync(new URL('../supabase/migrations/057_lead_events_and_short_name.sql', import.meta.url), 'utf8');
  // Список полей триггера — последняя версия leads_log_event (059 добавила postponed_until)
  const m059 = readFileSync(new URL('../supabase/migrations/059_lead_postponed_until.sql', import.meta.url), 'utf8');
  const logFields = m059.slice(m059.indexOf('leads_log_event'));
  for (const f of Object.keys(LEAD_HISTORY_FIELDS)) assert.ok(logFields.includes(`'${f}'`), `059: поле ${f} не пишется в журнал`);
  for (const t of ['CREATE TABLE IF NOT EXISTS public.lead_events', 'trg_leads_log_event', "'x-crm-actor'", "'service_role'", 'short_name VARCHAR(40)', "NOTIFY pgrst, 'reload schema'"]) {
    assert.ok(m057.includes(t), `057: нет ${t}`);
  }
  // Автор изменения: requireAuth заводит держатель до первого await, сервисный клиент шлет заголовок
  const checkRole = readFileSync(new URL('../lib/auth/check-role.ts', import.meta.url), 'utf8');
  const authBody = checkRole.slice(checkRole.indexOf('export const requireAuth'));
  assert.ok(authBody.indexOf('beginActorScope()') < authBody.indexOf('await '), 'держатель автора — до первого await');
  assert.match(authBody, /actor\.userId = profile\.user_id/);
  const adminClient = readFileSync(new URL('../lib/supabase/admin.ts', import.meta.url), 'utf8');
  assert.match(adminClient, /'x-crm-actor': actorId/);
}

// --- Быстрые даты встречи и звонка: завтра 12:00 (по умолчанию), 15:00, 16:00, 18:00 --------
{
  const dialog = readFileSync(new URL('../components/leads/LeadStatusDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /LEAD_DATE_PRESET_HOURS = \[12, 15, 16, 18\]/);
  assert.match(dialog, /at\(1, LEAD_DATE_PRESET_HOURS\[0\]\)/, 'по умолчанию — завтра в 12:00');
}

// --- Имя клиента по умолчанию и порядок полей карточки лида -------------------------------------
assert.equal(UNNAMED_CLIENT, 'Без имени');
assert.equal(clientNameOrDefault(''), 'Без имени');
assert.equal(clientNameOrDefault('   '), 'Без имени');
assert.equal(clientNameOrDefault(null), 'Без имени');
assert.equal(clientNameOrDefault(undefined), 'Без имени');
assert.equal(clientNameOrDefault('  Айбек '), 'Айбек');
assert.equal(isUnnamedClient('без имени'), true, 'регистр не важен');
assert.equal(isUnnamedClient(' Без имени '), true);
assert.equal(isUnnamedClient(''), true);
assert.equal(isUnnamedClient('Айбек'), false);
{
  const validations = readFileSync(new URL('../lib/validations/index.ts', import.meta.url), 'utf8');
  assert.match(validations, /client_name: leadClientNameSchema,/, 'создание: пустое имя — «Без имени»');
  assert.match(validations, /client_name: leadClientNameSchema\.optional\(\),/, 'правка: очищенное имя — «Без имени»');
  const patchRoute = readFileSync(new URL('../app/api/v1/leads/[id]/route.ts', import.meta.url), 'utf8');
  assert.match(patchRoute, /LeadUpdateSchema\.safeParse\(/, 'правка: имя проходит схему с «Без имени»');
  // Карточка лида: номер, имя и ответственный — первыми (в форме и в просмотре)
  const page = readFileSync(new URL('../app/leads/page.tsx', import.meta.url), 'utf8');
  const fieldsBlock = page.slice(page.indexOf('const entityFields: EntityFieldConfig<LeadItem>[]'));
  const fieldOrder = [...fieldsBlock.slice(0, fieldsBlock.indexOf('    ],\n')).matchAll(/^ {8}name: '([a-z_]+)'/gm)].map((m) => m[1]);
  assert.deepEqual(fieldOrder.slice(0, 3), ['phone', 'client_name', 'assigned_to'], `порядок полей: ${fieldOrder.join(', ')}`);
  const nameField = fieldsBlock.slice(fieldsBlock.indexOf("name: 'client_name'"), fieldsBlock.indexOf("name: 'assigned_to'"));
  assert.ok(!/required: true/.test(nameField), 'имя клиента необязательно');
}

console.log('verify-lead-funnel: OK');
