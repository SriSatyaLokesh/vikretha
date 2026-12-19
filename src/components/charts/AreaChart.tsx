import { useEffect, useId, useState } from 'react';
import { cn } from '@/lib/utils';

export interface ChartPoint {
  label: string;
  tickLabel?: string;
  value: number;
  count?: number;
  isToday?: boolean;
}

export interface AreaChartProps {
  data: ChartPoint[];
  ariaLabel: string;
  formatValue?: (v: number) => string;
  className?: string;
}

const W = 360;
const H = 140;
const PAD = { top: 14, right: 12, bottom: 26, left: 12 };
const CHART_W = W - PAD.left - PAD.right;
const CHART_H = H - PAD.top - PAD.bottom;

export function AreaChart({ data, ariaLabel, formatValue = (v) => String(v), className }: AreaChartProps) {
  const gradId = useId();
  const [activeIdx, setActiveIdx] = useState<number | null>(() => {
    const todayIdx = data.findIndex((d) => d.isToday);
    return todayIdx >= 0 ? todayIdx : data.length > 0 ? data.length - 1 : null;
  });

  useEffect(() => {
    if (data.length === 0) {
      setActiveIdx(null);
      return;
    }
    setActiveIdx((prev) => {
      if (prev !== null && prev < data.length) return prev;
      const todayIdx = data.findIndex((d) => d.isToday);
      return todayIdx >= 0 ? todayIdx : data.length - 1;
    });
  }, [data]);

  if (data.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
        No chart data available
      </div>
    );
  }

  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const xStep = data.length > 1 ? CHART_W / (data.length - 1) : CHART_W;
  const pts = data.map((d, i) => ({
    x: PAD.left + (data.length > 1 ? i * xStep : CHART_W / 2),
    y: PAD.top + CHART_H - (d.value / maxVal) * CHART_H,
  }));

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(PAD.top + CHART_H).toFixed(1)} L${pts[0].x.toFixed(1)},${(PAD.top + CHART_H).toFixed(1)} Z`;

  const activePoint = activeIdx !== null ? data[activeIdx] : null;
  const activePt = activeIdx !== null ? pts[activeIdx] : null;
  const labelStride = data.length > 12 ? Math.ceil(data.length / 6) : 1;

  function selectNearestFromClientX(clientX: number, svgEl: SVGSVGElement) {
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width) return;
    const scale = rect.width / W;
    const touchX = (clientX - rect.left) / scale;
    let nearest = 0;
    let minDist = Infinity;
    pts.forEach((p, i) => {
      const dist = Math.abs(p.x - touchX);
      if (dist < minDist) {
        minDist = dist;
        nearest = i;
      }
    });
    setActiveIdx(nearest);
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-muted-foreground">{ariaLabel}</span>
        <span aria-live="polite" className="tabular-nums font-semibold text-foreground">
          {activePoint
            ? `${activePoint.label}${activePoint.isToday ? ' (Today)' : ''}: ${formatValue(activePoint.value)}${
                typeof activePoint.count === 'number'
                  ? ` • ${activePoint.count} ${activePoint.count === 1 ? 'bill' : 'bills'}`
                  : ''
              }`
            : ''}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={ariaLabel}
        className="h-40 w-full touch-pan-y overflow-visible select-none"
        onTouchStart={(e) => {
          const touch = e.touches[0];
          if (touch) selectNearestFromClientX(touch.clientX, e.currentTarget);
        }}
        onTouchMove={(e) => {
          const touch = e.touches[0];
          if (touch) selectNearestFromClientX(touch.clientX, e.currentTarget);
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-stroke)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--chart-stroke)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75].map((f) => {
          const y = PAD.top + CHART_H * (1 - f);
          return (
            <line
              key={f}
              x1={PAD.left}
              y1={y}
              x2={W - PAD.right}
              y2={y}
              stroke="var(--border)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          );
        })}

        {activePt && (
          <line
            x1={activePt.x}
            y1={PAD.top}
            x2={activePt.x}
            y2={PAD.top + CHART_H}
            stroke="var(--primary)"
            strokeOpacity="0.35"
            strokeDasharray="2 2"
            strokeWidth="1.25"
          />
        )}

        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke="var(--chart-stroke)" strokeWidth="2.25" strokeLinejoin="round" />

        {pts.map((p, i) => {
          const d = data[i];
          const isSelected = activeIdx === i;
          const showTick =
            d.tickLabel !== undefined
              ? d.tickLabel !== ''
              : i % labelStride === 0 || i === data.length - 1 || Boolean(d.isToday);
          const tickText = d.tickLabel !== undefined ? d.tickLabel : d.label;

          return (
            <g key={`${d.label}-${i}`}>
              {showTick && (
                <text
                  x={p.x}
                  y={H - 6}
                  textAnchor="middle"
                  className={cn('fill-muted-foreground text-[9px]', d.isToday && 'fill-primary font-semibold')}
                >
                  {tickText}
                </text>
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={isSelected ? 5 : d.isToday ? 4 : 3}
                fill={isSelected ? 'var(--primary)' : 'var(--card)'}
                stroke="var(--chart-stroke)"
                strokeWidth="2"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={14}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${d.label}${d.isToday ? ' (Today)' : ''}: ${formatValue(d.value)}`}
                onClick={() => setActiveIdx(i)}
                onFocus={() => setActiveIdx(i)}
                onMouseEnter={() => setActiveIdx(i)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setActiveIdx((prev) => (prev === null ? 0 : Math.min(data.length - 1, prev + 1)));
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setActiveIdx((prev) => (prev === null ? 0 : Math.max(0, prev - 1)));
                  }
                }}
                className="cursor-pointer focus:outline-none focus-visible:stroke-ring focus-visible:stroke-2"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
