'use client';

/**
 * Shared chart components with explicit X/Y axes (label, unit, tick range).
 * Used by ground reports and reforestation project UX.
 */

const CHART_INK = '#3F3A33';
const CHART_LINE = '#C9BEB0';
const CHART_GRID = '#E4DACE';
const CHART_MUTED = '#6B6358';

export type AxisSpec = {
  label: string;
  unit?: string;
  min?: number;
  max?: number;
};

export type ChartSeriesPoint = {
  x: number;
  y: number;
  yLow?: number;
  yHigh?: number;
};

export type ChartBar = {
  label: string;
  value: number;
  color: string;
  low?: number;
  high?: number;
};

export type ChartSlice = {
  label: string;
  value: number;
  color: string;
};

// ── Tick helpers ────────────────────────────────────────────────

export function formatTick(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (a >= 1000) return `${(n / 1000).toFixed(1)}k`;
  if (a >= 100) return n.toFixed(0);
  if (a >= 10) return n.toFixed(1);
  if (a >= 1) return n.toFixed(2);
  if (a === 0) return '0';
  return n.toFixed(3);
}

/** Evenly spaced ticks covering [min, max], inclusive. */
export function axisTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (max <= min) return [min];
  const ticks: number[] = [];
  for (let i = 0; i < count; i++) {
    ticks.push(min + ((max - min) * i) / (count - 1));
  }
  return ticks;
}

function axisCaption(axis?: AxisSpec, fallbackUnit?: string): string {
  if (!axis) {
    return fallbackUnit || '';
  }
  const unit = axis.unit || fallbackUnit;
  if (axis.label && unit) return `${axis.label} (${unit})`;
  return axis.label || unit || '';
}

// ── Pie ─────────────────────────────────────────────────────────

export function PieChart({
  title,
  slices,
  unit = 'ha',
}: {
  title: string;
  slices: ChartSlice[];
  unit?: string;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  let angle = -90;
  const r = 80;
  const cx = 100;
  const cy = 100;
  const paths = slices.map((sl) => {
    const sweep = (sl.value / total) * 360;
    const start = angle;
    angle += sweep;
    const large = sweep > 180 ? 1 : 0;
    const rad = (d: number) => (d * Math.PI) / 180;
    const x1 = cx + r * Math.cos(rad(start));
    const y1 = cy + r * Math.sin(rad(start));
    const x2 = cx + r * Math.cos(rad(start + sweep));
    const y2 = cy + r * Math.sin(rad(start + sweep));
    return {
      ...sl,
      d: `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`,
    };
  });

  return (
    <div>
      <div className="text-sm font-medium mb-1">{title}</div>
      <div className="text-[11px] text-ink/60 mb-2">
        Values: {unit} · total {formatTick(total)} {unit}
      </div>
      <svg viewBox="0 0 200 200" className="w-48 h-48 mx-auto">
        {paths.map((p) => (
          <path
            key={p.label}
            d={p.d}
            fill={p.color}
            stroke={CHART_INK}
            strokeWidth={1.2}
          />
        ))}
      </svg>
      <ul className="text-xs space-y-1 mt-2">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-sm shrink-0"
              style={{ background: s.color }}
            />
            {s.label}: {s.value.toFixed(2)} {unit} (
            {((s.value / total) * 100).toFixed(1)}%)
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Vertical bar ────────────────────────────────────────────────

export function BarChart({
  title,
  bars,
  unit,
  xAxis,
  yAxis,
}: {
  title: string;
  bars: ChartBar[];
  unit?: string;
  xAxis?: AxisSpec;
  yAxis?: AxisSpec;
}) {
  if (!bars.length) return null;

  const dataMax = Math.max(
    ...bars.map((b) => Math.max(b.value, b.high ?? b.value, b.low ?? 0)),
    0
  );
  const yMin = yAxis?.min ?? 0;
  const yMax = yAxis?.max ?? Math.max(dataMax * 1.1, 1);
  const yUnit = yAxis?.unit || unit || '';
  const xLabel = axisCaption(xAxis) || 'Category';
  const yLabel = axisCaption(yAxis, yUnit) || yUnit || 'Value';
  const ticks = axisTicks(yMin, yMax, 5);

  const w = 480;
  const h = 220;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 52;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const n = bars.length;
  const gap = plotW / n;
  const barW = Math.min(40, gap * 0.55);

  const toY = (v: number) =>
    padT + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;

  return (
    <div>
      <div className="text-sm font-medium mb-1">{title}</div>
      <div className="text-[11px] text-ink/60 mb-2">
        Y: {yLabel} · range {formatTick(yMin)} – {formatTick(yMax)}
        {yUnit ? ` ${yUnit}` : ''}
        {' · '}
        X: {xLabel}
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full max-w-xl border border-line rounded-lg bg-cream"
      >
        {/* grid + Y ticks */}
        {ticks.map((t) => {
          const y = toY(t);
          return (
            <g key={`yt-${t}`}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke={CHART_GRID}
                strokeWidth={1}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fill={CHART_MUTED}
              >
                {formatTick(t)}
              </text>
            </g>
          );
        })}

        {/* axes */}
        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={padT + plotH}
          stroke={CHART_LINE}
          strokeWidth={1.2}
        />
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke={CHART_LINE}
          strokeWidth={1.2}
        />

        {/* bars */}
        {bars.map((b, i) => {
          const cx = padL + gap * i + gap / 2;
          const top = toY(b.value);
          const base = toY(yMin);
          const bh = Math.max(base - top, 1);
          return (
            <g key={b.label}>
              <rect
                x={cx - barW / 2}
                y={top}
                width={barW}
                height={bh}
                fill={b.color}
                stroke={CHART_INK}
                strokeWidth={0.8}
                rx={2}
              />
              {b.low != null && b.high != null && (
                <>
                  <line
                    x1={cx}
                    y1={toY(b.high)}
                    x2={cx}
                    y2={toY(b.low)}
                    stroke={CHART_INK}
                    strokeWidth={1}
                  />
                  <line
                    x1={cx - 4}
                    y1={toY(b.high)}
                    x2={cx + 4}
                    y2={toY(b.high)}
                    stroke={CHART_INK}
                    strokeWidth={1}
                  />
                  <line
                    x1={cx - 4}
                    y1={toY(b.low)}
                    x2={cx + 4}
                    y2={toY(b.low)}
                    stroke={CHART_INK}
                    strokeWidth={1}
                  />
                </>
              )}
              <text
                x={cx}
                y={top - 4}
                textAnchor="middle"
                fontSize="8"
                fill={CHART_INK}
              >
                {formatTick(b.value)}
              </text>
              <text
                x={cx}
                y={padT + plotH + 14}
                textAnchor="middle"
                fontSize="8"
                fill={CHART_INK}
              >
                {b.label.length > 12 ? `${b.label.slice(0, 11)}…` : b.label}
              </text>
            </g>
          );
        })}

        {/* Y axis title */}
        <text
          x={14}
          y={padT + plotH / 2}
          textAnchor="middle"
          fontSize="9"
          fill={CHART_MUTED}
          transform={`rotate(-90 14 ${padT + plotH / 2})`}
        >
          {yLabel}
        </text>
        {/* X axis title */}
        <text
          x={padL + plotW / 2}
          y={h - 8}
          textAnchor="middle"
          fontSize="9"
          fill={CHART_MUTED}
        >
          {xLabel}
        </text>
      </svg>
    </div>
  );
}

// ── Horizontal bar (categories on Y) ────────────────────────────

export function HorizontalBarChart({
  title,
  bars,
  unit,
  xAxis,
  yAxis,
}: {
  title: string;
  bars: ChartBar[];
  unit?: string;
  xAxis?: AxisSpec;
  yAxis?: AxisSpec;
}) {
  if (!bars.length) return null;

  const dataMax = Math.max(...bars.map((b) => b.value), 0);
  const xMin = xAxis?.min ?? 0;
  const xMax = xAxis?.max ?? Math.max(dataMax * 1.1, 1);
  const xUnit = xAxis?.unit || unit || '';
  const xLabel = axisCaption(xAxis, xUnit) || xUnit || 'Value';
  const yLabel = axisCaption(yAxis) || 'Category';
  const ticks = axisTicks(xMin, xMax, 5);

  const rowH = 28;
  const padL = 100;
  const padR = 48;
  const padT = 12;
  const padB = 36;
  const plotW = 320;
  const h = padT + bars.length * rowH + padB;
  const w = padL + plotW + padR;

  const toX = (v: number) =>
    padL + ((v - xMin) / (xMax - xMin || 1)) * plotW;

  return (
    <div>
      <div className="text-sm font-medium mb-1">{title}</div>
      <div className="text-[11px] text-ink/60 mb-2">
        X: {xLabel} · range {formatTick(xMin)} – {formatTick(xMax)}
        {xUnit ? ` ${xUnit}` : ''}
        {' · '}
        Y: {yLabel}
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full max-w-xl border border-line rounded-lg bg-cream"
      >
        {ticks.map((t) => {
          const x = toX(t);
          return (
            <g key={`xt-${t}`}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + bars.length * rowH}
                stroke={CHART_GRID}
                strokeWidth={1}
              />
              <text
                x={x}
                y={padT + bars.length * rowH + 14}
                textAnchor="middle"
                fontSize="9"
                fill={CHART_MUTED}
              >
                {formatTick(t)}
              </text>
            </g>
          );
        })}

        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={padT + bars.length * rowH}
          stroke={CHART_LINE}
          strokeWidth={1.2}
        />
        <line
          x1={padL}
          y1={padT + bars.length * rowH}
          x2={padL + plotW}
          y2={padT + bars.length * rowH}
          stroke={CHART_LINE}
          strokeWidth={1.2}
        />

        {bars.map((b, i) => {
          const cy = padT + i * rowH + rowH / 2;
          const x0 = toX(xMin);
          const x1 = toX(b.value);
          return (
            <g key={b.label}>
              <text
                x={padL - 6}
                y={cy + 3}
                textAnchor="end"
                fontSize="9"
                fill={CHART_INK}
              >
                {b.label.length > 14 ? `${b.label.slice(0, 13)}…` : b.label}
              </text>
              <rect
                x={x0}
                y={cy - 7}
                width={Math.max(x1 - x0, 1)}
                height={14}
                fill={b.color}
                stroke={CHART_INK}
                strokeWidth={0.8}
                rx={2}
              />
              <text
                x={x1 + 4}
                y={cy + 3}
                fontSize="9"
                fill={CHART_INK}
              >
                {formatTick(b.value)}
                {xUnit ? ` ${xUnit}` : ''}
              </text>
            </g>
          );
        })}

        <text
          x={padL + plotW / 2}
          y={h - 6}
          textAnchor="middle"
          fontSize="9"
          fill={CHART_MUTED}
        >
          {xLabel}
        </text>
      </svg>
    </div>
  );
}

// ── Line ────────────────────────────────────────────────────────

export function LineChart({
  title,
  series,
  unit,
  xAxis,
  yAxis,
  color = '#047857',
}: {
  title: string;
  series: ChartSeriesPoint[];
  unit?: string;
  xAxis?: AxisSpec;
  yAxis?: AxisSpec;
  color?: string;
}) {
  if (series.length < 2) return null;

  const dataMaxY = Math.max(
    ...series.map((s) => Math.max(s.yHigh ?? s.y, s.y, s.yLow ?? 0)),
    0
  );
  const dataMaxX = Math.max(...series.map((s) => s.x), 0);
  const dataMinX = Math.min(...series.map((s) => s.x), 0);

  const xMin = xAxis?.min ?? dataMinX;
  const xMax = xAxis?.max ?? Math.max(dataMaxX, 1);
  const yMin = yAxis?.min ?? 0;
  const yMax = yAxis?.max ?? Math.max(dataMaxY * 1.08, 1);

  const xUnit = xAxis?.unit || 'yr';
  const yUnit = yAxis?.unit || unit || '';
  const xLabel = axisCaption(xAxis, xUnit) || `Year (${xUnit})`;
  const yLabel = axisCaption(yAxis, yUnit) || yUnit || 'Value';

  const xTicks = axisTicks(xMin, xMax, 5).map((t) => Math.round(t));
  const yTicks = axisTicks(yMin, yMax, 5);

  const w = 480;
  const h = 220;
  const padL = 58;
  const padR = 16;
  const padT = 16;
  const padB = 48;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const toX = (x: number) =>
    padL + ((x - xMin) / (xMax - xMin || 1)) * plotW;
  const toY = (y: number) =>
    padT + plotH - ((y - yMin) / (yMax - yMin || 1)) * plotH;

  const pts = series.map((s) => `${toX(s.x)},${toY(s.y)}`).join(' ');

  let band: string | null = null;
  if (series.some((p) => p.yLow != null)) {
    const top = series.map((p) => `${toX(p.x)},${toY(p.yHigh ?? p.y)}`).join(' ');
    const bot = [...series]
      .reverse()
      .map((p) => `${toX(p.x)},${toY(p.yLow ?? p.y)}`)
      .join(' ');
    band = `${top} ${bot}`;
  }

  const last = series[series.length - 1];

  return (
    <div>
      <div className="text-sm font-medium mb-1">{title}</div>
      <div className="text-[11px] text-ink/60 mb-2">
        X: {xLabel} · {formatTick(xMin)} – {formatTick(xMax)}
        {xUnit ? ` ${xUnit}` : ''}
        {' · '}
        Y: {yLabel} · {formatTick(yMin)} – {formatTick(yMax)}
        {yUnit ? ` ${yUnit}` : ''}
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full max-w-xl border border-line rounded-lg bg-cream"
      >
        {/* grid + ticks */}
        {yTicks.map((t) => {
          const y = toY(t);
          return (
            <g key={`y-${t}`}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke={CHART_GRID}
                strokeWidth={1}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fill={CHART_MUTED}
              >
                {formatTick(t)}
              </text>
            </g>
          );
        })}
        {xTicks.map((t) => {
          const x = toX(t);
          return (
            <g key={`x-${t}`}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke={CHART_GRID}
                strokeWidth={1}
              />
              <text
                x={x}
                y={padT + plotH + 14}
                textAnchor="middle"
                fontSize="9"
                fill={CHART_MUTED}
              >
                {formatTick(t)}
              </text>
            </g>
          );
        })}

        {/* axes */}
        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={padT + plotH}
          stroke={CHART_LINE}
          strokeWidth={1.2}
        />
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke={CHART_LINE}
          strokeWidth={1.2}
        />

        {band && <polygon points={band} fill={color} opacity={0.15} />}
        <polyline fill="none" stroke={color} strokeWidth="2" points={pts} />
        {last && (
          <circle cx={toX(last.x)} cy={toY(last.y)} r={3} fill={color} />
        )}

        {/* axis titles */}
        <text
          x={14}
          y={padT + plotH / 2}
          textAnchor="middle"
          fontSize="9"
          fill={CHART_MUTED}
          transform={`rotate(-90 14 ${padT + plotH / 2})`}
        >
          {yLabel}
        </text>
        <text
          x={padL + plotW / 2}
          y={h - 8}
          textAnchor="middle"
          fontSize="9"
          fill={CHART_MUTED}
        >
          {xLabel}
        </text>
      </svg>
      {last && (
        <div className="text-xs text-ink/60 mt-1">
          End (x={formatTick(last.x)}
          {xUnit ? ` ${xUnit}` : ''}): {formatTick(last.y)}
          {yUnit ? ` ${yUnit}` : ''}
          {last.yLow != null && last.yHigh != null
            ? ` (band ${formatTick(last.yLow)}–${formatTick(last.yHigh)})`
            : ''}
        </div>
      )}
    </div>
  );
}
