'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from './i18n';

/** Rounds a maximum up to a clean axis top (0 / 2 / 4, 0 / 5 / 10, 0 / 50 / 100 …) so ticks are whole numbers. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 4, 5, 10]) if (value <= step * magnitude) return step * magnitude;
  return 10 * magnitude;
}

const dayLabel = (date: string, withYear = false) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

/**
 * One series over time as thin columns from a zero baseline. One hue, no legend (the title says what is
 * plotted); the hover tooltip and the table underneath carry the exact numbers.
 */
export function DailyColumns({ data, label, unit }: { data: Array<{ date: string; value: number }>; label: string; unit: [string, string] }) {
  const t = useT();
  const locale = useLocale();
  const [active, setActive] = useState<number | null>(null);
  // Drawn at the real pixel width, so axis text stays the same readable size on a phone and on a desktop.
  const frame = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(240, Math.round(element.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const height = 210;
  const pad = { top: 12, right: 8, bottom: 28, left: 34 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const top = niceMax(Math.max(...data.map((item) => item.value), 0));
  const band = plotWidth / data.length;
  const barWidth = Math.max(2, Math.min(24, band - 2));
  const y = (value: number) => pad.top + plotHeight - (value / top) * plotHeight;
  const ticks = [0, top / 2, top];
  // Label the first and last day and a few in between; never every day.
  const every = Math.ceil(data.length / Math.max(2, Math.floor(plotWidth / 70)));
  const labelled = (index: number) => index === data.length - 1 || (index % every === 0 && data.length - 1 - index >= every / 2);
  const total = data.reduce((sum, item) => sum + item.value, 0);
  const shown = active === null ? null : data[active];

  return (
    <figure className="relative" data-chart={label} ref={frame} dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={t('{label}: {total} {unit} from {from} to {to}. The table below has each day.', { label: t(label), total: total.toLocaleString('en'), unit: t(total === 1 ? unit[0] : unit[1]), from: dayLabel(data[0].date), to: dayLabel(data[data.length - 1].date) })} onMouseLeave={() => setActive(null)}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke="var(--color-line-soft)" strokeWidth={1} />
            <text x={pad.left - 8} y={y(tick) + 4} textAnchor="end" fontSize={11} fill="var(--color-muted)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {tick.toLocaleString('en')}
            </text>
          </g>
        ))}
        {data.map((item, index) => {
          const x = pad.left + index * band + (band - barWidth) / 2;
          const barTop = y(item.value);
          const barHeight = pad.top + plotHeight - barTop;
          const radius = Math.min(4, barWidth / 2, barHeight);
          return (
            <g key={item.date}>
              {item.value > 0 && (
                <path
                  d={`M${x},${barTop + barHeight} V${barTop + radius} Q${x},${barTop} ${x + radius},${barTop} H${x + barWidth - radius} Q${x + barWidth},${barTop} ${x + barWidth},${barTop + radius} V${barTop + barHeight} Z`}
                  fill={active === index ? 'var(--color-brand-dark)' : 'var(--color-brand)'}
                />
              )}
              {labelled(index) && (
                <text x={pad.left + index * band + band / 2} y={height - 8} textAnchor={index === data.length - 1 ? 'end' : index === 0 ? 'start' : 'middle'} dx={index === data.length - 1 ? band / 2 : index === 0 ? -band / 2 : 0} fontSize={11} fill="var(--color-muted)">
                  {dayLabel(item.date)}
                </text>
              )}
              {/* The whole day band is the hover target, not just the thin bar. */}
              <rect x={pad.left + index * band} y={pad.top} width={band} height={plotHeight} fill="transparent" onMouseEnter={() => setActive(index)} onClick={() => setActive(index)} />
            </g>
          );
        })}
        <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} stroke="var(--color-line)" strokeWidth={1} />
      </svg>
      {shown && active !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${Math.min(88, Math.max(12, ((pad.left + active * band + band / 2) / width) * 100))}%` }}
          role="status"
          dir={locale === 'ur' ? 'rtl' : undefined}
        >
          <span className="font-semibold tabular-nums">{shown.value.toLocaleString('en')}</span> {t(shown.value === 1 ? unit[0] : unit[1])} · <span className="text-muted">{dayLabel(shown.date, true)}</span>
        </div>
      )}
    </figure>
  );
}

/** Named rows compared by size: one hue, bars from a shared baseline, the count at the end of each row. */
export function RankedBars({ rows, empty }: { rows: Array<{ label: string; value: number; note?: string }>; empty: string }) {
  const t = useT();
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const max = Math.max(...rows.map((row) => row.value), 1);
  if (total === 0) return <p className="px-5 py-8 text-center text-sm text-muted">{t(empty)}</p>;
  return (
    <ul className="space-y-3 p-5">
      {rows.map((row) => {
        const share = Math.round((row.value / total) * 100);
        return (
          <li key={row.label} title={t('{label}: {value} ({percent}% of {total})', { label: t(row.label), value: row.value.toLocaleString('en'), percent: share, total: total.toLocaleString('en') })}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0">
                {t(row.label)}
                {row.note && <span className="block text-xs text-muted">{t(row.note)}</span>}
              </span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold">{row.value.toLocaleString('en')}</span> <span className="text-xs text-muted">{share}%</span>
              </span>
            </div>
            <div className="mt-1.5 h-2 rounded-full bg-line-soft">{row.value > 0 && <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(1.5, (row.value / max) * 100)}%` }} />}</div>
          </li>
        );
      })}
    </ul>
  );
}
