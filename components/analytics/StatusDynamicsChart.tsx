'use client';

import * as React from 'react';
import { niceTicks, type DynamicsBucket } from '@/lib/analytics/status-dynamics';
import { cn } from '@/lib/utils/cn';

/**
 * Цвета линий графика динамики (UxUi.md, «Динамика статусов»): четыре категориальных слота, проверенных на
 * различимость при нарушениях цветового зрения, отдельно для светлой и темной темы. Цвет закрепляется за
 * статусом при выборе и не меняется, когда снимают другие статусы.
 */
export const SERIES_SLOTS: { stroke: string; fill: string; swatch: string }[] = [
  { stroke: 'stroke-[#257de0] dark:stroke-[#338ced]', fill: 'fill-[#257de0] dark:fill-[#338ced]', swatch: 'bg-[#257de0] dark:bg-[#338ced]' },
  { stroke: 'stroke-[#f47230] dark:stroke-[#e76624]', fill: 'fill-[#f47230] dark:fill-[#e76624]', swatch: 'bg-[#f47230] dark:bg-[#e76624]' },
  { stroke: 'stroke-[#00b894] dark:stroke-[#00a888]', fill: 'fill-[#00b894] dark:fill-[#00a888]', swatch: 'bg-[#00b894] dark:bg-[#00a888]' },
  { stroke: 'stroke-[#f2a600] dark:stroke-[#d28e05]', fill: 'fill-[#f2a600] dark:fill-[#d28e05]', swatch: 'bg-[#f2a600] dark:bg-[#d28e05]' },
];
export const MAX_SERIES = SERIES_SLOTS.length;
/** Подпись единственной линии, когда статусы не выбраны */
export const ALL_SERIES_LABEL = 'Все смены';
/** Ключ статуса, не выбранного на график, в подсказке */
const OTHER_SWATCH = 'bg-zinc-300 dark:bg-zinc-600';

export interface ChartSeries {
  status: string;
  /** Номер слота цвета 0…3 */
  slot: number;
}

interface StatusDynamicsChartProps {
  buckets: DynamicsBucket[];
  /** Выбранные статусы — по линии на каждый; пусто — одна линия «Все смены» */
  series: ChartSeries[];
  /** Порядок статусов в подсказке */
  statuses: string[];
  /** Выбранная точка (подсвечена полосой) */
  activeKey?: string | null;
  onBucketClick?: (bucket: DynamicsBucket) => void;
  /** Что делает нажатие на точку — для подсказки и экранного диктора */
  clickHint?: string;
  ariaLabel: string;
  className?: string;
}

const Y_AXIS_WIDTH = 32;
/** Отступ сверху, чтобы линия на верхнем делении не обрезалась */
const TOP_PAD = 8;
/** Место справа под подписи линий (только на широком экране и при двух линиях и больше) */
const LABEL_PAD = 96;
const LABEL_MIN_WIDTH = 520;
const LABEL_GAP = 14;
/** Точки на каждой дате — пока их немного; иначе только на выбранной */
const MAX_DOTS = 16;

interface Line {
  key: string;
  label: string;
  slot: number;
  values: number[];
}

/**
 * Линейный график смен статуса по дням / неделям / месяцам: по линии на выбранный статус (или одна линия всех
 * смен). Подсказка и вертикальная линия при наведении и фокусе, стрелки ←/→ переходят между датами, нажатие —
 * onBucketClick. Подписи линий справа на широком экране, легенда под графиком при двух линиях и больше.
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
  const boxRef = React.useRef<HTMLDivElement | null>(null);
  const buttonsRef = React.useRef<(HTMLButtonElement | null)[]>([]);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const [hover, setHover] = React.useState<number | null>(null);
  const lastNonEmpty = React.useMemo(() => {
    for (let i = buckets.length - 1; i >= 0; i--) if (buckets[i].total > 0) return i;
    return Math.max(0, buckets.length - 1);
  }, [buckets]);
  const [focusIndex, setFocusIndex] = React.useState(lastNonEmpty);
  React.useEffect(() => setFocusIndex(lastNonEmpty), [lastNonEmpty]);

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const selected = React.useMemo(() => [...series].sort((a, b) => a.slot - b.slot), [series]);
  const lines: Line[] = React.useMemo(
    () =>
      selected.length === 0
        ? [{ key: '__all', label: ALL_SERIES_LABEL, slot: 0, values: buckets.map((b) => b.total) }]
        : selected.map((s) => ({ key: s.status, label: s.status, slot: s.slot, values: buckets.map((b) => b.counts[s.status] || 0) })),
    [selected, buckets]
  );

  const n = buckets.length;
  const { width, height } = size;
  const directLabels = lines.length >= 2 && width >= LABEL_MIN_WIDTH;
  const plotW = Math.max(0, width - (directLabels ? LABEL_PAD : 0));
  const plotH = Math.max(0, height - TOP_PAD);
  const max = lines.reduce((m, l) => Math.max(m, ...l.values), 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const slot = n > 0 && plotW > 0 ? plotW / n : 0;
  const xAt = (i: number) => (i + 0.5) * slot;
  const yAt = (v: number) => TOP_PAD + plotH - (v / top) * plotH;
  const showDots = n <= MAX_DOTS;

  // Подписи линий у последней точки: по высоте значения, без наложения
  const labels = React.useMemo(() => {
    if (!directLabels || n === 0) return [];
    const items = lines.map((l) => ({ key: l.key, label: l.label, value: l.values[n - 1], y: yAt(l.values[n - 1]) }));
    items.sort((a, b) => a.y - b.y);
    for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + LABEL_GAP);
    const overflow = items.length ? items[items.length - 1].y - (height - 2) : 0;
    if (overflow > 0) for (const it of items) it.y -= overflow;
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directLabels, lines, n, height, top]);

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

  // Подписи под осью: не теснее ~56 px
  const labelStep = slot > 0 ? Math.max(1, Math.ceil(56 / slot)) : Math.max(1, n);
  const labelIdx = buckets.map((_, i) => i).filter((i) => i % labelStep === 0);

  const tip = hover !== null ? buckets[hover] : null;
  const TIP_WIDTH = 208;
  const tipLeft = tip && hover !== null ? Math.max(0, Math.min(width - TIP_WIDTH, xAt(hover) + 12 > width - TIP_WIDTH ? xAt(hover) - TIP_WIDTH - 12 : xAt(hover) + 12)) : 0;
  const activeIndex = activeKey ? buckets.findIndex((b) => b.key === activeKey) : -1;
  const slotOf = (status: string) => selected.find((s) => s.status === status)?.slot;

  const pathOf = (values: number[]) =>
    values.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');

  return (
    <div className={cn('select-none', className)}>
      <div className="flex">
        {/* Ось значений */}
        <div className="relative flex-shrink-0 h-44 sm:h-56" style={{ width: Y_AXIS_WIDTH }} aria-hidden="true">
          {height > 0 &&
            ticks.map((t) => (
              <span
                key={t}
                className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400 leading-none"
                style={{ top: yAt(t) }}
              >
                {t}
              </span>
            ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <div
            ref={boxRef}
            className="relative h-44 sm:h-56"
            onPointerLeave={() => setHover(null)}
          >
            {width > 0 && height > 0 && (
              <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden="true">
                {/* Выбранная дата */}
                {activeIndex >= 0 && (
                  <rect x={activeIndex * slot} y={0} width={slot} height={height} rx={4} className="fill-blue-500/10 dark:fill-blue-400/10" />
                )}
                {/* Сетка: тонкие линии, нулевая — чуть заметнее */}
                {ticks.map((t) => (
                  <line
                    key={t}
                    x1={0}
                    x2={plotW}
                    y1={yAt(t)}
                    y2={yAt(t)}
                    strokeWidth={1}
                    shapeRendering="crispEdges"
                    className={t === 0 ? 'stroke-zinc-300 dark:stroke-zinc-700' : 'stroke-zinc-200/80 dark:stroke-zinc-800'}
                  />
                ))}
                {/* Линия наведения */}
                {hover !== null && (
                  <line x1={xAt(hover)} x2={xAt(hover)} y1={0} y2={height} strokeWidth={1} shapeRendering="crispEdges" className="stroke-zinc-300 dark:stroke-zinc-600" />
                )}
                {/* Линии статусов */}
                {lines.map((l) => (
                  <path
                    key={l.key}
                    d={pathOf(l.values)}
                    fill="none"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    className={SERIES_SLOTS[l.slot]?.stroke}
                  />
                ))}
                {/* Точки: на каждой дате при коротком ряде, на последней — у подписей, на выбранной — всегда */}
                {lines.map((l) =>
                  l.values.map((v, i) => {
                    const on = i === hover || (showDots && v > 0) || (directLabels && i === n - 1);
                    if (!on) return null;
                    const big = i === hover;
                    return (
                      <circle
                        key={`${l.key}-${i}`}
                        cx={xAt(i)}
                        cy={yAt(v)}
                        r={big ? 4.5 : 3.5}
                        strokeWidth={2}
                        className={cn(SERIES_SLOTS[l.slot]?.fill, 'stroke-white dark:stroke-zinc-900')}
                      />
                    );
                  })
                )}
                {/* Подписи линий справа — цветом текста; цвет несет точка в конце линии */}
                {labels.map((it) => (
                  <text
                    key={it.key}
                    x={plotW + 8}
                    y={it.y}
                    dominantBaseline="middle"
                    className="fill-zinc-700 dark:fill-zinc-300 text-[11px]"
                  >
                    {it.label} · {it.value}
                  </text>
                ))}
              </svg>
            )}

            {/* Зоны нажатия: шире точки — вся высота столбца даты */}
            <div
              role="group"
              aria-label={ariaLabel}
              className="absolute top-0 bottom-0 left-0 flex"
              style={{ width: plotW || '100%' }}
              onKeyDown={onKeyDown}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null);
              }}
            >
              {buckets.map((b, i) => (
                <button
                  key={b.key}
                  ref={(el) => {
                    buttonsRef.current[i] = el;
                  }}
                  type="button"
                  tabIndex={i === focusIndex ? 0 : -1}
                  aria-label={`${b.label}: смен статуса ${b.total}${clickHint ? `. ${clickHint}` : ''}`}
                  aria-pressed={onBucketClick ? activeKey === b.key : undefined}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => {
                    setFocusIndex(i);
                    setHover(i);
                  }}
                  onClick={() => onBucketClick?.(b)}
                  className={cn(
                    'relative flex-1 min-w-0 h-full outline-none rounded-md focus-visible:ring-2 focus-visible:ring-blue-500/60',
                    onBucketClick ? 'cursor-pointer' : 'cursor-default'
                  )}
                />
              ))}
            </div>

            {/* Подсказка: дата, итог, статусы; цвет — только у ключа, текст — обычными цветами */}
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
                        const sl = slotOf(s);
                        return (
                          <li key={s} className="flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300">
                            <span
                              aria-hidden="true"
                              className={cn('w-3 h-[3px] rounded-full flex-shrink-0', sl !== undefined ? SERIES_SLOTS[sl]?.swatch : OTHER_SWATCH)}
                            />
                            <span className={cn('truncate flex-1', sl !== undefined && 'font-semibold')}>{s}</span>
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

          {/* Подписи дат */}
          <div className="relative h-5 mt-1" aria-hidden="true">
            {labelIdx.map((i) => {
              const b = buckets[i];
              const half = b.shortLabel.length * 3.4 + 2;
              const x = Math.max(half, Math.min(plotW - half, xAt(i)));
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

      {/* Легенда — при двух линиях и больше */}
      {selected.length >= 2 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2" style={{ paddingLeft: Y_AXIS_WIDTH }}>
          {selected.map((s) => (
            <li key={s.status} className="flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300">
              <span aria-hidden="true" className={cn('w-4 h-[3px] rounded-full', SERIES_SLOTS[s.slot]?.swatch)} />
              {s.status}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
