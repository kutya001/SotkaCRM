'use client';

import * as React from 'react';
import { RadioTower, RotateCcw } from 'lucide-react';
import { Modal, ModalCallout } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FormField, Input, Textarea } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { OPERATOR_TONE } from '@/components/ui/OperatorBadge';
import { useOperatorPrefixes } from '@/components/phone/OperatorPrefixesProvider';
import { api } from '@/lib/api/client';
import {
  KG_OPERATOR_IDS,
  KG_OPERATORS,
  buildOperatorPrefixMap,
  formatPrefixList,
  normalizeNational,
  parsePrefixList,
  validateOperatorPrefixes,
  type MobileOperatorId,
  type OperatorPrefixLists,
} from '@/lib/utils/phone';
import { cn } from '@/lib/utils/cn';

type Drafts = Record<MobileOperatorId, string>;

const draftsOf = (lists: OperatorPrefixLists): Drafts => ({
  beeline: formatPrefixList(lists.beeline),
  o: formatPrefixList(lists.o),
  mega: formatPrefixList(lists.mega),
});

/**
 * Окно «Коды операторов» (право leads.operators): какие первые 3 цифры номера относятся к Beeline,
 * О! и MEGA. Коды вводятся через запятую, диапазоны — через дефис («770-779»). Сохраняются в
 * mobile_operator_prefixes (060) и сразу применяются к меткам и фильтру «Оператор».
 */
export function OperatorPrefixesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { showToast } = useToast();
  const { apply } = useOperatorPrefixes();
  const [drafts, setDrafts] = React.useState<Drafts | null>(null);
  const [defaults, setDefaults] = React.useState<OperatorPrefixLists | null>(null);
  const [schemaReady, setSchemaReady] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [testNumber, setTestNumber] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    setDrafts(null);
    setTestNumber('');
    api.settings
      .operators({ bypassCache: true })
      .then((res) => {
        setDefaults(res.defaults);
        setSchemaReady(res.schema_ready);
        setDrafts(draftsOf(Object.fromEntries(res.operators.map((o) => [o.id, o.prefixes])) as OperatorPrefixLists));
      })
      .catch((err) => {
        showToast(err.message || 'Не удалось загрузить коды операторов', 'error');
        onClose();
      });
  }, [open, onClose, showToast]);

  // Разбор полей: коды по оператору, ошибки ввода и общая проверка (повторы между операторами)
  const parsed = React.useMemo(() => {
    if (!drafts) return null;
    const lists = {} as OperatorPrefixLists;
    const invalid: Partial<Record<MobileOperatorId, string[]>> = {};
    for (const id of KG_OPERATOR_IDS) {
      const result = parsePrefixList(drafts[id]);
      lists[id] = result.prefixes;
      if (result.invalid.length > 0) invalid[id] = result.invalid;
    }
    return { lists, invalid, check: validateOperatorPrefixes(lists) };
  }, [drafts]);

  const firstInvalid = parsed ? KG_OPERATOR_IDS.find((id) => parsed.invalid[id]) : undefined;
  const error = !parsed
    ? null
    : firstInvalid
    ? `${KG_OPERATORS[firstInvalid].name}: не понял «${parsed.invalid[firstInvalid]!.join('», «')}» — нужны коды из 3 цифр или диапазоны «770-779»`
    : parsed.check.ok
    ? null
    : parsed.check.message;

  // Проверка номера по кодам из полей (еще не сохраненным)
  const testResult = React.useMemo(() => {
    const digits = testNumber.replace(/\D/g, '');
    if (!parsed || digits.length < 3) return null;
    let national = normalizeNational(digits, '996');
    if (national.startsWith('0')) national = national.slice(1);
    const id = buildOperatorPrefixMap(parsed.lists)[national.slice(0, 3)];
    return { code: national.slice(0, 3), operator: id ? KG_OPERATORS[id] : null };
  }, [testNumber, parsed]);

  const handleSave = async () => {
    if (!parsed || !parsed.check.ok || firstInvalid) return;
    setBusy(true);
    try {
      const res = await api.settings.saveOperators(parsed.check.lists);
      apply(Object.fromEntries(res.operators.map((o) => [o.id, o.prefixes])) as OperatorPrefixLists);
      showToast('Коды операторов сохранены', 'success');
      onClose();
    } catch (err: any) {
      showToast(err.message || 'Не удалось сохранить коды операторов', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Коды операторов"
      subtitle="Первые 3 цифры номера Кыргызстана"
      icon={RadioTower}
      tone="info"
      size="lg"
      busy={busy}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <Button
            type="button"
            variant="ghost"
            disabled={busy || !defaults}
            onClick={() => defaults && setDrafts(draftsOf(defaults))}
            leftIcon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
          >
            Вернуть стандартные
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              Отмена
            </Button>
            <Button type="button" onClick={handleSave} disabled={busy || !parsed || Boolean(error) || !schemaReady} loading={busy}>
              Сохранить
            </Button>
          </div>
        </div>
      }
    >
      {!drafts || !parsed ? (
        <p className="text-sm text-zinc-500 py-6 text-center">Загрузка…</p>
      ) : (
        <div className="space-y-4">
          {!schemaReady && (
            <ModalCallout tone="warning">
              Сохранение включится после миграции 060_mobile_operator_prefixes.sql — пока действуют коды по умолчанию.
            </ModalCallout>
          )}
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Оператор определяется по первым 3 цифрам номера без кода страны (+996 <b>700</b> 123 456 → код 700). Коды — через
            запятую, подряд идущие — диапазоном через дефис: «770-779, 220-228, 600». Один код — только у одного оператора.
          </p>
          {KG_OPERATOR_IDS.map((id) => {
            const op = KG_OPERATORS[id];
            const count = parsed.lists[id].length;
            return (
              <FormField
                key={id}
                htmlFor={`operator-${id}`}
                label={
                  <span className="inline-flex items-center gap-2">
                    <span className={cn('px-1.5 py-px rounded-md border text-[11px] font-semibold leading-4', OPERATOR_TONE[id])}>{op.name}</span>
                    <span>{op.company}</span>
                  </span>
                }
                labelRight={`${count} ${count % 10 === 1 && count % 100 !== 11 ? 'код' : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 10 || count % 100 >= 20) ? 'кода' : 'кодов'}`}
              >
                <Textarea
                  id={`operator-${id}`}
                  rows={2}
                  value={drafts[id]}
                  invalid={Boolean(parsed.invalid[id])}
                  onChange={(e) => setDrafts((prev) => (prev ? { ...prev, [id]: e.target.value } : prev))}
                  className="font-mono text-xs"
                />
              </FormField>
            );
          })}
          {error && <ModalCallout tone="danger">{error}</ModalCallout>}
          <FormField label="Проверить номер" htmlFor="operator-test" hint="По кодам из полей выше, еще до сохранения">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="operator-test"
                value={testNumber}
                onChange={(e) => setTestNumber(e.target.value)}
                placeholder="0700 123 456"
                inputMode="tel"
                className="max-w-[14rem]"
              />
              {testResult && (
                <span className="text-xs text-zinc-600 dark:text-zinc-300">
                  Код {testResult.code} —{' '}
                  {testResult.operator ? (
                    <span className={cn('px-1.5 py-px rounded-md border text-[11px] font-semibold', OPERATOR_TONE[testResult.operator.id])}>
                      {testResult.operator.name}
                    </span>
                  ) : (
                    'оператор не определен'
                  )}
                </span>
              )}
            </div>
          </FormField>
        </div>
      )}
    </Modal>
  );
}
