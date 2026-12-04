'use client';

import * as React from 'react';
import { ClipboardList, Wallet, AlertTriangle, RotateCcw, Lock } from 'lucide-react';
import { api } from '@/lib/api/client';
import { Modal, ModalCallout } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FormField, Input, Select } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useEmployeeNames } from '@/components/employees/EmployeeNamesProvider';
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '@/lib/validations';
import { formatMoney } from '@/lib/utils/money';
import { formatMonth, currentMonthISO, todayISODate } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import {
  balanceLabel,
  balanceState,
  buildBulkPayoutPlan,
  canPayRow,
  defaultPayAmount,
  isRegisterRowEmpty,
  overpayAmount,
  selectedByDefault,
  summarizeRegister,
  type PayrollRegisterRow,
} from '@/lib/payroll/register';

interface PayrollRegisterModalProps {
  open: boolean;
  onClose: () => void;
  /** Расчетные месяцы для выбора (от новых к старым) */
  months: string[];
  /** Можно ли проводить выплату (payouts.create + payouts.bulk) */
  canPay: boolean;
  /** После выплаты — обновить реестр операций */
  onPaid?: () => void;
}

const BALANCE_TONE = {
  to_pay: 'text-emerald-700 dark:text-emerald-300',
  debt: 'text-rose-600 dark:text-rose-400',
  settled: 'text-zinc-500 dark:text-zinc-400',
} as const;

/**
 * Ведомость за расчетный месяц: по каждому сотруднику остаток на начало, начислено, удержано, выплачено
 * (в т.ч. аванс) и остаток на конец — «К выплате» или «Долг сотрудника». Отмеченным сотрудникам
 * выплата проводится одной операцией: либо всем, либо никому (если остаток кого-то изменился — обновите ведомость).
 */
export function PayrollRegisterModal({ open, onClose, months, canPay, onPaid }: PayrollRegisterModalProps) {
  const { showToast } = useToast();
  const confirm = useConfirm();
  const { nameOf } = useEmployeeNames();

  const monthOptions = React.useMemo(() => {
    const cur = currentMonthISO();
    return Array.from(new Set([cur, ...months])).sort().reverse();
  }, [months]);

  const [month, setMonth] = React.useState<string>(currentMonthISO());
  const [rows, setRows] = React.useState<PayrollRegisterRow[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [showEmpty, setShowEmpty] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [amounts, setAmounts] = React.useState<Record<string, number | undefined>>({});
  const [method, setMethod] = React.useState<PaymentMethod>('mbank');
  const [payDate, setPayDate] = React.useState<string>(todayISODate());
  const [comment, setComment] = React.useState('');
  const [paying, setPaying] = React.useState(false);

  const loadSeq = React.useRef(0);
  const load = React.useCallback(async (m: string) => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.payouts.getRegister(m);
      if (seq !== loadSeq.current) return;
      setRows(res.rows || []);
      setSelected(new Set((res.rows || []).filter(selectedByDefault).map((r) => r.user_id)));
      setAmounts({});
    } catch (err: any) {
      if (seq !== loadSeq.current) return;
      setRows([]);
      setSelected(new Set());
      setLoadError(err?.message || 'Не удалось загрузить ведомость');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    setComment('');
    setPayDate(todayISODate());
    load(month);
  }, [open, month, load]);

  const visibleRows = React.useMemo(
    () => (showEmpty ? rows : rows.filter((r) => !isRegisterRowEmpty(r) || selected.has(r.user_id))),
    [rows, showEmpty, selected]
  );
  const hiddenCount = rows.length - visibleRows.length;
  const totals = React.useMemo(() => summarizeRegister(rows), [rows]);
  const plan = React.useMemo(() => buildBulkPayoutPlan(rows, selected, amounts), [rows, selected, amounts]);
  const payableRows = React.useMemo(() => visibleRows.filter(canPayRow), [visibleRows]);
  const allChecked = payableRows.length > 0 && payableRows.every((r) => selected.has(r.user_id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      if (allChecked) {
        const next = new Set(prev);
        payableRows.forEach((r) => next.delete(r.user_id));
        return next;
      }
      const next = new Set(prev);
      payableRows.forEach((r) => next.add(r.user_id));
      return next;
    });

  const setAmount = (id: string, raw: string) => {
    const value = raw.trim() === '' ? 0 : Number(raw.replace(',', '.'));
    setAmounts((prev) => ({ ...prev, [id]: Number.isFinite(value) ? value : 0 }));
  };

  const amountOf = (row: PayrollRegisterRow) => amounts[row.user_id] ?? defaultPayAmount(row);

  const handlePay = async () => {
    if (plan.items.length === 0 || plan.invalid.length > 0) return;
    const debtNames = plan.overpaid.map((id) => nameOf(id, rows.find((r) => r.user_id === id)?.full_name));
    const ok = await confirm({
      title: `Выплатить ${plan.items.length} сотр. — ${formatMoney(plan.total)}?`,
      subtitle: `${formatMonth(month)} · ${PAYMENT_METHOD_LABELS[method]} · ${payDate.split('-').reverse().join('.')}`,
      description: (
        <span className="block space-y-1">
          <span className="block">
            Каждому выбранному сотруднику будет проведена операция «Выплата ЗП» за {formatMonth(month)}. Выплаты проводятся
            вместе: если чей-то остаток изменился после открытия ведомости, не проведется ни одна.
          </span>
          {debtNames.length > 0 && (
            <span className="block font-semibold">
              Больше остатка — у сотрудников: {debtNames.join(', ')}. Разница станет долгом сотрудника.
            </span>
          )}
        </span>
      ),
      tone: debtNames.length > 0 ? 'warning' : 'success',
      icon: Wallet,
      confirmLabel: 'Провести выплату',
    });
    if (!ok) return;
    setPaying(true);
    try {
      const res = await api.payouts.payRegister({
        month,
        payment_method: method,
        actual_date: payDate || null,
        comment: comment.trim() || `Выплата ЗП за ${formatMonth(month)}`,
        items: plan.items,
      });
      showToast(`Проведено выплат: ${res.count} на ${formatMoney(res.total)}`, 'success');
      onPaid?.();
      await load(month);
    } catch (err: any) {
      showToast(err?.message || 'Не удалось провести выплату', 'error');
      // Ведомость устарела — показываем свежие остатки
      if (err?.code === 'PAYROLL_REGISTER_STALE') load(month);
    } finally {
      setPaying(false);
    }
  };

  const payDisabled = !canPay || plan.items.length === 0 || plan.invalid.length > 0 || loading;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ведомость за месяц"
      subtitle="Остатки сотрудников и выплата нескольким сразу"
      icon={ClipboardList}
      tone="success"
      size="5xl"
      busy={paying}
      guardUnsaved={false}
      footer={
        <div className="w-full flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between">
          <div className="text-xs text-zinc-600 dark:text-zinc-300">
            {canPay ? (
              <>
                Выбрано: <span className="font-semibold">{plan.items.length}</span> · к выплате{' '}
                <span className="font-mono font-bold">{formatMoney(plan.total)}</span>
              </>
            ) : (
              <span className="text-zinc-500 dark:text-zinc-400">Проводить выплаты может сотрудник с правами на создание и массовые операции по ЗП.</span>
            )}
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={onClose} disabled={paying}>
              Закрыть
            </Button>
            {canPay && (
              <Button
                variant="success"
                loading={paying}
                disabled={payDisabled}
                onClick={handlePay}
                leftIcon={<Wallet className="w-3.5 h-3.5" strokeWidth={1.75} />}
              >
                Выплатить выбранным
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <FormField label="Расчетный месяц">
            <Select value={month} onChange={(e) => setMonth(e.target.value)} disabled={paying}>
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {formatMonth(m)}
                </option>
              ))}
            </Select>
          </FormField>
          {canPay && (
            <>
              <FormField label="Кошелек">
                <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} disabled={paying}>
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Дата выплаты">
                <Input type="date" mono value={payDate} onChange={(e) => setPayDate(e.target.value)} disabled={paying} />
              </FormField>
              <FormField label="Примечание">
                <Input
                  value={comment}
                  maxLength={500}
                  placeholder={`Выплата ЗП за ${formatMonth(month)}`}
                  onChange={(e) => setComment(e.target.value)}
                  disabled={paying}
                />
              </FormField>
            </>
          )}
        </div>

        {/* Итоги ведомости */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          {[
            { label: 'На начало', value: formatMoney(totals.opening) },
            { label: 'Начислено', value: formatMoney(totals.accrued) },
            { label: 'Удержано', value: formatMoney(totals.deducted) },
            { label: 'Выплачено', value: formatMoney(totals.paid), hint: totals.advances > 0 ? `в т.ч. аванс ${formatMoney(totals.advances)}` : undefined },
            {
              label: 'К выплате',
              value: formatMoney(totals.toPay),
              hint: totals.debt > 0 ? `долг сотрудников ${formatMoney(totals.debt)}` : undefined,
            },
          ].map((card) => (
            <div key={card.label} className="p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/70 dark:border-zinc-700/60 min-w-0">
              <span className="block text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">{card.label}</span>
              <span className="block font-mono font-bold text-zinc-900 dark:text-zinc-100 truncate">{card.value}</span>
              {card.hint && <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{card.hint}</span>}
            </div>
          ))}
        </div>

        {loadError && (
          <ModalCallout tone="danger">
            <span className="flex items-center justify-between gap-2">
              <span>{loadError}</span>
              <Button size="xs" variant="outline" onClick={() => load(month)} leftIcon={<RotateCcw className="w-3 h-3" />}>
                Повторить
              </Button>
            </span>
          </ModalCallout>
        )}

        {plan.invalid.length > 0 && (
          <ModalCallout tone="warning">Укажите сумму больше нуля у отмеченных сотрудников или снимите отметку.</ModalCallout>
        )}

        {loading && rows.length === 0 ? (
          <div className="space-y-2" aria-busy="true">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-11 rounded-xl bg-zinc-200/70 dark:bg-zinc-800 animate-pulse" />
            ))}
          </div>
        ) : visibleRows.length === 0 && !loadError ? (
          <div className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">За {formatMonth(month)} движений по ЗП нет.</div>
        ) : (
          <>
            {/* ПК: таблица */}
            <div className="hidden sm:block overflow-x-auto rounded-xl border border-zinc-200/70 dark:border-zinc-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-zinc-100/75 dark:bg-zinc-800/60 border-b border-zinc-200/70 dark:border-zinc-800 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                    {canPay && (
                      <th className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          aria-label="Выбрать всех"
                          checked={allChecked}
                          onChange={toggleAll}
                          disabled={paying || payableRows.length === 0}
                          className="w-4 h-4 accent-emerald-600 cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="py-2.5 px-3">Сотрудник</th>
                    <th className="py-2.5 px-3 text-right">На начало</th>
                    <th className="py-2.5 px-3 text-right">Начислено</th>
                    <th className="py-2.5 px-3 text-right">Удержано</th>
                    <th className="py-2.5 px-3 text-right">Выплачено</th>
                    <th className="py-2.5 px-3 text-right">Остаток</th>
                    {canPay && <th className="py-2.5 px-3 text-right w-36">Выплатить</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {visibleRows.map((row) => {
                    const state = balanceState(row.closing_balance);
                    const isSelected = selected.has(row.user_id);
                    const over = isSelected ? overpayAmount(row.closing_balance, amountOf(row)) : 0;
                    return (
                      <tr key={row.user_id} className={cn('transition-colors', isSelected ? 'bg-emerald-500/5' : 'hover:bg-zinc-50/60 dark:hover:bg-zinc-800/40')}>
                        {canPay && (
                          <td className="py-2 px-3">
                            {canPayRow(row) ? (
                              <input
                                type="checkbox"
                                aria-label={`Выбрать: ${nameOf(row.user_id, row.full_name)}`}
                                checked={isSelected}
                                onChange={() => toggle(row.user_id)}
                                disabled={paying}
                                className="w-4 h-4 accent-emerald-600 cursor-pointer"
                              />
                            ) : (
                              <span title="Сотрудник заблокирован: операции не проводятся">
                                <Lock className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
                              </span>
                            )}
                          </td>
                        )}
                        <td className="py-2 px-3 max-w-[200px]">
                          <span className="block font-semibold text-zinc-800 dark:text-zinc-200 truncate" title={row.full_name}>
                            {nameOf(row.user_id, row.full_name)}
                          </span>
                          {!row.is_active && <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">заблокирован</span>}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-zinc-600 dark:text-zinc-300">{formatMoney(row.opening_balance)}</td>
                        <td className="py-2 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">+{formatMoney(row.accrued)}</td>
                        <td className="py-2 px-3 text-right font-mono text-rose-600 dark:text-rose-400">−{formatMoney(row.deducted)}</td>
                        <td className="py-2 px-3 text-right font-mono text-sky-700 dark:text-sky-400">
                          <span className="block">−{formatMoney(row.paid)}</span>
                          {row.advances > 0 && (
                            <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">аванс {formatMoney(row.advances)}</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <span className={cn('block font-mono font-bold', BALANCE_TONE[state])}>
                            {formatMoney(Math.abs(row.closing_balance))}
                          </span>
                          <span className={cn('block text-[11px]', BALANCE_TONE[state])}>{balanceLabel(row.closing_balance)}</span>
                        </td>
                        {canPay && (
                          <td className="py-2 px-3 text-right">
                            {isSelected ? (
                              <>
                                <Input
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  step="0.01"
                                  mono
                                  size="sm"
                                  aria-label={`Сумма выплаты: ${nameOf(row.user_id, row.full_name)}`}
                                  value={String(amountOf(row) || '')}
                                  onChange={(e) => setAmount(row.user_id, e.target.value)}
                                  disabled={paying}
                                  className="text-right"
                                />
                                {over > 0 && (
                                  <span className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                                    <AlertTriangle className="w-3 h-3" strokeWidth={2} />
                                    долг {formatMoney(over)}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-zinc-500 dark:text-zinc-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Телефон: список карточек */}
            <div className="sm:hidden space-y-2">
              {canPay && payableRows.length > 0 && (
                <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 px-1">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={toggleAll}
                    disabled={paying}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  Выбрать всех
                </label>
              )}
              {visibleRows.map((row) => {
                const state = balanceState(row.closing_balance);
                const isSelected = selected.has(row.user_id);
                const over = isSelected ? overpayAmount(row.closing_balance, amountOf(row)) : 0;
                return (
                  <div
                    key={row.user_id}
                    className={cn(
                      'p-3 rounded-2xl border space-y-2',
                      isSelected ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-zinc-200/70 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/40'
                    )}
                  >
                    <div className="flex items-start gap-2">
                      {canPay &&
                        (canPayRow(row) ? (
                          <input
                            type="checkbox"
                            aria-label={`Выбрать: ${nameOf(row.user_id, row.full_name)}`}
                            checked={isSelected}
                            onChange={() => toggle(row.user_id)}
                            disabled={paying}
                            className="mt-0.5 w-4 h-4 accent-emerald-600"
                          />
                        ) : (
                          <Lock className="mt-0.5 w-4 h-4 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
                        ))}
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {nameOf(row.user_id, row.full_name)}
                        </span>
                        {!row.is_active && <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">заблокирован</span>}
                      </div>
                      <div className="text-right">
                        <span className={cn('block font-mono font-bold text-sm', BALANCE_TONE[state])}>
                          {formatMoney(Math.abs(row.closing_balance))}
                        </span>
                        <span className={cn('block text-[11px]', BALANCE_TONE[state])}>{balanceLabel(row.closing_balance)}</span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-zinc-600 dark:text-zinc-300">
                      <span>На начало: <span className="font-mono">{formatMoney(row.opening_balance)}</span></span>
                      <span>Начислено: <span className="font-mono">+{formatMoney(row.accrued)}</span></span>
                      <span>Удержано: <span className="font-mono">−{formatMoney(row.deducted)}</span></span>
                      <span>
                        Выплачено: <span className="font-mono">−{formatMoney(row.paid)}</span>
                        {row.advances > 0 && <> (аванс {formatMoney(row.advances)})</>}
                      </span>
                    </div>
                    {canPay && isSelected && (
                      <div>
                        <Input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="0.01"
                          mono
                          aria-label={`Сумма выплаты: ${nameOf(row.user_id, row.full_name)}`}
                          value={String(amountOf(row) || '')}
                          onChange={(e) => setAmount(row.user_id, e.target.value)}
                          disabled={paying}
                        />
                        {over > 0 && (
                          <span className="mt-1 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="w-3 h-3" strokeWidth={2} />
                            Больше остатка: долг сотрудника {formatMoney(over)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          <span>
            Остаток = на начало + начислено − удержано − выплачено. Аванс входит в «Выплачено». Отрицательный остаток — долг
            сотрудника.
          </span>
          {(hiddenCount > 0 || showEmpty) && (
            <button
              type="button"
              onClick={() => setShowEmpty((v) => !v)}
              className="flex-shrink-0 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {showEmpty ? 'Скрыть без движения' : `Показать без движения (${hiddenCount})`}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
