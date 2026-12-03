'use client';

import * as React from 'react';
import { RotateCcw, Wallet } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FormField, Input, Textarea } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { api } from '@/lib/api/client';
import { TARIFF_LIMITS, parseLines, type CatalogTariff } from '@/lib/sales/catalog';

interface TariffEditorModalProps {
  tariff: CatalogTariff | null;
  onClose: () => void;
  onSaved: () => void;
}

type FormState = {
  name: string;
  price: string;
  period_days: string;
  points: string;
  employees: string;
  messages_per_month: string;
  modules: string;
  features: string;
};

const toForm = (t: CatalogTariff): FormState => ({
  name: t.name,
  price: String(t.price),
  period_days: String(t.periodDays),
  points: String(t.points),
  employees: String(t.employees),
  messages_per_month: t.messages == null ? '' : String(t.messages),
  modules: t.modules.join('\n'),
  features: t.features.join('\n'),
});

/**
 * Параметры тарифа для скриптов продаж и шпаргалки (администратор, право leads.scripts_manage):
 * цена, период, точки, сотрудники, лимит сообщений, модули и что входит. Стандартные шаблоны о тарифах
 * пересобираются из этих значений; шаблоны, измененные вручную, остаются как есть.
 */
export function TariffEditorModal({ tariff, onClose, onSaved }: TariffEditorModalProps) {
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState<FormState | null>(null);

  React.useEffect(() => {
    setForm(tariff ? toForm(tariff) : null);
  }, [tariff]);

  const set = (key: keyof FormState, value: string) => setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  const isInt = (v: string, min: number) => /^\d+$/.test(v.trim()) && Number(v) >= min;
  const valid = Boolean(
    form &&
      form.name.trim() &&
      /^\d+(\.\d{1,2})?$/.test(form.price.trim()) &&
      isInt(form.period_days, 1) &&
      isInt(form.points, 1) &&
      isInt(form.employees, 1) &&
      (form.messages_per_month.trim() === '' || isInt(form.messages_per_month, 0))
  );

  const handleSave = async () => {
    if (!tariff || !form || !valid) return;
    setBusy(true);
    try {
      await api.leads.saveScriptTariff(tariff.id, {
        name: form.name.trim(),
        price: Number(form.price),
        period_days: Number(form.period_days),
        points: Number(form.points),
        employees: Number(form.employees),
        messages_per_month: form.messages_per_month.trim() === '' ? null : Number(form.messages_per_month),
        modules: parseLines(form.modules.replace(/,/g, '\n'), TARIFF_LIMITS.modules, TARIFF_LIMITS.module),
        features: parseLines(form.features, TARIFF_LIMITS.features, TARIFF_LIMITS.feature),
      });
      showToast(`Тариф «${form.name.trim()}» сохранен — тексты о нем обновлены`, 'success');
      onSaved();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Не удалось сохранить тариф', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!tariff) return;
    const ok = await confirm({
      title: 'Вернуть значения по умолчанию?',
      description: `Правки тарифа «${tariff.name}» удалятся, в шаблонах и шпаргалке снова будут исходные значения.`,
      confirmLabel: 'Вернуть',
      tone: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.leads.resetScriptTariff(tariff.id);
      showToast('Значения тарифа по умолчанию возвращены', 'success');
      onSaved();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Не удалось выполнить', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(tariff && form)}
      onClose={onClose}
      title={tariff ? `Тариф «${tariff.name}»` : 'Тариф'}
      subtitle="Для скриптов продаж и шпаргалки"
      icon={Wallet}
      tone="info"
      size="lg"
      level={2}
      busy={busy}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div>
            {tariff?.edited && (
              <Button type="button" variant="ghost" onClick={handleReset} disabled={busy} leftIcon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}>
                Вернуть по умолчанию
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
      {form && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <FormField label="Название" required htmlFor="tariff-name" className="col-span-2 sm:col-span-1">
              <Input id="tariff-name" value={form.name} maxLength={TARIFF_LIMITS.name} onChange={(e) => set('name', e.target.value)} />
            </FormField>
            <FormField label="Цена, сом" required htmlFor="tariff-price">
              <Input id="tariff-price" inputMode="decimal" value={form.price} onChange={(e) => set('price', e.target.value)} />
            </FormField>
            <FormField label="Период, дней" required htmlFor="tariff-period">
              <Input id="tariff-period" inputMode="numeric" value={form.period_days} onChange={(e) => set('period_days', e.target.value)} />
            </FormField>
            <FormField label="Точек продаж" required htmlFor="tariff-points">
              <Input id="tariff-points" inputMode="numeric" value={form.points} onChange={(e) => set('points', e.target.value)} />
            </FormField>
            <FormField label="Сотрудников, до" required htmlFor="tariff-employees">
              <Input id="tariff-employees" inputMode="numeric" value={form.employees} onChange={(e) => set('employees', e.target.value)} />
            </FormField>
            <FormField label="Сообщений в месяц" htmlFor="tariff-messages" hint="Пусто — не упоминать">
              <Input
                id="tariff-messages"
                inputMode="numeric"
                value={form.messages_per_month}
                onChange={(e) => set('messages_per_month', e.target.value)}
                placeholder="—"
              />
            </FormField>
          </div>
          <FormField label="Модули" htmlFor="tariff-modules" hint="По одному в строке или через запятую. «Рассрочки» включают в текстах модуль рассрочек">
            <Textarea id="tariff-modules" rows={3} value={form.modules} onChange={(e) => set('modules', e.target.value)} />
          </FormField>
          <FormField label="Что входит" htmlFor="tariff-features" hint="По одному пункту в строке — описание тарифа для справки">
            <Textarea id="tariff-features" rows={5} value={form.features} onChange={(e) => set('features', e.target.value)} />
          </FormField>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Стандартные шаблоны о тарифах («Цены и тарифы», «Тариф «…»», «Чем отличаются тарифы», «Сколько точек и сотрудников») и шпаргалка обновятся сами. Шаблоны, которые вы меняли вручную, остаются как есть. Цены в справочнике «Тарифы» для подключений меняются отдельно.
          </p>
        </div>
      )}
    </Modal>
  );
}
