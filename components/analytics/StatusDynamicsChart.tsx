'use client';

import * as React from 'react';
import { niceTicks, type DynamicsBucket } from '@/lib/analytics/status-dynamics';
import { cn } from '@/lib/utils/cn';

/**
 * Цвета серий графика динамики (UxUi.md, «Динамика статусов»): четыре категориальных слота, проверенных на
 * различимость при нарушениях цветового зрения, отдельно для светлой и темной темы. Цвет закрепляется за
 * статусом при выборе и не меняется, когда снимают другие статусы. Остальные статусы — нейтральный серый.
 */
export const SERIES_SLOTS: { fill: string; swatch: string }[] = [
  { fill: 'bg-[#257de0] dark:bg-[#338ced]', swatch: 'bg-[#257de0] dark:bg-[#338ced]' },
  { fill: 'bg-[#f47230] dark:bg-[#e76624]', swatch: 'bg-[#f47230] dark:bg-[#e76624]' },
  { fill: 'bg-[#00b894] dark:bg-[#00a888]', swatch: 'bg-[#00b894] dark:bg-[#00a888]' },
  { fill: 'bg-[#f2a600] dark:bg-[#d28e05]', swatch: 'bg-[#f2a600] dark:bg-[#d28e05]' },
];
export const REST_FILL = 'bg-zinc-300 dark:bg-zinc-600';
export const MAX_SERIES = SERIES_SLOTS.length;
export const REST_LABEL = 'Остальные статусы';

export interface ChartSeries {
  status: string;
  /** Номер слота цвета 0…3 */
  slot: number;
}

interface StatusDynamicsChartProps {
  buckets: DynamicsBucket[];
  /** Выбранные статусы; пусто — один ряд «все смены» */
  series: ChartSeries[];
  /** Порядок статусов в подсказке */
  statuses: string[];
  /** Выбранный столбец (подсвечен) */
  activeKey?: string | null;
  onBucketClick?: (bucket: DynamicsBucket) => void;
  /** Что делает нажатие на столбец — для подсказки и экранного диктора */
  clickHint?: string;
  ariaLabel: string;
  className?: string;
}

const Y_AXIS_WIDTH = 32;

/**
 * Столбцы по дням / неделям / месяцам: высота — все смены статуса, выбранные статусы — сегментами снизу,
 * остальные — серым сверху. Подсказка при наведении и фокусе, стрелки ←/→ переходят между столбцами.
 */
export function StatusDynamicsChart({
  buckets,
  series,
  statuses,
  activeKey = null,
  onBucketClick,
  clickHint,
  ariaLabel,
  className,
}: StatusDynamicsChartProps) {
  const plotRef = React.useRef<HTMLDivElement | null>(null);
  const buttonsRef = React.useRef<(HTMLButtonElement | null)[]>([]);
  const [width, setWidth] = React.useState(0);
  const [hover, setHover] = React.useState<number | null>(null);
  const lastNonEmpty = React.useMemo(() => {
    for (let i = buckets.length - 1; i >= 0; i--) if (buckets[i].total > 0) return i;
    return Math.max(0, buckets.length - 1);
  }, [buckets]);
  const [focusIndex, setFocusIndex] = React.useState(lastNonEmpty);
  React.useEffect(() => setFocusIndex(lastNonEmpty), [lastNonEmpty]);

  React.useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = buckets.length;
  const max = buckets.reduce((m, b) => Math.max(m, b.total), 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const slot = n > 0 && width > 0 ? width / n : 0;
  const barWidth = Math.max(1, Math.min(24, Math.floor(slot * (slot >= 8 ? 0.62 : 0.8))));
  const radius = barWidth >= 8 ? 4 : barWidth >= 4 ? 2 : 0;
  const selected = React.useMemo(() => [...series].sort((a, b) => a.slot - b.slot), [series]);

  // Подписи под осью: не теснее ~56 px, первая и последняя не выходят за край
  const labelStep = slot > 0 ? Math.max(1, Math.ceil(56 / slot)) : Math.max(1, n);
  const labelIdx = buckets.map((_, i) => i).filter((i) => i % labelStep === 0);

  const segmentsOf = (b: DynamicsBucket) => {
    if (selected.length === 0) return b.total > 0 ? [{ key: 'all', count: b.total, fill: SERIES_SLOTS[0].fill }] : [];
    const parts = selected
      .map((s) => ({ key: s.status, count: b.counts[s.status] || 0, fill: SERIES_SLOTS[s.slot]?.fill || REST_FILL }))
      .filter((p) => p.count > 0);
    const rest = b.total - parts.reduce((sum, p) => sum + p.count, 0);
    if (rest > 0) parts.push({ key: 'rest', count: rest, fill: REST_FILL });
    return parts;
  };

  const moveFocus = (i: number) => {
    const next = Math.max(0, Math.min(n - 1, i));
    setFocusIndex(next);
    setHover(next);
    buttonsRef.current[next]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') moveFocus(focusIndex + 1);
    else if (e.key === 'ArrowLeft') moveFocus(focusIndex - 1);
    else if (e.key === 'Home') moveFocus(0);
    else if (e.key === 'End') moveFocus(n - 1);
    else return;
    e.preventDefault();
  };

  const tip = hover !== null ? buckets[hover] : null;
  const TIP_WIDTH = 208;
  const tipLeft = tip && hover !== null ? Math.max(0, Math.min(width - TIP_WIDTH, (hover + 0.5) * slot - TIP_WIDTH / 2)) : 0;

  return (
    <div className={cn('select-none', className)}>
      <div className="flex">
        {/* Ось значений */}
        <div className="relative flex-shrink-0 h-44 sm:h-56" style={{ width: Y_AXIS_WIDTH }} aria-hidden="true">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-2 translate-y-1/2 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400 leading-none"
              style={{ bottom: `${(t / top) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <div
            ref={plotRef}
            role="group"
            aria-label={ariaLabel}
            className="relative h-44 sm:h-56"
            onKeyDown={onKeyDown}
            onPointerLeave={() => setHover(null)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null);
            }}
          >
            {/* Сетка: тонкие линии, нулевая — чуть заметнее */}
            {ticks.map((t) => (
              <div
                key={t}
                aria-hidden="true"
                className={cn(
                  'absolute left-0 right-0 border-t',
                  t === 0 ? 'border-zinc-300 dark:border-zinc-700' : 'border-zinc-200/70 dark:border-zinc-800'
                )}
                style={{ bottom: `${(t / top) * 100}%` }}
              />
            ))}

            <div className="absolute inset-0 flex items-stretch">
              {buckets.map((b, i) => {
                const parts = segmentsOf(b);
                const isActive = activeKey === b.key;
                const isHover = hover === i;
                return (
                  <button
                    key={b.key}
                    ref={(el) => {
                      buttonsRef.current[i] = el;
                    }}
                    type="button"
                    tabIndex={i === focusIndex ? 0 : -1}
                    aria-label={`${b.label}: смен статуса ${b.total}${clickHint ? `. ${clickHint}` : ''}`}
                    aria-pressed={onBucketClick ? isActive : undefined}
                    onPointerEnter={() => setHover(i)}
                    onFocus={() => {
                      setFocusIndex(i);
                      setHover(i);
                    }}
                    onClick={() => onBucketClick?.(b)}
                    className={cn(
                      'relative flex-1 min-w-0 h-full flex items-end justify-center outline-none rounded-md transition-colors',
                      'focus-visible:ring-2 focus-visible:ring-blue-500/60',
                      isActive ? 'bg-blue-500/10 dark:bg-blue-400/10' : isHover ? 'bg-zinc-500/[0.07] dark:bg-white/[0.05]' : '',
                      onBucketClick ? 'cursor-pointer' : 'cursor-default'
                    )}
                  >
                    {b.total > 0 && (
                      <span
                        aria-hidden="true"
                        className="flex flex-col-reverse gap-[2px] overflow-hidden"
                        style={{
                          width: barWidth,
                          height: `${(b.total / top) * 100}%`,
                          borderTopLeftRadius: radius,
                          borderTopRightRadius: radius,
                        }}
                      >
                        {parts.map((p) => (
                          <span key={p.key} className={cn('block w-full min-h-[1px]', p.fill)} style={{ flexGrow: p.count, flexBasis: 0 }} />
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Подсказка: период, итог, статусы; цвет — только у ключа, текст — обычными цветами */}
            {tip && (
              <div
                role="tooltip"
                className="pointer-events-none absolute top-0 z-10 rounded-xl border border-zinc-200/80 dark:border-zinc-700/60 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-lg px-3 py-2 space-y-1"
                style={{ left: tipLeft, width: TIP_WIDTH }}
              >
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{tip.label}</p>
                <p className="text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {tip.total} <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">смен статуса</span>
                </p>
                {tip.total > 0 && (
                  <ul className="space-y-0.5">
                    {statuses
                      .filter((s) => (tip.counts[s] || 0) > 0)
                      .map((s) => {
                        const ser = selected.find((x) => x.status === s);
                        return (
                          <li key={s} className="flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300">
                            <span
                              aria-hidden="true"
                              className={cn('w-2 h-2 rounded-[2px] flex-shrink-0', ser ? SERIES_SLOTS[ser.slot]?.swatch : selected.length === 0 ? SERIES_SLOTS[0].swatch : REST_FILL)}
                            />
                            <span className="truncate flex-1">{s}</span>
                            <span className="tabular-nums font-semibold text-zinc-900 dark:text-zinc-100">{tip.counts[s]}</span>
                          </li>
                        );
                      })}
                  </ul>
                )}
                {clickHint && tip.total > 0 && <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-0.5">{clickHint}</p>}
              </div>
            )}
          </div>

          {/* Подписи периода */}
          <div className="relative h-5 mt-1" aria-hidden="true">
            {labelIdx.map((i) => {
              const b = buckets[i];
              const half = b.shortLabel.length * 3.4 + 2;
              const x = Math.max(half, Math.min(width - half, (i + 0.5) * slot));
              return (
                <span
                  key={b.key}
                  className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400"
                  style={{ left: x }}
                >
                  {b.shortLabel}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {/* Легенда — при двух и более рядах */}
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2" style={{ paddingLeft: Y_AXIS_WIDTH }}>
          {selected.map((s) => (
            <li key={s.status} className="flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300">
              <span aria-hidden="true" className={cn('w-2.5 h-2.5 rounded-[3px]', SERIES_SLOTS[s.slot]?.swatch)} />
              {s.status}
            </li>
          ))}
          <li className="flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300">
            <span aria-hidden="true" className={cn('w-2.5 h-2.5 rounded-[3px]', REST_FILL)} />
            {REST_LABEL}
          </li>
        </ul>
      )}
    </div>
  );
}
