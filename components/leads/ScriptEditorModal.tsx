'use client';

import * as React from 'react';
import { FilePenLine, RotateCcw, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FormField, Input, Select, Textarea } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { api } from '@/lib/api/client';
import { fillScript, SALES_SCRIPT_CATEGORIES } from '@/lib/sales/scripts';
import { SALES_SCRIPT_STAGES, SCRIPT_LIMITS, parseTags, type CatalogScript } from '@/lib/sales/catalog';

interface ScriptEditorModalProps {
  /** Шаблон для правки; null — новый шаблон; undefined — окно закрыто */
  script: CatalogScript | null | undefined;
  /** Раздел нового шаблона по умолчанию */
  defaultCategory?: string;
  managerName?: string | null;
  onClose: () => void;
  onSaved: () => void;
}

/** Быстрая вставка подстановок и полей выбора в текст */
const INSERTS: { label: string; token: string }[] = [
  { label: '{имя}', token: '{имя}' },
  { label: '{менеджер}', token: '{менеджер}' },
  { label: 'Дата', token: '[дата:День выезда]' },
  { label: 'Время', token: '[время:Время]' },
  { label: 'Интервал', token: '[интервал:Время приезда]' },
  { label: 'Дата и время', token: '[дата-время:Когда созвониться]' },
  { label: 'Выбор', token: '[выбор:Формат|выезд|видеозвонок]' },
  { label: 'Текст', token: '[Адрес точки]' },
];

/**
 * Окно правки шаблона скрипта (администратор, право leads.scripts_manage): название, раздел, этап,
 * текст с подстановками и полями выбора, теги, показ сотрудникам. Стандартный шаблон можно вернуть
 * к исходному тексту, свой — удалить.
 */
export function ScriptEditorModal({ script, defaultCategory, managerName, onClose, onSaved }: ScriptEditorModalProps) {
  const { showToast } = useToast();
  const confirm = useConfirm();
  const open = script !== undefined;
  const isNew = script === null;
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState({
    title: '',
    category: SALES_SCRIPT_CATEGORIES[0] as string,
    stage: 'Открыт',
    body: '',
    tags: '',
    is_active: true,
  });

  React.useEffect(() => {
    if (!open) return;
    setForm(
      script
        ? {
            title: script.title,
            category: script.category,
            stage: script.stage,
            body: script.text,
            tags: script.tags.join(', '),
            is_active: script.is_active,
          }
        : {
            title: '',
            category: defaultCategory && (SALES_SCRIPT_CATEGORIES as string[]).includes(defaultCategory) ? defaultCategory : SALES_SCRIPT_CATEGORIES[0],
            stage: 'Открыт',
            body: '',
            tags: '',
            is_active: true,
          }
    );
  }, [open, script, defaultCategory]);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((prev) => ({ ...prev, [key]: value }));

  /** Вставить подстановку в место курсора */
  const insertToken = (token: string) => {
    const el = textRef.current;
    const start = el?.selectionStart ?? form.body.length;
    const end = el?.selectionEnd ?? form.body.length;
    const next = form.body.slice(0, start) + token + form.body.slice(end);
    set('body', next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const valid = form.title.trim().length >= 2 && form.body.trim().length >= 5;
  const preview = form.body.trim() ? fillScript(form.body, { clientName: 'Айбек', managerName }) : '';

  const handleSave = async () => {
    if (!valid) return;
    setBusy(true);
    try {
      const payload = { ...form, tags: parseTags(form.tags) };
      if (isNew) await api.leads.createScript(payload);
      else await api.leads.saveScript(script!.id, payload);
      showToast(isNew ? 'Шаблон добавлен' : 'Шаблон сохранен', 'success');
      onSaved();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Не удалось сохранить шаблон', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!script) return;
    const custom = script.source === 'custom';
    const ok = await confirm({
      title: custom ? 'Удалить шаблон?' : 'Вернуть стандартный текст?',
      description: custom
        ? 'Шаблон исчезнет у всех сотрудников. Действие нельзя отменить.'
        : 'Ваши правки этого шаблона удалятся, сотрудники снова увидят стандартный текст.',
      confirmLabel: custom ? 'Удалить' : 'Вернуть стандартный',
      tone: custom ? 'danger' : 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.leads.resetScript(script.id);
      showToast(custom ? 'Шаблон удален' : 'Стандартный текст возвращен', 'success');
      onSaved();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Не удалось выполнить', 'error');
    } finally {
      setBusy(false);
    }
  };

  const canReset = script && script.source !== 'default';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isNew ? 'Новый шаблон' : 'Изменить шаблон'}
      subtitle={script ? script.title : 'Появится у всех сотрудников в скриптах продаж и окне WhatsApp'}
      icon={FilePenLine}
      tone="info"
      size="lg"
      level={2}
      busy={busy}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div>
            {canReset && (
              <Button
                type="button"
                variant="ghost"
                onClick={handleReset}
                disabled={busy}
                leftIcon={script?.source === 'custom' ? <Trash2 className="w-4 h-4" strokeWidth={1.75} /> : <RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
              >
                {script?.source === 'custom' ? 'Удалить шаблон' : 'Вернуть стандартный'}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              Отмена
            </Button>
            <Button type="button" variant="primary" onClick={handleSave} disabled={!valid || busy} loading={busy}>
              Сохранить
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <FormField label="Название" required htmlFor="script-title">
          <Input
            id="script-title"
            value={form.title}
            maxLength={SCRIPT_LIMITS.title}
            onChange={(e) => set('title', e.target.value)}
            placeholder="Например: Ответ на «Сколько стоит?»"
          />
        </FormField>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Раздел диалога" htmlFor="script-category">
            <Select id="script-category" value={form.category} onChange={(e) => set('category', e.target.value)}>
              {SALES_SCRIPT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Этап лида" htmlFor="script-stage" hint="Когда шаблон обычно нужен">
            <Select id="script-stage" value={form.stage} onChange={(e) => set('stage', e.target.value)}>
              {SALES_SCRIPT_STAGES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </FormField>
        </div>

        <FormField
          label="Текст сообщения"
          required
          htmlFor="script-body"
          hint="{имя} — имя клиента, {менеджер} — имя сотрудника. Поля в [квадратных скобках] заполняются перед отправкой: дата, время, интервал, дата и время, выбор из вариантов или свой текст."
          labelRight={<span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">{form.body.length} / {SCRIPT_LIMITS.body}</span>}
        >
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {INSERTS.map((i) => (
                <button
                  key={i.label}
                  type="button"
                  onClick={() => insertToken(i.token)}
                  title={`Вставить ${i.token}`}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  {i.label}
                </button>
              ))}
            </div>
            <Textarea
              id="script-body"
              ref={textRef}
              rows={9}
              maxLength={SCRIPT_LIMITS.body}
              value={form.body}
              onChange={(e) => set('body', e.target.value)}
              placeholder="Здравствуйте, {имя}! Меня зовут {менеджер}, Sotka.kg…"
            />
          </div>
        </FormField>

        {preview && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Как увидит клиент (пример: клиент Айбек)</p>
            <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-line bg-zinc-50 dark:bg-zinc-900/60 p-3 rounded-xl border border-zinc-200/70 dark:border-zinc-800">
              {preview}
            </p>
          </div>
        )}

        <FormField label="Теги для поиска" htmlFor="script-tags" hint="Через запятую: цена, премиум, рассрочка">
          <Input id="script-tags" value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="цена, тарифы" />
        </FormField>

        <label className="flex items-center gap-2.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => set('is_active', e.target.checked)}
            className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-700 text-blue-600 focus:ring-blue-500"
          />
          Показывать сотрудникам (снимите, чтобы скрыть шаблон, не удаляя его)
        </label>
      </div>
    </Modal>
  );
}
