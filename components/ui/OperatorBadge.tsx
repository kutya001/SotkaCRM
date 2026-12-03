'use client';

import * as React from 'react';
import { detectMobileOperator, type MobileOperatorId } from '@/lib/utils/phone';
import { useOperatorPrefixes } from '@/components/phone/OperatorPrefixesProvider';
import { cn } from '@/lib/utils/cn';

/** Цвета брендов: Beeline — желтый, О! — пурпурный, MEGA — зеленый */
export const OPERATOR_TONE: Record<MobileOperatorId, string> = {
  beeline: 'bg-amber-400/15 text-amber-700 dark:text-amber-300 border-amber-400/40',
  o: 'bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/30',
  mega: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
};

interface OperatorBadgeProps {
  phone: unknown;
  countryCode?: string | null;
  className?: string;
}

/**
 * Метка мобильного оператора Кыргызстана по номеру (Beeline, О!, MEGA) — lib/utils/phone.ts,
 * коды — по умолчанию или правка администратора (OperatorPrefixesProvider).
 * Номер другой страны или неизвестный код — ничего не выводит.
 */
export function OperatorBadge({ phone, countryCode, className }: OperatorBadgeProps) {
  // Подписка на коды операторов: метка обновляется после загрузки правок администратора (060)
  useOperatorPrefixes();
  const operator = detectMobileOperator(phone, countryCode);
  if (!operator) return null;
  return (
    <span
      title={`Оператор: ${operator.name} (${operator.company})`}
      className={cn(
        'inline-flex items-center flex-shrink-0 px-1.5 py-px rounded-md border text-[11px] font-semibold font-sans leading-4',
        OPERATOR_TONE[operator.id],
        className
      )}
    >
      {operator.name}
    </span>
  );
}
