'use client';

import * as React from 'react';
import { ClipboardList } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormField, Input, Select } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { api } from '@/lib/api/client';
import { UNNAMED_CLIENT, isUnnamedClient } from '@/lib/leads/client-name';
import {
  LEAD_PROFILE_MAX,
  diffLeadProfile,
  pickLeadProfile,
  planOptionLabel,
  planSelectOptions,
  type LeadPlanOption,
  type LeadProfileValues,
} from '@/lib/leads/profile';

export interface LeadProfileTarget {
  lead_id: string;
  client_name: string;
  phoneDisplay?: string;
  point_name?: string | null;
  owner_name?: string | null;
  address?: string | null;
  preferred_plan_id?: string | null;
}

interface LeadProfileDialogProps {
  target: LeadProfileTarget | null;
  onClose: () => void;
  planOptions: LeadPlanOption[];
  /** Сохранено: страница обновляет список и открытую карточку */
  onSaved: (leadId: string, changes: Partial<LeadProfileValues>) => void;
}

/**
 * «Уточнить данные клиента» из карточки лида (быстрая кнопка): имя клиента, название точки, владелец,
 * адрес и желаемый тариф одной формой, без перехода в режим правки. Отправляются только изменившиеся
 * поля (PATCH /api/v1/leads/[id], право leads.edit или leads.edit_details); пустое имя — «Без имени».
 */
export function LeadProfileDialog({ target, onClose, planOptions, onSaved }: LeadProfileDialogProps) {
  const { showToast } = useToast();
  const [form, setForm] = React.useState<LeadProfileValues | null>(null);

  React.useEffect(() => {
    if (!target) return;
    const initial = pickLeadProfile(target);
    // «Без имени» — пустое поле с подсказкой: имя вписывается сразу
    setForm(isUnnamedClient(initial.client_name) ? { ...initial, client_name: null } : initial);
  }, [target]);

  const planChoices = React.useMemo(
    () => planSelectOptions(planOptions, target?.preferred_plan_id ?? null),
    [planOptions, target]
  );
  const set = (field: keyof LeadProfileValues, value: string) => setForm((prev) => (prev ? { ...prev, [field]: value } : prev));
  const nameLength = (form?.client_name || '').trim().length;
  const nameError = nameLength === 1 ? 'Имя клиента — не короче 2 символов' : undefined;

  const handleConfirm = async () => {
    if (!target || !form || nameError) return;
    const changes = diffLeadProfile(pickLeadProfile(target), form);
    // Пустое имя у «Без имени» — без изменений; у названного лида пустое имя не очищается (diffLeadProfile)
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    try {
      await api.leads.update(target.lead_id, changes);
      showToast('Данные клиента уточнены', 'success');
      onSaved(target.lead_id, changes);
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Не удалось сохранить данные клиента', 'error');
    }
  };

  return (
    <ConfirmDialog
      open={Boolean(target && form)}
      onClose={onClose}
      onConfirm={handleConfirm}
      title="Уточнить данные клиента"
      subtitle={[target?.client_name, target?.phoneDisplay].filter(Boolean).join(' · ')}
      tone="info"
      icon={ClipboardList}
      confirmLabel="Сохранить"
      cancelLabel="Назад"
      confirmDisabled={Boolean(nameError)}
      level={2}
    >
      {form && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Имя клиента" htmlFor="lead-profile-name" className="sm:col-span-2" error={nameError}>
            <Input
              id="lead-profile-name"
              value={form.client_name || ''}
              maxLength={200}
              invalid={Boolean(nameError)}
              onChange={(e) => set('client_name', e.target.value)}
              placeholder={isUnnamedClient(target?.client_name) ? UNNAMED_CLIENT : 'Как обращаться к клиенту'}
            />
          </FormField>
          <FormField label="Название точки" htmlFor="lead-profile-point">
            <Input
              id="lead-profile-point"
              value={form.point_name || ''}
              maxLength={LEAD_PROFILE_MAX.point_name}
              onChange={(e) => set('point_name', e.target.value)}
              placeholder="Например: Магазин «Береке»"
            />
          </FormField>
          <FormField label="Имя владельца" htmlFor="lead-profile-owner">
            <Input
              id="lead-profile-owner"
              value={form.owner_name || ''}
              maxLength={LEAD_PROFILE_MAX.owner_name}
              onChange={(e) => set('owner_name', e.target.value)}
              placeholder="Если не тот, с кем общаетесь"
            />
          </FormField>
          <FormField label="Адрес" htmlFor="lead-profile-address" className="sm:col-span-2">
            <Input
              id="lead-profile-address"
              value={form.address || ''}
              maxLength={LEAD_PROFILE_MAX.address}
              onChange={(e) => set('address', e.target.value)}
              placeholder="Город, улица, дом, ориентир"
            />
          </FormField>
          <FormField label="Желаемый тариф" htmlFor="lead-profile-plan" className="sm:col-span-2">
            <Select id="lead-profile-plan" value={form.preferred_plan_id || ''} onChange={(e) => set('preferred_plan_id', e.target.value)}>
              <option value="">— Не выбран —</option>
              {planChoices.map((p) => (
                <option key={p.plan_id} value={p.plan_id}>
                  {planOptionLabel(p)}
                </option>
              ))}
            </Select>
          </FormField>
          <p className="sm:col-span-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            Все поля необязательные. Изменения видны в истории лида. Номер телефона меняет только администратор.
          </p>
        </div>
      )}
    </ConfirmDialog>
  );
}
