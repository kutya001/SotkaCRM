// Проверка правил статусов лидов по правам роли (lib/leads/status-rules.ts) и каталога прав.
// Запуск: node --experimental-strip-types scripts/verify-lead-status-rules.mjs
import assert from 'node:assert/strict';
import {
  LEAD_STATUSES,
  ACTIVE_LEAD_STATUSES,
  allowedLeadTransitions,
  buildStatusChange,
  canChangeLeadStatus,
  canRescheduleLead,
  isStatusDateDbError,
  parseScheduleDate,
  statusDateField,
  canEditLeadFields,
  canEditLeadComment,
  canEditLeadDetails,
  canEditLeadPhone,
  canLinkLeadToSeller,
  isCancelReasonCodeCheckError,
  TRIAL_DAYS,
  implicitStatusForAssignment,
  isCancelStatus,
  isCancelReasonDbError,
  reassignBlockReason,
  worksOwnLeads,
} from '../lib/leads/status-rules.ts';
import {
  ALL_PERMISSION_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_MODULES,
  isLeadStatusRollback,
} from '../lib/auth/permissions-catalog.ts';
import { hasPermission, legacyPermissionsForRole } from '../lib/auth/permissions.ts';
import { CANCEL_REASONS, buildCancelReason, cancelReasonLabel } from '../lib/leads/cancel-reasons.ts';
import { allowedTaskTransitions, canAssignTask, canDeleteTask, canEditTaskFields, canManageTasks } from '../lib/tasks/rules.ts';
import { STATUS_NOTE_MAX_LENGTH, STATUS_QUICK_NOTES, appendQuickNote, buildStatusComment } from '../lib/leads/status-comment.ts';
import { readFileSync } from 'node:fs';
import { countLeadStatuses, isLeadDueToday, isPostponedDue, isTrialDue, STATUS_COUNT_KEY } from '../lib/leads/stats.ts';

const ME = 'user-me';
const OTHER = 'user-other';
const lead = (status, extra = {}) => ({ status, created_by: ME, assigned_to: ME, ...extra });
const actor = (code) => ({ userId: ME, permissions: code === 'admin' ? ['*'] : DEFAULT_ROLE_PERMISSIONS[code] });

// --- Каталог прав ----------------------------------------------------------------------
assert.equal(new Set(ALL_PERMISSION_KEYS).size, ALL_PERMISSION_KEYS.length, 'ключи прав уникальны');
for (const m of PERMISSION_MODULES) {
  assert.ok(m.permissions.length > 0, `модуль ${m.id} без прав`);
  for (const p of m.permissions) assert.ok(p.key.startsWith(`${m.id}.`) || m.id === 'system' || m.id === 'plans', `ключ ${p.key} вне модуля ${m.id}`);
}
for (const [code, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
  for (const k of perms) assert.ok(ALL_PERMISSION_KEYS.includes(k), `${code}: неизвестное право ${k}`);
}
assert.equal(hasPermission(['*'], 'anything.new'), true, 'полный доступ покрывает новые ключи');
assert.equal(hasPermission(['leads.menu'], 'leads.delete'), false);
assert.deepEqual(legacyPermissionsForRole('admin'), ['*']);
assert.deepEqual(legacyPermissionsForRole('supervisor'), DEFAULT_ROLE_PERMISSIONS.founder);

// --- Откат статуса ----------------------------------------------------------------------
assert.equal(isLeadStatusRollback('Открыт', 'Обработан'), false);
assert.equal(isLeadStatusRollback('Обработан', 'Открыт'), true);
assert.equal(isLeadStatusRollback('Подписан', 'Назначен'), true);
assert.equal(isLeadStatusRollback('Отмена', 'Открыт'), true);
assert.equal(isLeadStatusRollback('Назначен', 'Отмена'), false);
// Новые статусы (050/051): «Встреча» — тот же этап, что «Назначен»; ожидание — боковые статусы
assert.equal(isLeadStatusRollback('Назначен', 'Встреча'), false);
assert.equal(isLeadStatusRollback('Встреча', 'Назначен'), false, 'встреча сорвалась — без отката');
assert.equal(isLeadStatusRollback('Встреча', 'Обработан'), true);
assert.equal(isLeadStatusRollback('Обработан', 'Нет ответа'), false);
assert.equal(isLeadStatusRollback('Назначен', 'Перезвонить'), false);
assert.equal(isLeadStatusRollback('Перезвонить', 'Назначен'), false);
assert.equal(isLeadStatusRollback('Нет ответа', 'Открыт'), false);
assert.equal(isLeadStatusRollback('Подписан', 'Перезвонить'), true, 'из «Подписан» в ожидание — откат');
assert.equal(isLeadStatusRollback('Отмена', 'Перезвонить'), true);
assert.deepEqual(LEAD_STATUSES, ['Открыт', 'Нет ответа', 'Обработан', 'Назначен', 'Встреча', 'Перезвонить', 'Отложен', 'Пробный период', 'Подписан', 'Отмена']);
assert.deepEqual(ACTIVE_LEAD_STATUSES, ['Открыт', 'Нет ответа', 'Обработан', 'Назначен', 'Встреча', 'Перезвонить', 'Отложен', 'Пробный период']);
// «Пробный период» (054/055) — между встречей и подписанием
assert.equal(isLeadStatusRollback('Встреча', 'Пробный период'), false);
assert.equal(isLeadStatusRollback('Назначен', 'Пробный период'), false);
assert.equal(isLeadStatusRollback('Пробный период', 'Встреча'), true, 'из пробного обратно на встречу — откат');
assert.equal(isLeadStatusRollback('Пробный период', 'Перезвонить'), false, 'думает после пробного — без отката');
assert.equal(isLeadStatusRollback('Подписан', 'Пробный период'), true);

// --- Администратор: любой переход, кроме текущего статуса и «Подписан» (только привязкой, 046) ---
for (const status of LEAD_STATUSES) {
  const targets = allowedLeadTransitions(actor('admin'), lead(status, { created_by: OTHER, assigned_to: OTHER }));
  assert.deepEqual(targets, LEAD_STATUSES.filter((s) => s !== status && s !== 'Подписан'), `admin из ${status}`);
  for (const t of targets) assert.equal(canChangeLeadStatus(actor('admin'), lead(status), t).ok, true);
}
assert.equal(canChangeLeadStatus(actor('admin'), lead('Отмена'), 'Открыт').ok, true, 'откат из Отмены — админ');
assert.equal(canChangeLeadStatus(actor('admin'), lead('Открыт'), 'Открыт').ok, false, 'тот же статус');
assert.equal(canChangeLeadStatus(actor('admin'), lead('Открыт'), 'Чужой').ok, false, 'неизвестный статус');

// --- «Подписан» только привязкой; привязанный лид меняет статус только отвязкой (046) -------
assert.ok(!ALL_PERMISSION_KEYS.includes('leads.status.Подписан'), 'права на ручной «Подписан» нет в каталоге');
assert.match(canChangeLeadStatus(actor('admin'), lead('Назначен'), 'Подписан').reason, /привязк/);
const linked = lead('Подписан', { seller_phone: '996700000001' });
assert.deepEqual(allowedLeadTransitions(actor('admin'), linked), [], 'привязанный лид');
assert.match(canChangeLeadStatus(actor('admin'), linked, 'Отмена').reason, /отвяжите/);
// Ответственный привязанного лида — консультант подключения: сменить нельзя (канбан, таблица, API)
assert.match(reassignBlockReason(linked), /консультант подключения/);
assert.equal(reassignBlockReason(lead('Назначен')), null);

// --- Учредитель: видит всё, статусы не меняет --------------------------------------------
for (const status of LEAD_STATUSES) {
  assert.deepEqual(allowedLeadTransitions(actor('founder'), lead(status, { created_by: OTHER, assigned_to: OTHER })), []);
}
assert.equal(canEditLeadFields(actor('founder'), lead('Открыт', { created_by: OTHER, assigned_to: OTHER })), false);
assert.match(canChangeLeadStatus(actor('founder'), lead('Открыт'), 'Обработан').reason, /прав/);

// --- СММ: свои лиды, Открыт ↔ Нет ответа ↔ Обработан, в Отмену; откат разрешен ------------
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Открыт')), ['Нет ответа', 'Обработан', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Нет ответа')), ['Открыт', 'Обработан', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Обработан')), ['Открыт', 'Нет ответа', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Назначен')), ['Открыт', 'Нет ответа', 'Обработан', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Отмена')), ['Открыт', 'Нет ответа', 'Обработан']);
assert.equal(canChangeLeadStatus(actor('smm'), lead('Обработан'), 'Встреча').ok, false, 'smm → Встреча');
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Открыт', { created_by: OTHER, assigned_to: OTHER })), [], 'чужой лид');
assert.equal(canChangeLeadStatus(actor('smm'), lead('Открыт'), 'Назначен').ok, false, 'smm → Назначен');
assert.equal(canChangeLeadStatus(actor('smm'), lead('Открыт'), 'Подписан').ok, false, 'smm → Подписан');
assert.match(canChangeLeadStatus(actor('smm'), lead('Открыт', { created_by: OTHER, assigned_to: OTHER }), 'Обработан').reason, /своих/);
assert.equal(canEditLeadFields(actor('smm'), lead('Открыт')), true);
assert.equal(canEditLeadFields(actor('smm'), lead('Открыт', { created_by: OTHER, assigned_to: OTHER })), false);
// 5А: свой лид SMM без ответственного — можно отменить; взятый в работу консультантом — нет
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Открыт', { assigned_to: null })), ['Нет ответа', 'Обработан', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('smm'), lead('Назначен', { assigned_to: OTHER })), [], 'лид у консультанта');
assert.match(canChangeLeadStatus(actor('smm'), lead('Назначен', { assigned_to: OTHER }), 'Отмена').reason, /другого сотрудника/);
assert.equal(canRescheduleLead(actor('consultant'), lead('Встреча', { assigned_to: OTHER })).ok, false, 'автор не переносит чужую встречу');
assert.deepEqual(
  allowedLeadTransitions(actor('admin'), lead('Назначен', { assigned_to: OTHER })).includes('Отмена'),
  true,
  'администратор меняет статус любого лида'
);

// --- Консультант: свои лиды, Назначен ↔ Встреча / Перезвонить / Нет ответа, в Отмену, без отката ---
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Назначен')), ['Нет ответа', 'Встреча', 'Перезвонить', 'Отложен', 'Пробный период', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Встреча')), ['Нет ответа', 'Назначен', 'Перезвонить', 'Отложен', 'Пробный период', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Перезвонить')), ['Нет ответа', 'Назначен', 'Встреча', 'Отложен', 'Пробный период', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Нет ответа')), ['Назначен', 'Встреча', 'Перезвонить', 'Отложен', 'Пробный период', 'Отмена']);
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Пробный период')), ['Нет ответа', 'Перезвонить', 'Отложен', 'Отмена'], 'из пробного: думает, отложить, нет ответа, отмена');
assert.equal(canChangeLeadStatus(actor('smm'), lead('Обработан'), 'Пробный период').ok, false, 'СММ не ставит пробный период');
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Подписан')), ['Отмена']);
assert.match(canChangeLeadStatus(actor('consultant'), lead('Встреча'), 'Обработан').reason, /прав/);
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Отмена')), [], 'возврат из Отмены без права отката');
assert.deepEqual(allowedLeadTransitions(actor('consultant'), lead('Назначен', { assigned_to: OTHER, created_by: OTHER })), [], 'чужой лид');
const consultantWithAssign = { userId: ME, permissions: [...DEFAULT_ROLE_PERMISSIONS.consultant, 'leads.status.Назначен'] };
assert.match(canChangeLeadStatus(consultantWithAssign, lead('Отмена'), 'Назначен').reason, /Отмена/, 'без права отката');
assert.equal(canEditLeadFields(actor('consultant'), lead('Назначен')), false, 'без полного редактирования');
assert.equal(canEditLeadComment(actor('consultant'), lead('Назначен')), true, 'комментарий разрешен');
assert.equal(canEditLeadComment(actor('consultant'), lead('Назначен', { assigned_to: OTHER, created_by: OTHER })), false);

// --- Пользовательская роль: «старший консультант» с правом отката -----------------------
const senior = { userId: ME, permissions: [...DEFAULT_ROLE_PERMISSIONS.consultant, 'leads.rollback', 'leads.status.Назначен', 'leads.view_all'] };
assert.deepEqual(allowedLeadTransitions(senior, lead('Подписан', { assigned_to: OTHER, created_by: OTHER })), [
  'Нет ответа',
  'Назначен',
  'Встреча',
  'Перезвонить',
  'Отложен',
  'Пробный период',
  'Отмена',
]);
assert.equal(canChangeLeadStatus(senior, lead('Отмена'), 'Назначен').ok, true, 'возврат из Отмены с правом отката');

// --- Косвенный статус при назначении -----------------------------------------------------
assert.equal(implicitStatusForAssignment('Открыт', OTHER), 'Назначен');
assert.equal(implicitStatusForAssignment('Обработан', OTHER), 'Назначен');
assert.equal(implicitStatusForAssignment('Назначен', null), 'Обработан');
assert.equal(implicitStatusForAssignment('Подписан', null), undefined);
assert.equal(implicitStatusForAssignment('Нет ответа', OTHER), 'Назначен', 'назначение из «Нет ответа»');
assert.equal(implicitStatusForAssignment('Встреча', null), undefined, 'снятие ответственного не сбрасывает встречу');
assert.equal(implicitStatusForAssignment('Перезвонить', OTHER), undefined);

// --- Даты статусов (051) -----------------------------------------------------------------
assert.equal(statusDateField('Встреча'), 'meeting_at');
assert.equal(statusDateField('Перезвонить'), 'next_contact_at');
assert.equal(statusDateField('Назначен'), null);
assert.equal(parseScheduleDate('2026-11-29T10:00:00.000Z'), '2026-11-29T10:00:00.000Z');
assert.equal(parseScheduleDate('2026-11-29T16:00'), new Date('2026-11-29T16:00').toISOString());
assert.equal(parseScheduleDate('мусор'), null);
assert.equal(parseScheduleDate('1999-01-01T00:00:00Z'), null);
assert.equal(parseScheduleDate(null), null);
assert.deepEqual(buildStatusChange('Встреча', { meeting_at: '2026-11-29T10:00:00Z' }), {
  ok: true,
  updates: { status: 'Встреча', meeting_at: '2026-11-29T10:00:00.000Z' },
});
assert.equal(buildStatusChange('Встреча', {}).code, 'MEETING_AT_REQUIRED');
assert.equal(buildStatusChange('Перезвонить', { next_contact_at: '' }).code, 'NEXT_CONTACT_AT_REQUIRED');
assert.deepEqual(buildStatusChange('Обработан', {}), { ok: true, updates: { status: 'Обработан' } });
assert.equal(isStatusDateDbError({ hint: 'meeting_at_required' }), true);
assert.equal(isStatusDateDbError({ message: 'other' }), false);

// --- Причины отмены списком (051) ---------------------------------------------------------
assert.equal(new Set(CANCEL_REASONS.map((r) => r.code)).size, CANCEL_REASONS.length);
assert.deepEqual(buildCancelReason('too_expensive', ''), { ok: true, code: 'too_expensive', text: 'Дорого' });
assert.deepEqual(buildCancelReason('too_expensive', '  подумает  до весны '), { ok: true, code: 'too_expensive', text: 'Дорого: подумает до весны' });
assert.equal(buildCancelReason('other', 'ок').ok, false, '«Другое» без описания');
assert.deepEqual(buildCancelReason('other', 'Закрыл магазин'), { ok: true, code: 'other', text: 'Другое: Закрыл магазин' });
assert.deepEqual(buildCancelReason(null, 'Старый формат причины'), { ok: true, code: 'other', text: 'Старый формат причины' });
assert.equal(buildCancelReason(null, '').ok, false);
assert.equal(buildCancelReason('bogus', 'текст').ok, false);
assert.equal(cancelReasonLabel(null), 'Не указана');
assert.deepEqual(buildStatusChange('Отмена', { cancel_reason_code: 'not_target' }), {
  ok: true,
  updates: { status: 'Отмена', cancel_reason: 'Не целевой', cancel_reason_code: 'not_target' },
});
assert.equal(buildStatusChange('Отмена', {}).code, 'CANCEL_REASON_REQUIRED');

// --- Перенос даты без смены статуса -----------------------------------------------------
assert.equal(canRescheduleLead(actor('consultant'), lead('Встреча')).ok, true);
assert.equal(canRescheduleLead(actor('consultant'), lead('Назначен')).ok, false);
assert.equal(canRescheduleLead(actor('consultant'), lead('Встреча', { assigned_to: OTHER, created_by: OTHER })).ok, false);
assert.equal(canRescheduleLead(actor('smm'), lead('Перезвонить')).ok, false, 'без права на статус');
assert.equal(isCancelStatus('Отмена'), true);
assert.equal(isCancelReasonDbError({ hint: 'cancel_reason_required' }), true);

// --- Задачи -------------------------------------------------------------------------------
const task = (status, extra = {}) => ({ status, assigned_to: ME, created_by: OTHER, ...extra });
assert.equal(canManageTasks(actor('admin')), true);
assert.equal(canManageTasks(actor('founder')), true);
assert.equal(canManageTasks(actor('consultant')), false);
assert.equal(canAssignTask(actor('consultant')), false);
assert.deepEqual(allowedTaskTransitions(actor('consultant'), task('Назначен')), ['Выполнен', 'Отложен', 'Отмена']);
assert.deepEqual(allowedTaskTransitions(actor('consultant'), task('Выполнен')), [], 'закрытую не возвращает');
assert.deepEqual(allowedTaskTransitions(actor('consultant'), task('Назначен', { assigned_to: OTHER })), [], 'чужая задача');
assert.ok(allowedTaskTransitions(actor('founder'), task('Выполнен', { assigned_to: OTHER })).includes('Открыт'));
assert.equal(canEditTaskFields(actor('consultant'), task('Открыт')), false, 'не автор');
assert.equal(canEditTaskFields(actor('consultant'), task('Открыт', { created_by: ME })), true, 'автор');
assert.equal(canDeleteTask(actor('consultant'), task('Открыт', { created_by: ME })), true);
assert.equal(canDeleteTask(actor('consultant'), task('Открыт')), false);
assert.equal(canDeleteTask(actor('admin'), task('Открыт')), true);

// --- Комментарий при смене статуса: запись в историю комментариев лида (lib/leads/status-comment.ts) ---
assert.equal(buildStatusComment({ status: 'Нет ответа', comment: '  Не берет трубку ' }), 'Статус «Нет ответа»: Не берет трубку');
assert.equal(buildStatusComment({ status: 'Обработан', comment: '' }), null, 'без комментария истории нет');
assert.equal(buildStatusComment({ status: 'Встреча', comment: '   ', date: '2026-11-30T10:00:00Z' }), null);
// Дата — по Бишкеку (UTC+6), без секунд
assert.equal(
  buildStatusComment({ status: 'Встреча', comment: 'Адрес: Ала-Арча, 5 этаж', date: '2026-11-30T10:00:00Z' }),
  'Статус «Встреча» (30.11.2026 - 16:00): Адрес: Ала-Арча, 5 этаж'
);
assert.equal(
  buildStatusComment({ status: 'Перезвонить', comment: 'Думает', date: '2026-12-02T04:00:00.000Z' }),
  'Статус «Перезвонить» (02.12.2026 - 10:00): Думает'
);
assert.equal(
  buildStatusComment({ status: 'Встреча', comment: 'Клиент попросил', date: '2026-12-01T04:00:00Z', reschedule: true }),
  'Встреча перенесена на 01.12.2026 - 10:00: Клиент попросил'
);
assert.equal(
  buildStatusComment({ status: 'Перезвонить', comment: 'Занят', date: '2026-12-01T04:00:00Z', reschedule: true }),
  'Звонок перенесен на 01.12.2026 - 10:00: Занят'
);
assert.equal(buildStatusComment({ status: 'Перезвонить', date: '2026-12-01T04:00:00Z', reschedule: true }), null);
assert.equal(buildStatusComment({ status: 'Встреча', comment: 'x', date: 'мусор' }), 'Статус «Встреча»: x', 'кривая дата не выводится');
// Отмена записывается всегда — причина из окна отмены
const expensive = buildCancelReason('too_expensive', 'сравнивает с 1С');
assert.ok(expensive.ok);
assert.equal(
  buildStatusComment({ status: 'Отмена', cancelReason: expensive.text }),
  `Статус «Отмена». Причина — ${expensive.text}`
);
assert.equal(buildStatusComment({ status: 'Отмена' }), 'Статус «Отмена»');
assert.equal(buildStatusComment({ status: 'Отмена', cancelReason: 'Дорого', comment: 'Дорого' }), 'Статус «Отмена». Причина — Дорого');
assert.equal(
  buildStatusComment({ status: 'Отмена', cancelReason: 'Дорого', comment: 'Вернуться весной' }),
  'Статус «Отмена». Причина — Дорого. Вернуться весной'
);
// Вся запись помещается в лимит истории (4000)
const longNote = 'а'.repeat(STATUS_NOTE_MAX_LENGTH);
assert.ok(buildStatusComment({ status: 'Перезвонить', comment: longNote, date: '2026-12-01T04:00:00Z' }).length <= 4000);
// Быстрые фразы добавляются через точку и не повторяются
assert.equal(appendQuickNote('', 'Думает'), 'Думает');
assert.equal(appendQuickNote('Думает', 'Обсудит с партнером'), 'Думает. Обсудит с партнером');
assert.equal(appendQuickNote('Звонил дважды. ', 'Написал в WhatsApp'), 'Звонил дважды. Написал в WhatsApp');
assert.equal(appendQuickNote('Думает.', 'Думает'), 'Думает.', 'повтор не добавляется');
for (const [status, notes] of Object.entries(STATUS_QUICK_NOTES)) {
  assert.ok(LEAD_STATUSES.includes(status), `фразы для неизвестного статуса «${status}»`);
  assert.ok(status !== 'Отмена' && status !== 'Подписан', `у «${status}» свое окно`);
  assert.ok(notes.length > 0);
}
// Маршруты сохраняют комментарий, страница лидов открывает окно смены статуса
const statusRoute = readFileSync(new URL('../app/api/v1/leads/[id]/status/route.ts', import.meta.url), 'utf8');
assert.match(statusRoute, /buildStatusComment\(/);
assert.match(statusRoute, /addLeadComment\(/);
const batchRoute = readFileSync(new URL('../app/api/v1/leads/batch/route.ts', import.meta.url), 'utf8');
assert.match(batchRoute, /buildStatusComment\(/);
assert.match(batchRoute, /addLeadCommentToMany\(/);
const leadsPage = readFileSync(new URL('../app/leads/page.tsx', import.meta.url), 'utf8');
assert.match(leadsPage, /<LeadStatusDialog\s/);
assert.ok(!/api\.leads\.updateStatus\(lead\.lead_id, newStatus\)/.test(leadsPage), 'смена статуса без окна комментария');

// --- «Пробный период»: дата окончания, «На сегодня», история, причина отмены (054–056) ---------
assert.equal(statusDateField('Пробный период'), 'trial_until');
assert.equal(TRIAL_DAYS, 7);
assert.equal(buildStatusChange('Пробный период', {}).code, 'TRIAL_UNTIL_REQUIRED');
assert.deepEqual(buildStatusChange('Пробный период', { trial_until: '2026-12-07T06:00:00Z' }), {
  ok: true,
  updates: { status: 'Пробный период', trial_until: '2026-12-07T06:00:00.000Z' },
});
assert.equal(isStatusDateDbError({ hint: 'trial_until_required' }), true);
assert.equal(STATUS_COUNT_KEY['Пробный период'], 'trial');
{
  const now = new Date('2026-11-30T06:00:00Z'); // 12:00 по Бишкеку
  const rows = [
    { status: 'Пробный период', trial_until: '2026-11-30T12:00:00Z' }, // сегодня
    { status: 'Пробный период', trial_until: '2026-11-28T06:00:00Z' }, // просрочен
    { status: 'Пробный период', trial_until: '2026-12-05T06:00:00Z' }, // позже
  ];
  assert.equal(isTrialDue(rows[0], now), true);
  assert.equal(isTrialDue(rows[1], now), true);
  assert.equal(isTrialDue(rows[2], now), false);
  assert.equal(isLeadDueToday(rows[0], now), true, 'окончание пробного — во вкладке «На сегодня»');
  const counts = countLeadStatuses(rows, now);
  assert.equal(counts.trial, 3);
  assert.equal(counts.trialDue, 2);
}
assert.equal(
  buildStatusComment({ status: 'Пробный период', comment: 'Зарегистрировался', date: '2026-12-07T06:00:00Z' }),
  'Статус «Пробный период» (до 07.12.2026 - 12:00): Зарегистрировался'
);
assert.equal(
  buildStatusComment({ status: 'Пробный период', comment: 'Попросил еще 3 дня', date: '2026-12-10T06:00:00Z', reschedule: true }),
  'Пробный период продлен до 10.12.2026 - 12:00: Попросил еще 3 дня'
);
assert.ok((STATUS_QUICK_NOTES['Пробный период'] || []).length > 0);
const trialCancel = buildCancelReason('trial_not_renewed', 'дорого после пробного');
assert.deepEqual(trialCancel, { ok: true, code: 'trial_not_renewed', text: 'Не продлил после пробного периода: дорого после пробного' });
assert.ok(CANCEL_REASONS.findIndex((r) => r.code === 'trial_not_renewed') < CANCEL_REASONS.findIndex((r) => r.code === 'other'), '«Другое» — последним');
assert.equal(isCancelReasonCodeCheckError({ code: '23514', message: 'new row violates check constraint "leads_cancel_reason_code_check"' }), true);
assert.equal(isCancelReasonCodeCheckError({ code: '23514', message: 'violates check constraint "leads_address_len"' }), false);
// Права: консультант ставит пробный период, СММ — нет
assert.ok(DEFAULT_ROLE_PERMISSIONS.consultant.includes('leads.status.Пробный период'));
assert.ok(!DEFAULT_ROLE_PERMISSIONS.smm.includes('leads.status.Пробный период'));
// Миграции: значение enum отдельно, дата и триггер, новый код причины — отдельным шагом (DROP CONSTRAINT)
const m054 = readFileSync(new URL('../supabase/migrations/054_lead_status_trial.sql', import.meta.url), 'utf8');
assert.match(m054, /ADD VALUE IF NOT EXISTS 'Пробный период'/);
const m055 = readFileSync(new URL('../supabase/migrations/055_lead_trial_until_and_permissions.sql', import.meta.url), 'utf8');
for (const t of ['trial_until', 'trial_until_required', "'leads.status.Пробный период'", "'leads.edit_details'", "'Пробный период'::lead_status"]) assert.ok(m055.includes(t), `055: нет ${t}`);
assert.ok(!/\bDROP\b|\bDELETE\b/.test(m055.replace(/--.*$/gm, '')), '055 без DROP/DELETE — применяется через MCP без подтверждения');
const m056 = readFileSync(new URL('../supabase/migrations/056_lead_cancel_reason_trial.sql', import.meta.url), 'utf8');
assert.match(m056, /'trial_not_renewed'/);

// --- Имя клиента и анкета — консультанту; номер телефона — только «leads.edit_phone» (админ) ------
assert.equal(canEditLeadDetails(actor('consultant'), lead('Назначен')), true, 'консультант уточняет имя и анкету своего лида');
assert.equal(canEditLeadDetails(actor('consultant'), lead('Назначен', { assigned_to: OTHER, created_by: OTHER })), false, 'чужой лид');
assert.equal(canEditLeadDetails(actor('smm'), lead('Открыт')), true, 'полное редактирование включает данные клиента');
assert.equal(canEditLeadDetails(actor('founder'), lead('Открыт')), false);
assert.equal(canEditLeadPhone(actor('admin'), lead('Открыт', { created_by: OTHER, assigned_to: OTHER })), true, 'администратор меняет номер');
for (const role of ['consultant', 'smm', 'founder']) {
  assert.equal(canEditLeadPhone(actor(role), lead('Открыт')), false, `${role}: номер не меняет`);
  assert.ok(!DEFAULT_ROLE_PERMISSIONS[role].includes('leads.edit_phone'));
}
const patchRoute = readFileSync(new URL('../app/api/v1/leads/[id]/route.ts', import.meta.url), 'utf8');
assert.match(patchRoute, /PHONE_EDIT_FORBIDDEN/);
assert.match(patchRoute, /canEditLeadDetails\(/);
const leadActions = readFileSync(new URL('../app/leads/actions.ts', import.meta.url), 'utf8');
assert.doesNotMatch(leadActions, /export async function (updateLead|updateLeadStatus|createLead|cancelLead)\b/, 'лид меняется только через API — без второго пути записи');

// --- Комментарий при привязке и отвязке продавца ---------------------------------------------
assert.equal(
  buildStatusComment({ status: 'Подписан', comment: 'Оплатил «Премиум»', detail: 'продавец +996 700 123 456' }),
  'Статус «Подписан» (продавец +996 700 123 456): Оплатил «Премиум»'
);
assert.equal(buildStatusComment({ status: 'Подписан', detail: 'продавец +996 700 123 456' }), null, 'без комментария — без записи');
for (const f of ['app/api/v1/leads/[id]/link-seller/route.ts', 'app/api/v1/leads/[id]/unlink-seller/route.ts']) {
  const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.match(src, /buildStatusComment\(/, `${f}: комментарий не пишется в историю`);
  assert.match(src, /addLeadComment\(/);
}

// --- Явный «Подписан»: выбор статуса открывает привязку к организации ------------------------------
assert.equal(canLinkLeadToSeller(actor('consultant'), lead('Встреча')).ok, true, 'консультант с правом привязки');
assert.equal(canLinkLeadToSeller(actor('consultant'), lead('Пробный период')).ok, true);
assert.match(canLinkLeadToSeller(actor('consultant'), lead('Отмена')).reason, /Отмененный/);
assert.match(canLinkLeadToSeller(actor('consultant'), lead('Назначен', { seller_phone: '996555000111' })).reason, /уже привязан/);
assert.match(canLinkLeadToSeller(actor('consultant'), lead('Назначен', { assigned_to: OTHER, created_by: OTHER })).reason, /области видимости/);
assert.match(canLinkLeadToSeller(actor('smm'), lead('Обработан')).reason, /нет такого права/);
const leadsPageSrc = readFileSync(new URL('../app/leads/page.tsx', import.meta.url), 'utf8');
assert.match(leadsPageSrc, /setMappingModal\(\{ isOpen: true, lead, viaStatus: true \}\)/, 'выбор «Подписан» открывает привязку');
assert.match(leadsPageSrc, /withSignedOption\(/, '«Подписан» есть в списке статусов строки и карточки');

// --- «Отложен»: клиент просит вернуться позже, дата возврата обязательна (058–059) ------------------
assert.equal(statusDateField('Отложен'), 'postponed_until');
assert.equal(buildStatusChange('Отложен', {}).ok, false);
assert.equal(buildStatusChange('Отложен', {}).code, 'POSTPONED_UNTIL_REQUIRED');
assert.deepEqual(buildStatusChange('Отложен', { postponed_until: '2027-01-01T06:00:00Z' }), {
  ok: true,
  updates: { status: 'Отложен', postponed_until: '2027-01-01T06:00:00.000Z' },
});
assert.equal(isStatusDateDbError({ hint: 'postponed_until_required' }), true);
// Боковой статус: вход и выход — не откат, как у «Перезвонить»
assert.equal(isLeadStatusRollback('Встреча', 'Отложен'), false);
assert.equal(isLeadStatusRollback('Пробный период', 'Отложен'), false);
assert.equal(isLeadStatusRollback('Отложен', 'Назначен'), false);
assert.equal(isLeadStatusRollback('Отложен', 'Встреча'), false);
assert.equal(isLeadStatusRollback('Подписан', 'Отложен'), true, 'из «Подписан» — только через отвязку');
assert.deepEqual(
  allowedLeadTransitions(actor('consultant'), lead('Отложен')),
  ['Нет ответа', 'Назначен', 'Встреча', 'Перезвонить', 'Пробный период', 'Отмена'],
  'из отложенного — любой рабочий статус'
);
assert.equal(canChangeLeadStatus(actor('smm'), lead('Обработан'), 'Отложен').ok, false, 'СММ не откладывает лиды');
assert.ok(DEFAULT_ROLE_PERMISSIONS.consultant.includes('leads.status.Отложен'));
assert.ok(!DEFAULT_ROLE_PERMISSIONS.smm.includes('leads.status.Отложен'));
assert.equal(STATUS_COUNT_KEY['Отложен'], 'postponed');
{
  const now = new Date('2026-11-30T06:00:00Z'); // 12:00 по Бишкеку
  const rows = [
    { status: 'Отложен', postponed_until: '2026-11-30T15:00:00Z' }, // сегодня вечером (21:00 по Бишкеку)
    { status: 'Отложен', postponed_until: '2026-11-01T06:00:00Z' }, // давно пора
    { status: 'Отложен', postponed_until: '2026-12-30T06:00:00Z' }, // через месяц
    { status: 'Перезвонить', postponed_until: '2026-11-01T06:00:00Z' }, // дата от прежнего статуса не считается
  ];
  assert.equal(isPostponedDue(rows[0], now), true);
  assert.equal(isPostponedDue(rows[1], now), true);
  assert.equal(isPostponedDue(rows[2], now), false);
  assert.equal(isPostponedDue(rows[3], now), false);
  assert.equal(isLeadDueToday(rows[0], now), true, 'отложенный в день возврата — «На сегодня»');
  assert.equal(isLeadDueToday(rows[2], now), false);
  const counts = countLeadStatuses(rows.slice(0, 3), now);
  assert.equal(counts.postponed, 3);
  assert.equal(counts.postponedDue, 2);
}
assert.equal(
  buildStatusComment({ status: 'Отложен', comment: 'После сезона', date: '2027-01-01T06:00:00Z' }),
  'Статус «Отложен» (вернуться 01.01.2027 - 12:00): После сезона'
);
assert.equal(
  buildStatusComment({ status: 'Отложен', comment: 'Еще не открылись', date: '2027-02-01T06:00:00Z', reschedule: true }),
  'Возврат к клиенту перенесен на 01.02.2027 - 12:00: Еще не открылись'
);
assert.equal(buildStatusComment({ status: 'Отложен', date: '2027-01-01T06:00:00Z' }), null, 'без комментария — без записи');
assert.deepEqual(STATUS_QUICK_NOTES['Отложен'], ['После сезона', 'Нет денег сейчас', 'Открывает точку позже', 'Попросил вернуться через месяц']);
// Миграции: значение enum — отдельно (058), дата, триггеры, RLS и право — в 059
const m058 = readFileSync(new URL('../supabase/migrations/058_lead_status_postponed.sql', import.meta.url), 'utf8');
assert.match(m058, /ADD VALUE IF NOT EXISTS 'Отложен' AFTER 'Перезвонить'/);
const m059 = readFileSync(new URL('../supabase/migrations/059_lead_postponed_until.sql', import.meta.url), 'utf8');
for (const t of ['postponed_until', 'postponed_until_required', "'leads.status.Отложен'", "'Отложен'::lead_status", 'leads_log_event']) {
  assert.ok(m059.includes(t), `059: нет ${t}`);
}
assert.match(leadsPageSrc, /postponed_schema_ready/, 'страница скрывает «Отложен» до миграций');

// --- Пакет 9: консультант определяется правами, а не названием роли ----------------------------------------
assert.equal(worksOwnLeads(actor('consultant')), true, 'консультант ведет свои лиды');
assert.equal(worksOwnLeads(actor('smm')), false, 'SMM: лид остается свободным');
assert.equal(worksOwnLeads(actor('admin')), false, 'администратор назначает сам');
assert.equal(worksOwnLeads({ permissions: ['leads.status.Встреча', 'leads.assign'] }), false, 'с правом назначения — выбирает ответственного');
assert.equal(worksOwnLeads({ permissions: ['leads.status.Встреча'] }), true, 'своя роль с теми же правами, что у консультанта');
{
  const gated = {
    'app/leads/page.tsx': /currentUserRole === '(consultant|smm|admin)'/,
    'app/connections/page.tsx': /currentUserRole === '(consultant|smm|admin)'|setCurrentUserRole\('smm'\)/,
    'components/payouts/PayrollSheetModal.tsx': /=== 'admin'/,
  };
  for (const [f, re] of Object.entries(gated)) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), re, `${f}: доступ по названию роли вместо права`);
  }
}

console.log('verify-lead-status-rules: все проверки пройдены');
