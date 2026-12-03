import * as React from 'react';
import { cn } from '@/lib/utils/cn';

/** Состояние загрузки показателей: первая загрузка, данные получены, ошибка */
export type LoadStatus = 'loading' | 'ready' | 'error';

/** Пульсирующая полоса на месте данных, которые еще загружаются */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block align-middle animate-pulse rounded-md bg-zinc-200/70 dark:bg-zinc-800', className)}
    />
  );
}

/**
 * Значение показателя с учетом загрузки: пока идет первая загрузка — полоса (высота по размеру шрифта),
 * при ошибке — прочерк, после загрузки — само значение, в том числе настоящий 0.
 * Фоновое обновление статус не меняет, поэтому загруженные числа не мигают.
 */
export function StatValue({
  status,
  children,
  skeletonClassName,
}: {
  status: LoadStatus;
  children: React.ReactNode;
  /** Ширина полосы (и при необходимости высота), по умолчанию `w-12` */
  skeletonClassName?: string;
}) {
  if (status === 'ready') return <>{children}</>;
  if (status === 'loading') {
    return (
      <>
        <Skeleton className={cn('h-[1em] w-12', skeletonClassName)} />
        <span className="sr-only">Загрузка</span>
      </>
    );
  }
  return <span title="Не удалось загрузить">—</span>;
}
