// Tiny dependency-free SVG bar chart for the zoomed-out operator views.
// Stacks Good (production) + Reject for each bucket; outlined like a Pareto
// to make scrap visible at a glance.

import { boxStats } from '../core/boxplot';

export interface BarBucket {
  label: string;
  good: number;
  reject: number;
}

const PAD_L = 36;
const PAD_R = 10;
const PAD_T = 18;
const PAD_B = 32;
const H = 220;

function escAttr(s: string): string {
  return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Pure renderer — returns an inline `<svg>` string for the given buckets. */
export function renderOutputRejectChart(buckets: BarBucket[]): string {
  const n = Math.max(buckets.length, 1);
  const width = Math.max(360, PAD_L + PAD_R + n * 60);
  const innerH = H - PAD_T - PAD_B;
  const innerW = width - PAD_L - PAD_R;
  const maxStack = Math.max(
    1,
    ...buckets.map((b) => (b.good || 0) + (b.reject || 0)),
  );
  // Round the axis up to a nice number for readable gridlines.
  const niceMax = niceCeil(maxStack);

  const slot = innerW / n;
  const bw = Math.min(48, slot * 0.6);

  let bars = '';
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    const x = PAD_L + i * slot + (slot - bw) / 2;
    const yGood = PAD_T + innerH - (b.good / niceMax) * innerH;
    const hGood = (b.good / niceMax) * innerH;
    const hRej = (b.reject / niceMax) * innerH;
    const yRej = yGood - hRej;
    if (hGood > 0)
      bars += `<rect x="${x.toFixed(1)}" y="${yGood.toFixed(1)}" width="${bw.toFixed(
        1,
      )}" height="${hGood.toFixed(1)}" fill="#16a34a" rx="3"></rect>`;
    if (hRej > 0)
      bars += `<rect x="${x.toFixed(1)}" y="${yRej.toFixed(1)}" width="${bw.toFixed(
        1,
      )}" height="${hRej.toFixed(1)}" fill="#dc2626" rx="3"></rect>`;
    const total = (b.good || 0) + (b.reject || 0);
    if (total > 0)
      bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${(yRej - 4).toFixed(
        1,
      )}" font-size="11" fill="#1e293b" text-anchor="middle" font-weight="700">${total}</text>`;
    bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 12}" font-size="11" fill="#475569" text-anchor="middle">${escAttr(b.label)}</text>`;
  }

  // Y axis gridlines + labels (4 ticks).
  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const y = PAD_T + innerH - (g / 4) * innerH;
    const v = Math.round((g / 4) * niceMax);
    grid += `<line x1="${PAD_L}" y1="${y.toFixed(1)}" x2="${(width - PAD_R).toFixed(
      1,
    )}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
    grid += `<text x="${PAD_L - 6}" y="${(y + 3).toFixed(
      1,
    )}" font-size="10" fill="#64748b" text-anchor="end">${v}</text>`;
  }

  const legend = `
    <g transform="translate(${PAD_L},${PAD_T - 6})" font-size="11" fill="#1e293b">
      <rect width="10" height="10" y="-9" fill="#16a34a"/>
      <text x="14" y="0">Good</text>
      <rect width="10" height="10" x="60" y="-9" fill="#dc2626"/>
      <text x="74" y="0">Reject</text>
    </g>`;

  return `<svg viewBox="0 0 ${width} ${H}" width="100%" height="${H}" role="img" aria-label="Output and reject by bucket" preserveAspectRatio="xMidYMid meet">${grid}${bars}${legend}</svg>`;
}

function niceCeil(n: number): number {
  if (n <= 10) return Math.max(10, Math.ceil(n));
  const mag = 10 ** Math.floor(Math.log10(n));
  const norm = n / mag;
  const round = norm <= 1.5 ? 1.5 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10;
  return round * mag;
}

// =========================================================================
// Dual-axis stacked-bar + line chart shared by the two KPI charts below.
// Left axis: stacked bar segments. Right axis: overlay line.
// =========================================================================

export interface StackBucket {
  label: string;
  segments: number[]; // bottom -> top; index aligns with `segmentColors`
  overlay: number | null; // value on the right axis (null skips the point)
  /** Makes this bar clickable: the whole column (not just the drawn bar,
   *  which can be a few pixels wide) becomes a hit target carrying
   *  `data-bucket="<key>"`, so the page can wire a handler by delegation.
   *  Undefined leaves the bar inert. */
  clickKey?: string;
  /** Hover text for the column. Also the accessible name of the hit
   *  target — a clickable bar has to say what clicking it does. */
  title?: string;
}

export interface DualOpts {
  segmentColors: string[];
  segmentLabels: string[];
  overlayLabel: string;
  overlayColor: string;
  overlayAsPercent?: boolean; // forces right axis to 0..100
  /** Print each segment's own value inside it. Segments too short to fit
   *  the text are left bare. */
  labelSegments?: boolean;
  /** false leaves the legend to the page — an HTML legend wraps where an
   *  SVG one runs off the chart. */
  legend?: boolean;
  /** Bars only: no line and no right axis. */
  noOverlay?: boolean;
  /** Colour of the segment labels — white on saturated fills; 'auto' picks
   *  dark or white ink per fill, for a palette that has both. */
  segmentLabelColor?: string;
  /** Right axis from this value to 100 instead of 0 to 100. A yield line at
   *  97–99% on a 0–100 axis is a flat line along the top. */
  overlayFloor?: number;
  /** Each bar's total above it. */
  labelTotals?: boolean;
  /** A thin surface-coloured gap between stacked segments, so a stack of
   *  many colours does not run together. */
  segmentGap?: boolean;
  /**
   * Cut the left axis for stacks taller than this. When some stacks are over
   * it and others are not, the axis is scaled to the tallest stack at or under
   * it, and each taller one runs to the top with a break mark (two slashes)
   * and its real total printed above — so one huge day does not flatten every
   * other bar. Segments of a cut bar keep their proportions and their values.
   */
  breakAbove?: number;
}

/** Dark ink on a light fill, white on a dark one (WCAG relative luminance). */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#1e293b';
  const lin = (i: number): number => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  // Contrast with white beats contrast with #1e293b below this luminance.
  return l < 0.3 ? '#fff' : '#1e293b';
}

interface LegendItem {
  label: string;
  color: string;
  line?: boolean;
}

/** SVG legend items laid out left to right from x0, wrapping at `maxX`.
 *  Returns the marks and the number of rows they took. */
function svgLegend(items: LegendItem[], x0: number, y0: number, maxX: number): { svg: string; rows: number } {
  let x = x0;
  let row = 0;
  let svg = '';
  for (const it of items) {
    const w = (it.line ? 40 : 34) + it.label.length * 6;
    if (x > x0 && x + w > maxX) {
      x = x0;
      row++;
    }
    const y = y0 + row * 16;
    svg += it.line
      ? `<g transform="translate(${x},${y})"><line x1="0" y1="-4" x2="14" y2="-4" stroke="${it.color}" stroke-width="2.5"/><circle cx="7" cy="-4" r="3" fill="${it.color}"/><text x="20" y="0" font-size="11" fill="#1e293b">${escAttr(it.label)}</text></g>`
      : `<g transform="translate(${x},${y})"><rect width="10" height="10" y="-9" fill="${it.color}"/><text x="14" y="0" font-size="11" fill="#1e293b">${escAttr(it.label)}</text></g>`;
    x += w;
  }
  return { svg, rows: row + 1 };
}

/**
 * Where to cut a stacked chart's left axis, or null for no cut: only when some
 * stacks are over `limit` and at least one (with anything in it) is not —
 * a chart where every bar is over the limit (months rolled up) has nothing
 * to make readable. The axis then tops out at the tallest stack not over it.
 */
export function axisBreak(totals: readonly number[], limit: number | undefined): number | null {
  if (!limit || !(limit > 0)) return null;
  if (!totals.some((t) => t > limit)) return null;
  const under = totals.filter((t) => t > 0 && t <= limit);
  if (!under.length) return null;
  return Math.min(niceCeil(Math.max(...under)), limit);
}

function renderDualAxis(buckets: StackBucket[], o: DualOpts): string {
  const PL = 42, PR = 48, PB = 36;
  const n = Math.max(buckets.length, 1);
  const width = Math.max(420, PL + PR + n * 60);
  // A legend too long for one row wraps, and the plot moves down under it.
  const legendItems: LegendItem[] = o.segmentLabels.map((label, s) => ({ label, color: o.segmentColors[s] }));
  if (!o.noOverlay) legendItems.push({ label: o.overlayLabel, color: o.overlayColor, line: true });
  const legendOut = svgLegend(legendItems, PL, 14, width - PR);
  const extra = o.legend === false ? 0 : (legendOut.rows - 1) * 16;
  const totals = buckets.map((b) => b.segments.reduce((a, v) => a + (v || 0), 0));
  const maxStack = Math.max(1, ...totals);
  const cutAt = axisBreak(totals, o.breakAbove);
  // Room over the plot for printed totals: every bar's, or a cut bar's.
  const headroom = o.labelTotals || cutAt != null ? 8 : 0;
  const PT = 24 + extra + headroom;
  const H2 = 240 + extra + headroom;
  const innerH = H2 - PT - PB;
  const innerW = width - PL - PR;
  const slot = innerW / n;
  const bw = Math.min(46, slot * 0.55);

  const niceLeft = cutAt ?? niceCeil(maxStack);
  const niceRight = o.overlayAsPercent
    ? 100
    : niceCeil(
        Math.max(1, ...buckets.map((b) => Math.max(b.overlay ?? 0, 0))),
      );
  const floorRight = o.overlayAsPercent && o.overlayFloor != null ? Math.min(o.overlayFloor, 99) : 0;

  let bars = '';
  const linePts: string[] = [];
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    const cx = PL + i * slot + slot / 2;
    const x = cx - bw / 2;
    let cumY = PT + innerH;
    // A cut bar fills the plot: its segments share the full height in
    // proportion, rather than each being drawn to the axis's scale.
    const cut = cutAt != null && totals[i] > niceLeft;
    const scale = cut ? innerH / totals[i] : innerH / niceLeft;
    // Where the break goes on a cut bar: inside its tallest segment, a
    // quarter of the way down, clear of the value printed at its middle.
    let breakY = PT + 14;
    let tallest = 0;
    for (let s = 0; s < b.segments.length; s++) {
      const v = b.segments[s] || 0;
      if (v <= 0) continue;
      const h = v * scale;
      cumY -= h;
      if (h > tallest) {
        tallest = h;
        breakY = cumY + h / 4;
      }
      bars += `<rect x="${x.toFixed(1)}" y="${cumY.toFixed(1)}" width="${bw.toFixed(
        1,
      )}" height="${h.toFixed(1)}" fill="${o.segmentColors[s]}" rx="2"${
        o.segmentGap ? ' stroke="#fff" stroke-width="1.5"' : ''
      }></rect>`;
      // The segment's own value, centred in it (skip if too short to fit).
      if (o.labelSegments && h >= 12) {
        const ink = o.segmentLabelColor === 'auto' ? inkOn(o.segmentColors[s]) : o.segmentLabelColor ?? '#1e293b';
        bars += `<text x="${cx.toFixed(1)}" y="${(cumY + h / 2 + 3).toFixed(
          1,
        )}" font-size="9" fill="${ink}" text-anchor="middle">${v}</text>`;
      }
    }
    if (cut) {
      // The break: two white slashes across the bar near its top, and the
      // real total above it, since the axis no longer reads it.
      const by = breakY - 2;
      for (const dy of [0, 5]) {
        bars += `<line x1="${(x - 3).toFixed(1)}" y1="${(by + dy + 3).toFixed(1)}" x2="${(x + bw + 3).toFixed(1)}" y2="${(by + dy - 3).toFixed(1)}" stroke="#fff" stroke-width="2.5"/>`;
      }
      bars += `<text x="${cx.toFixed(1)}" y="${(PT - 4).toFixed(1)}" font-size="10" font-weight="700" fill="#1e293b" text-anchor="middle">${totals[i].toLocaleString('en-AU')}</text>`;
    } else if (o.labelTotals) {
      const total = totals[i];
      if (total > 0) {
        bars += `<text x="${cx.toFixed(1)}" y="${(cumY - 4).toFixed(1)}" font-size="10" font-weight="700" fill="#1e293b" text-anchor="middle">${total}</text>`;
      }
    }
    if (b.overlay != null && !o.noOverlay) {
      const v = Math.max(floorRight, b.overlay);
      const y = PT + innerH - ((v - floorRight) / (niceRight - floorRight)) * innerH;
      linePts.push(`${cx.toFixed(1)},${y.toFixed(1)}`);
    }
    bars += `<text x="${cx.toFixed(1)}" y="${H2 - 14}" font-size="11" font-weight="${
      b.clickKey ? 700 : 400
    }" fill="${b.clickKey ? '#1d4ed8' : '#475569'}" text-anchor="middle">${escAttr(
      b.label,
    )}</text>`;
    // Hit target last so it sits above the bars it covers. Full plot
    // height and a full slot wide: over a quarter a day's bar is only a
    // few pixels, and a target you have to aim at is not a control.
    if (b.clickKey) {
      bars += `<rect class="chart-hit" x="${(cx - slot / 2).toFixed(1)}" y="${PT}" width="${slot.toFixed(
        1,
      )}" height="${(innerH + 18).toFixed(1)}" fill="transparent" data-bucket="${escAttr(
        b.clickKey,
      )}" role="button" tabindex="0"><title>${escAttr(b.title ?? b.label)}</title></rect>`;
    } else if (b.title) {
      // Hover only: the column's numbers, without making it a control.
      bars += `<rect x="${(cx - slot / 2).toFixed(1)}" y="${PT}" width="${slot.toFixed(
        1,
      )}" height="${(innerH + 18).toFixed(1)}" fill="transparent"><title>${escAttr(b.title)}</title></rect>`;
    }
  }

  // overlay line + dots
  let line = '';
  if (linePts.length > 1) {
    line += `<polyline points="${linePts.join(' ')}" fill="none" stroke="${o.overlayColor}" stroke-width="2.5"/>`;
  }
  for (const p of linePts) {
    const [px, py] = p.split(',');
    line += `<circle cx="${px}" cy="${py}" r="3.5" fill="${o.overlayColor}"/>`;
  }

  // gridlines + dual axis labels
  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const y = PT + innerH - (g / 4) * innerH;
    const vL = +((g / 4) * niceLeft).toFixed(1);
    const vR = +(floorRight + (g / 4) * (niceRight - floorRight)).toFixed(1);
    grid += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${(width - PR).toFixed(
      1,
    )}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
    grid += `<text x="${PL - 6}" y="${(y + 3).toFixed(
      1,
    )}" font-size="10" fill="#64748b" text-anchor="end">${vL}</text>`;
    if (!o.noOverlay)
      grid += `<text x="${(width - PR + 6).toFixed(1)}" y="${(y + 3).toFixed(
        1,
      )}" font-size="10" fill="${o.overlayColor}" text-anchor="start">${vR}${
        o.overlayAsPercent ? '%' : ''
      }</text>`;
  }

  return `<svg viewBox="0 0 ${width} ${H2}" width="100%" height="${H2}" role="img" preserveAspectRatio="xMidYMid meet">${grid}${bars}${line}${o.legend === false ? '' : legendOut.svg}</svg>`;
}

/** Any stacked series on the left axis with one line on the right. */
export const renderStackedLineChart = renderDualAxis;

// Exported so any chart split by shift speaks the same colour language as
// the stacked Output chart — a reader learns "green = Afternoon" once.
export const SHIFT_COLORS = ['#60a5fa', '#4ade80', '#fbbf24']; // Day / Afternoon / Night
const SHIFT_LABELS = ['Day', 'Afternoon', 'Night'];

/** Total output above which a bar of the Output by shift chart is cut. */
export const OUTPUT_AXIS_BREAK = 5000;

/** Stacked Output by shift (left axis) + Reject line on the right axis. */
export function renderOutputByShiftChart(
  buckets: Array<{
    label: string;
    day: number;
    afternoon: number;
    night: number;
    reject: number;
    clickKey?: string;
    title?: string;
  }>,
): string {
  const data: StackBucket[] = buckets.map((b) => ({
    label: b.label,
    segments: [b.day, b.afternoon, b.night],
    overlay: b.reject,
    clickKey: b.clickKey,
    title: b.title,
  }));
  // Each shift segment prints its own Good count — the chart is about
  // output, so the number in the bar is the output, not a ratio the bar
  // height doesn't represent. A day over OUTPUT_AXIS_BREAK is cut so the
  // ordinary days stay readable.
  return renderDualAxis(data, {
    segmentColors: SHIFT_COLORS,
    segmentLabels: SHIFT_LABELS,
    overlayLabel: 'Reject',
    overlayColor: '#dc2626',
    labelSegments: true,
    breakAbove: OUTPUT_AXIS_BREAK,
  });
}

/**
 * Pareto chart: reject quantity bars sorted descending (left axis) with a
 * cumulative-% line (right axis, 0..100). The classic "80/20" view — the
 * few defect codes left of where the line crosses ~80% are the ones worth
 * chasing. Caller passes unsorted {label, value}; we sort + accumulate.
 */
export function renderParetoChart(
  items: Array<{ label: string; value: number }>,
  valueLabel = 'Reject qty',
): string {
  const sorted = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((a, i) => a + i.value, 0);
  let cum = 0;
  const data: StackBucket[] = sorted.map((i) => {
    cum += i.value;
    return {
      label: i.label,
      segments: [i.value],
      overlay: total > 0 ? +((cum / total) * 100).toFixed(1) : 0,
    };
  });
  return renderDualAxis(data, {
    segmentColors: ['#dc2626'],
    segmentLabels: [valueLabel],
    overlayLabel: 'Cumulative %',
    overlayColor: '#1d4ed8',
    overlayAsPercent: true,
  });
}

/**
 * Reject Pareto stacked by shift. Same Pareto layout as renderParetoChart
 * (bars sorted descending by total, cumulative-% line on the right axis),
 * but each bar is split into Day / Afternoon / Night segments — matching
 * the Output-by-shift colours. Cumulative % is over the grand total.
 */
export function renderParetoByShiftChart(
  items: Array<{ label: string; day: number; afternoon: number; night: number }>,
): string {
  const sorted = items
    .map((i) => ({ ...i, total: (i.day || 0) + (i.afternoon || 0) + (i.night || 0) }))
    .filter((i) => i.total > 0)
    .sort((a, b) => b.total - a.total);
  const grand = sorted.reduce((a, i) => a + i.total, 0);
  let cum = 0;
  const data: StackBucket[] = sorted.map((i) => {
    cum += i.total;
    return {
      label: i.label,
      segments: [i.day, i.afternoon, i.night],
      overlay: grand > 0 ? +((cum / grand) * 100).toFixed(1) : 0,
    };
  });
  return renderDualAxis(data, {
    segmentColors: SHIFT_COLORS,
    segmentLabels: SHIFT_LABELS,
    overlayLabel: 'Cumulative %',
    overlayColor: '#1d4ed8',
    overlayAsPercent: true,
  });
}

/**
 * A Pareto whose bars are split into any series (the Reject Pareto by die):
 * bars sorted by total, cumulative % on the right axis, the segments in the
 * order given — bottom first. The page draws the legend, which for dies
 * carries names too long for the SVG's own.
 */
export function renderParetoStackedChart(
  items: Array<{ label: string; segments: number[]; title?: string; clickKey?: string; last?: boolean }>,
  series: Array<{ label: string; color: string }>,
): string {
  // Most first; a bar marked `last` (a catch-all such as "Other dies") goes
  // after every ranked bar whatever its size, as a Pareto draws "Other".
  const sorted = items
    .map((i) => ({ ...i, total: i.segments.reduce((a, v) => a + (v || 0), 0) }))
    .filter((i) => i.total > 0)
    .sort((a, b) => Number(!!a.last) - Number(!!b.last) || b.total - a.total);
  const grand = sorted.reduce((a, i) => a + i.total, 0);
  let cum = 0;
  const data: StackBucket[] = sorted.map((i) => {
    cum += i.total;
    return {
      label: i.label,
      segments: i.segments,
      title: i.title,
      clickKey: i.clickKey,
      overlay: grand > 0 ? +((cum / grand) * 100).toFixed(1) : 0,
    };
  });
  return renderDualAxis(data, {
    segmentColors: series.map((s) => s.color),
    segmentLabels: series.map((s) => s.label),
    overlayLabel: 'Cumulative %',
    overlayColor: '#1d4ed8',
    overlayAsPercent: true,
    legend: false,
    labelTotals: true,
    segmentGap: true,
  });
}

/** Stacked Run/Down/Setup hours + OEE % line on the right axis. */
export function renderHoursOeeChart(
  buckets: Array<{
    label: string;
    run: number;
    down: number;
    setup: number;
    oee: number | null;
    clickKey?: string;
    title?: string;
  }>,
): string {
  const data: StackBucket[] = buckets.map((b) => ({
    label: b.label,
    segments: [b.run, b.down, b.setup],
    overlay: b.oee,
    clickKey: b.clickKey,
    title: b.title,
  }));
  return renderDualAxis(data, {
    segmentColors: ['#16a34a', '#dc2626', '#f59e0b'],
    segmentLabels: ['Run h', 'Down h', 'Setup h'],
    overlayLabel: 'Efficiency %',
    overlayColor: '#1d4ed8',
    overlayAsPercent: true,
  });
}

// =========================================================================
// Horizontal stacked bars — one row per person or thing being ranked.
// Names read along the row instead of being squeezed under a column, which
// is what a ranking of fifteen operators needs. Same ink, grid and legend
// as the column charts above.
// =========================================================================

export interface BarRow {
  label: string;
  segments: number[];
  /** Printed after the bar, e.g. "2.5 h over". */
  end?: string;
  clickKey?: string;
  title?: string;
}

/** Whole-number ticks for counts: 0, 1, 2… or 0, 2, 4… — never 2.5 of a
 *  stoppage. */
function countTicks(max: number): { top: number; step: number } {
  const target = Math.max(1, max);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((st) => target / st <= 6) ?? 1000;
  return { top: Math.ceil(target / step) * step, step };
}

export function renderStackedBarsH(
  rows: BarRow[],
  o: { segmentColors: string[]; segmentLabels: string[] },
): string {
  const width = 640;
  const labelW = Math.min(170, Math.max(90, Math.max(0, ...rows.map((r) => r.label.length)) * 6.6 + 14));
  const endW = Math.max(40, Math.max(0, ...rows.map((r) => (r.end ?? '').length)) * 6 + 12);
  const PL = labelW, PR = endW;
  // Over the plot when it fits on one row there, else from the left edge.
  const items = o.segmentLabels.map((label, s) => ({ label, color: o.segmentColors[s] }));
  const legendW = items.reduce((w, it) => w + 34 + it.label.length * 6, 0);
  const legend = svgLegend(items, Math.max(10, Math.min(PL, width - 10 - legendW)), 14, width - 10);
  const PT = 26 + (legend.rows - 1) * 16;
  const ROW = 26, BAR = 16, PB = 22;
  const innerW = width - PL - PR;
  const H2 = PT + rows.length * ROW + PB;
  const max = Math.max(0, ...rows.map((r) => r.segments.reduce((a, v) => a + (v || 0), 0)));
  const { top, step } = countTicks(max);
  const xOf = (v: number): number => PL + (v / top) * innerW;

  let grid = '';
  for (let v = 0; v <= top; v += step) {
    const x = xOf(v);
    grid += `<line x1="${x.toFixed(1)}" y1="${PT - 4}" x2="${x.toFixed(1)}" y2="${(H2 - PB + 2).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
    grid += `<text x="${x.toFixed(1)}" y="${(H2 - 6).toFixed(1)}" font-size="10" fill="#64748b" text-anchor="middle">${v}</text>`;
  }

  let bars = '';
  rows.forEach((r, i) => {
    const y = PT + i * ROW + (ROW - BAR) / 2;
    const cy = y + BAR / 2;
    bars += `<text x="${PL - 8}" y="${(cy + 4).toFixed(1)}" font-size="11" font-weight="${
      r.clickKey ? 700 : 400
    }" fill="${r.clickKey ? '#1d4ed8' : '#475569'}" text-anchor="end">${escAttr(r.label)}</text>`;
    let x = PL;
    r.segments.forEach((v, s) => {
      if (!(v > 0)) return;
      const w = (v / top) * innerW;
      bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${BAR}" fill="${
        o.segmentColors[s]
      }" rx="2" stroke="#fff" stroke-width="1.5"></rect>`;
      if (w >= 14) {
        bars += `<text x="${(x + w / 2).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" font-size="9.5" font-weight="700" fill="${inkOn(
          o.segmentColors[s],
        )}" text-anchor="middle">${v}</text>`;
      }
      x += w;
    });
    if (r.end) {
      bars += `<text x="${(x + 6).toFixed(1)}" y="${(cy + 4).toFixed(1)}" font-size="10.5" fill="#1e293b">${escAttr(r.end)}</text>`;
    }
    if (r.clickKey || r.title) {
      bars += `<rect${r.clickKey ? ' class="chart-hit"' : ''} x="0" y="${(PT + i * ROW).toFixed(1)}" width="${width}" height="${ROW}" fill="transparent"${
        r.clickKey ? ` data-bucket="${escAttr(r.clickKey)}" role="button" tabindex="0"` : ''
      }><title>${escAttr(r.title ?? r.label)}</title></rect>`;
    }
  });

  // Fixed height like the column charts: it shrinks into a narrow card but
  // never blows its text up in a wide one.
  return `<svg viewBox="0 0 ${width} ${H2}" width="100%" height="${H2}" role="img" preserveAspectRatio="xMidYMin meet">${legend.svg}${grid}${bars}</svg>`;
}

// =========================================================================
// Box plot — how long each kind of stoppage actually takes.
// =========================================================================

/** One event on a box: its duration, and enough identity to name it when
 *  it turns out to be the outlier worth asking about. */
export interface BoxPoint {
  value: number;
  label: string;
}

export interface BoxSeries {
  label: string;
  color: string;
  points: BoxPoint[];
  /** Standard allowance, drawn as a dashed reference across the box.
   *  null where the floor has no standard (a breakdown has none). */
  std?: number | null;
}

/** Hour-friendly axis top. The shared niceCeil floors at 10, which would
 *  squash a 3-hour chart into the bottom third. */
function niceHours(n: number): number {
  if (n <= 0) return 1;
  for (const s of [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48]) {
    if (n <= s) return s;
  }
  return Math.ceil(n / 24) * 24;
}

const h1 = (v: number): string => `${v.toFixed(1)} h`;

/**
 * One box per category on a SHARED hours axis — the comparison is the
 * point: a die change costing eight times a colour change is the finding,
 * and scaling each box to its own range would hide exactly that. Small
 * categories stay legible via a minimum box height, the median printed
 * above each box, and each category's standard drawn where it has one.
 */
export function renderBoxPlotChart(series: BoxSeries[]): string {
  const PL = 44, PR = 14, PT = 26, PB = 46;
  const HB = 260;
  const n = Math.max(series.length, 1);
  // The viewBox scales to fit BOTH width and height, so its aspect ratio
  // decides how much of the card actually gets used: too narrow a box and
  // the fixed 260px height letterboxes the chart into the middle third.
  // ~160px a category matches the half-width KPI card's proportions.
  const width = Math.max(680, PL + PR + n * 160);
  const innerH = HB - PT - PB;
  const innerW = width - PL - PR;
  const slotW = innerW / n;
  const bw = Math.min(58, slotW * 0.5);

  const stats = series.map((s) => boxStats(s.points.map((p) => p.value)));
  const top = niceHours(
    Math.max(
      0.5,
      ...stats.map((st) => st?.max ?? 0),
      ...series.map((s) => s.std ?? 0),
    ),
  );
  const y = (v: number): number => PT + innerH - (Math.min(v, top) / top) * innerH;

  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const gy = PT + innerH - (g / 4) * innerH;
    grid += `<line x1="${PL}" y1="${gy.toFixed(1)}" x2="${(width - PR).toFixed(1)}" y2="${gy.toFixed(
      1,
    )}" stroke="#e2e8f0" stroke-width="1"/>`;
    grid += `<text x="${PL - 6}" y="${(gy + 3).toFixed(
      1,
    )}" font-size="10" fill="#64748b" text-anchor="end">${+((g / 4) * top).toFixed(1)}</text>`;
  }
  grid += `<text x="10" y="${PT - 12}" font-size="10" fill="#64748b">hours</text>`;

  let body = '';
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    const st = stats[i];
    const cx = PL + i * slotW + slotW / 2;
    const x = cx - bw / 2;

    if (!st) {
      body += `<text x="${cx.toFixed(1)}" y="${(PT + innerH / 2).toFixed(
        1,
      )}" font-size="11" fill="#94a3b8" text-anchor="middle">no events</text>`;
      body += `<text x="${cx.toFixed(1)}" y="${HB - 26}" font-size="11" fill="#475569" text-anchor="middle">${escAttr(
        s.label,
      )}</text>`;
      continue;
    }

    const yq1 = y(st.q1);
    const yq3 = y(st.q3);
    // A category where every event took the same time has a zero-height
    // box; draw it as a 3px bar so it reads as "no spread", not "absent".
    const boxH = Math.max(3, yq1 - yq3);
    const yBox = Math.min(yq3, yq1 - boxH);

    const tip = [
      `${s.label} — ${st.n} event${st.n === 1 ? '' : 's'}`,
      `median ${h1(st.median)} · mean ${h1(st.mean)}`,
      `middle half ${h1(st.q1)} – ${h1(st.q3)}`,
      `range ${h1(st.min)} – ${h1(st.max)}`,
      s.std != null ? `standard ${h1(s.std)}` : '',
      st.outliers.length ? `${st.outliers.length} beyond 1.5×IQR` : '',
    ]
      .filter(Boolean)
      .join('\n');

    body += `<g><title>${escAttr(tip)}</title>`;
    // whisker spine + caps
    body += `<line x1="${cx.toFixed(1)}" y1="${y(st.upperWhisker).toFixed(1)}" x2="${cx.toFixed(
      1,
    )}" y2="${y(st.lowerWhisker).toFixed(1)}" stroke="${s.color}" stroke-width="1.5"/>`;
    for (const w of [st.upperWhisker, st.lowerWhisker]) {
      body += `<line x1="${(cx - bw / 4).toFixed(1)}" y1="${y(w).toFixed(1)}" x2="${(
        cx + bw / 4
      ).toFixed(1)}" y2="${y(w).toFixed(1)}" stroke="${s.color}" stroke-width="1.5"/>`;
    }
    body += `<rect x="${x.toFixed(1)}" y="${yBox.toFixed(1)}" width="${bw.toFixed(
      1,
    )}" height="${boxH.toFixed(1)}" fill="${s.color}" fill-opacity="0.28" stroke="${
      s.color
    }" stroke-width="1.5" rx="2"/>`;
    body += `<line x1="${x.toFixed(1)}" y1="${y(st.median).toFixed(1)}" x2="${(x + bw).toFixed(
      1,
    )}" y2="${y(st.median).toFixed(1)}" stroke="${s.color}" stroke-width="3"/>`;
    body += `</g>`;

    // Standard allowance — the line the box is meant to sit under.
    if (s.std != null && s.std > 0) {
      const ys = y(s.std);
      body += `<g><title>${escAttr(`${s.label} standard ${h1(s.std)}`)}</title>`;
      body += `<line x1="${(cx - bw / 2 - 8).toFixed(1)}" y1="${ys.toFixed(1)}" x2="${(
        cx +
        bw / 2 +
        8
      ).toFixed(
        1,
      )}" y2="${ys.toFixed(1)}" stroke="#1e293b" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      body += `<text x="${(cx + bw / 2 + 10).toFixed(1)}" y="${(ys + 3).toFixed(
        1,
      )}" font-size="9" fill="#1e293b">std</text></g>`;
    }

    // Outliers, each named — this is the actionable end of the chart.
    const byValue = new Map<number, string[]>();
    for (const p of s.points) {
      if (!st.outliers.includes(p.value)) continue;
      byValue.set(p.value, [...(byValue.get(p.value) ?? []), p.label]);
    }
    for (const [value, labels] of byValue) {
      body += `<g><title>${escAttr(`${h1(value)} — ${labels.join(', ')}`)}</title><circle cx="${cx.toFixed(
        1,
      )}" cy="${y(value).toFixed(1)}" r="3" fill="#fff" stroke="${
        s.color
      }" stroke-width="1.5"/></g>`;
    }

    body += `<text x="${cx.toFixed(1)}" y="${Math.max(PT + 9, y(st.upperWhisker) - 6).toFixed(
      1,
    )}" font-size="10" font-weight="700" fill="#1e293b" text-anchor="middle">${st.median.toFixed(
      1,
    )}</text>`;
    body += `<text x="${cx.toFixed(1)}" y="${HB - 26}" font-size="11" fill="#475569" text-anchor="middle">${escAttr(
      s.label,
    )}</text>`;
    body += `<text x="${cx.toFixed(1)}" y="${HB - 13}" font-size="10" fill="#94a3b8" text-anchor="middle">n=${
      st.n
    }</text>`;
  }

  return `<svg viewBox="0 0 ${width} ${HB}" width="100%" height="${HB}" role="img" preserveAspectRatio="xMidYMid meet">${grid}${body}</svg>`;
}

// =========================================================================
// Machine Utilization by month — one press per chart (supervisor KPI).
// =========================================================================

export interface UtilizationBar {
  /** `YYYY-MM`, or 'YTD' for the year to date. */
  month: string;
  runHours: number;
  availableHours: number;
  /** Open weekdays × 24 h, and shifts worked on closed days × 8 h. */
  weekdayHours?: number;
  closedShiftHours?: number;
  pct: number | null;
  /** The month under way: its figure is the month so far. */
  partial?: boolean;
  /** A month before MES recorded in full: no figure. */
  beforeMes?: boolean;
  /** YTD only: the first and last month it covers. */
  fromMonth?: string | null;
  toMonth?: string | null;
}

/** Width drawn at before the card is measured; the height is fixed. */
const UTIL_W = 460;
const UTIL_H = 220;

const utilMonthShort = (m: string): string =>
  new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString('en-AU', { month: 'short' });
/** "Sep 2026". */
export const utilMonthName = (m: string): string => `${utilMonthShort(m)} ${m.slice(0, 4)}`;

interface UtilColumn {
  label: string;
  /** The hover's first line. */
  heading: string;
  bar: UtilizationBar;
  /** YTD / Total: drawn darker, set off from the rest by a rule. */
  summary?: boolean;
  /** Another column is picked: this one is drawn faint. */
  dim?: boolean;
  picked?: boolean;
  /** Clickable: the value its data-util-machine carries. */
  pick?: string;
}

function utilTip(c: UtilColumn): string {
  const b = c.bar;
  if (b.beforeMes) return `${c.heading}\nMES was not yet recording in full: no figure`;
  if (b.pct == null && !b.availableHours) return `${c.heading}\nNo available hours yet`;
  return [
    c.heading,
    `Running (R) ${b.runHours.toFixed(1)} h`,
    `Available ${b.availableHours} h`,
    b.weekdayHours != null ? `  open weekdays × 24 h: ${b.weekdayHours} h` : '',
    b.closedShiftHours ? `  shifts worked on weekends / holidays / RDOs × 8 h: ${b.closedShiftHours} h` : '',
    `Utilization ${b.pct == null ? '—' : `${b.pct.toFixed(1)}%`}`,
    c.pick == null
      ? ''
      : c.summary || c.picked
        ? 'Click: every press by month'
        : `Click: ${c.label} by month`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Utilization columns, % on the axis, the first one a summary (YTD or Total)
 * drawn darker and set off by a rule. The axis runs to 100%, or past it if a
 * bar does; the 100% line is dashed.
 */
function renderUtilColumns(cols: UtilColumn[], ariaLabel: string, width = UTIL_W): string {
  // Drawn at the card's own width in CSS pixels and a fixed height — never
  // scaled to fit — so its text is the size of every other chart's on the
  // page whatever the window's width.
  const W = Math.max(280, Math.round(width));
  const padL = 40;
  const padR = 10;
  const padT = 18;
  const padB = 28;
  const innerW = W - padL - padR;
  const innerH = UTIL_H - padT - padB;
  const top = Math.max(100, Math.ceil(Math.max(0, ...cols.map((c) => c.bar.pct ?? 0)) / 25) * 25);
  const y = (pct: number): number => padT + innerH - (pct / top) * innerH;
  const n = Math.max(1, cols.length);
  const slot = innerW / n;
  const bw = Math.min(48, slot * 0.6);
  let grid = '';
  for (let v = 0; v <= top; v += top > 200 ? 100 : top > 100 ? 50 : 25) {
    grid += `<line x1="${padL}" y1="${y(v).toFixed(1)}" x2="${W - padR}" y2="${y(v).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
    grid += `<text x="${padL - 6}" y="${(y(v) + 3).toFixed(1)}" font-size="10" fill="#64748b" text-anchor="end">${v}%</text>`;
  }
  grid += `<line x1="${padL}" y1="${y(100).toFixed(1)}" x2="${W - padR}" y2="${y(100).toFixed(1)}" stroke="#64748b" stroke-dasharray="4 3"/>`;
  let marks = '';
  cols.forEach((c, i) => {
    const b = c.bar;
    const cx = padL + i * slot + slot / 2;
    if (c.summary && i + 1 < cols.length) {
      const x = padL + (i + 1) * slot;
      marks += `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + innerH}" stroke="#94a3b8"/>`;
    }
    const op = c.dim ? 0.3 : b.partial ? 0.55 : 1;
    if (b.pct != null && b.pct > 0) {
      const h = (b.pct / top) * innerH;
      marks += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y(b.pct).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${c.summary ? '#075985' : '#0284c7'}"${op < 1 ? ` fill-opacity="${op}"` : ''}${c.picked ? ' stroke="#0f172a" stroke-width="1.5"' : ''}/>`;
      marks += `<text x="${cx.toFixed(1)}" y="${(y(b.pct) - 4).toFixed(1)}" font-size="11" fill="#1e293b" text-anchor="middle" font-weight="700"${c.dim ? ' fill-opacity="0.45"' : ''}>${Math.round(b.pct)}</text>`;
    }
    const labelFill = b.beforeMes ? '#cbd5e1' : c.summary ? '#075985' : c.picked ? '#0f172a' : '#475569';
    const bold = c.summary || c.picked;
    marks += `<text x="${cx.toFixed(1)}" y="${UTIL_H - 10}" font-size="11" fill="${labelFill}" text-anchor="middle"${bold ? ' font-weight="700"' : ''}>${escAttr(c.label)}</text>`;
    // The whole column carries the hover (and the click), so a short or
    // empty bar has one too.
    const hit =
      c.pick != null
        ? ` class="util-hit" data-util-machine="${escAttr(c.pick)}" role="button" tabindex="0" aria-pressed="${!!c.picked}" style="cursor:pointer"`
        : '';
    marks += `<rect x="${(cx - slot / 2).toFixed(1)}" y="${padT}" width="${slot.toFixed(1)}" height="${innerH + padB}" fill="transparent"${hit}><title>${escAttr(utilTip(c))}</title></rect>`;
  });
  return `<svg width="${W}" height="${UTIL_H}" viewBox="0 0 ${W} ${UTIL_H}" role="img" aria-label="${escAttr(ariaLabel)}">${grid}${marks}</svg>`;
}

/**
 * A press's (or every press's) Utilization, a bar a month, with its 'YTD'
 * bar first. A month before MES recorded in full, or still to come, has no
 * bar.
 */
export function renderUtilizationChart(bars: UtilizationBar[], width?: number): string {
  return renderUtilColumns(
    bars.map((b) => {
      const ytd = b.month === 'YTD';
      const span = b.fromMonth && b.toMonth ? ` (${utilMonthName(b.fromMonth)} → ${utilMonthName(b.toMonth)})` : '';
      return {
        label: ytd ? 'YTD' : utilMonthShort(b.month),
        heading: ytd ? `Financial year to date${span}` : `${utilMonthName(b.month)}${b.partial ? ' (so far)' : ''}`,
        bar: b,
        summary: ytd,
      };
    }),
    'Utilization by month',
    width,
  );
}

/**
 * Every press's Utilization over one period (a month, or the year to date),
 * a bar a press, with the presses' Total first. Clicking a press picks it
 * (data-util-machine); clicking it again, or the Total, picks every press.
 */
export function renderUtilizationByMachineChart(
  items: ReadonlyArray<{ machineCode: string; bar: UtilizationBar; total?: boolean }>,
  picked: string,
  period: string,
  width?: number,
): string {
  return renderUtilColumns(
    items.map((it) => ({
      label: it.machineCode,
      heading: `${it.total ? 'Every press' : it.machineCode} · ${period}`,
      bar: it.bar,
      summary: it.total,
      picked: !it.total && it.machineCode === picked,
      dim: !!picked && !it.total && it.machineCode !== picked,
      pick: it.total ? '' : it.machineCode === picked ? '' : it.machineCode,
    })),
    'Utilization by machine',
    width,
  );
}

// =========================================================================
// Efficiency trend — one line per series over a few weeks (KPIs · Assembly).
// Left y-axis in percent, a dashed target, a legend, and each line's name at
// its last point so identity never rests on colour alone. Optional stacked
// hour bars behind the lines, on a right y-axis in hours.
// =========================================================================

/** Categorical order for series that are entities (lines, people): fixed, never cycled. */
export const SERIES_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];

export interface TrendSeries {
  name: string;
  color: string;
  values: (number | null)[];
  /** A reference series (the floor beside one person): thinner, dashed. */
  reference?: boolean;
  /** What each point is made of, for the tooltip (e.g. `312 / 380 h`). */
  details?: (string | null)[];
  /** Points drawn hollow: a figure resting on an estimate. */
  hollow?: boolean[];
  /** Drawn heavier than the others (the Total over the lines). */
  bold?: boolean;
  /**
   * The figure named at its right end: the whole range's (e.g. Std h over
   * hours across every point), placed at that height on the left axis.
   * Without it, the last point's value, beside the last point.
   */
  endValue?: number | null;
}

/** One layer of the stacked hour bars (right axis): hours per point. */
export interface TrendBarLayer {
  name: string;
  color: string;
  values: number[];
}

/** The smallest of 1, 2, 2.5, 5 × 10ⁿ that is at least `x`. */
export function niceStep(x: number): number {
  if (!(x > 0)) return 1;
  const e = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * e >= x - 1e-9) return m * e;
  return 10 * e;
}

export interface TrendGeometry {
  svg: string;
  /** x of each week, for the hover guide. */
  xs: number[];
  top: number;
  bottom: number;
}

/**
 * The efficiency trend, drawn at exactly `width` × `height` CSS pixels — no
 * viewBox scaling, so its text is the size the page says, the same as the
 * table beside it. The legend is the caller's (HTML, in the page's font).
 */
export function renderEfficiencyTrend(
  labels: string[],
  series: TrendSeries[],
  target: number,
  size: { width: number; height: number },
  bars: TrendBarLayer[] = [],
  /** A heading over the end labels (e.g. the range they cover). */
  endTitle = '',
): TrendGeometry {
  const width = Math.max(320, Math.round(size.width));
  const height = Math.max(150, Math.round(size.height));
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const ranged = series.flatMap((s) => (typeof s.endValue === 'number' ? [s.endValue] : []));
  const lastOf = (s: TrendSeries): number => s.values.reduce<number>((at, v, i) => (v === null ? at : i), -1);
  // A long name is shortened so its figure always shows; hovering gives it whole.
  const END_CHARS = 24;
  const fullEnd = (s: TrendSeries): string => {
    if (s.endValue !== undefined) return s.endValue === null ? '' : `${s.name} ${s.endValue}%`;
    const i = lastOf(s);
    return i < 0 ? '' : `${s.name} ${s.values[i]}%`;
  };
  const endText = (s: TrendSeries): string => {
    const text = fullEnd(s);
    if (text.length <= END_CHARS) return text;
    const figure = text.slice(s.name.length);
    return `${s.name.slice(0, Math.max(4, END_CHARS - figure.length - 1)).trimEnd()}…${figure}`;
  };
  const stackOf = (i: number): number => bars.reduce((t, b) => t + Math.max(0, b.values[i] ?? 0), 0);
  const maxStack = Math.max(0, ...labels.map((_, i) => stackOf(i)));
  const hasBars = maxStack > 0;
  // Right axis: hour labels sit just outside the plot, the line names after them.
  const AXIS_R = hasBars ? 44 : 0;
  const PL = 46;
  const PR = AXIS_R + Math.min(190, 26 + Math.max(endTitle.length, ...series.map((s) => endText(s).length)) * 7);
  const PT = 12;
  const PB = 30;
  const innerW = width - PL - PR;
  const innerH = height - PT - PB;
  const top = Math.max(150, Math.ceil(Math.max(target, ...all, ...ranged) / 50) * 50);
  const step = innerH / (top / 25) >= 28 ? 25 : 50;
  const n = Math.max(labels.length, 1);
  // With bars every point is the middle of its own band, so the first and
  // last bars are not cut in half by the plot's edges.
  const xOf = (i: number): number =>
    hasBars ? PL + ((i + 0.5) / n) * innerW : PL + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const yOf = (v: number): number => PT + innerH - (v / top) * innerH;
  const f = (v: number): string => v.toFixed(1);
  // The right axis shares the left axis's grid lines: same number of steps.
  const ticks = Math.round(top / step);
  const hStep = hasBars ? niceStep(maxStack / ticks) : 1;
  const hTop = hStep * ticks;
  const yOfH = (v: number): number => PT + innerH - (v / hTop) * innerH;
  const hText = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  let grid = '';
  for (let k = 0; k <= ticks; k++) {
    const v = k * step;
    grid +=
      `<line x1="${PL}" x2="${PL + innerW}" y1="${f(yOf(v))}" y2="${f(yOf(v))}" stroke="${v === 0 ? '#cbd5e1' : '#eef2f6'}" stroke-width="1"/>` +
      `<text x="${PL - 8}" y="${f(yOf(v) + 4)}" font-size="12" text-anchor="end" fill="#64748b">${v}%</text>` +
      (hasBars
        ? `<text x="${PL + innerW + 6}" y="${f(yOf(v) + 4)}" font-size="12" text-anchor="start" fill="#64748b">${hText(k * hStep)} h</text>`
        : '');
  }
  // Stacked hours, one band per point, in the layers' order from the bottom.
  const bw = Math.max(2, Math.min(34, (innerW / n) * 0.62));
  let barRects = '';
  if (hasBars) {
    labels.forEach((_, i) => {
      let base = 0;
      for (const b of bars) {
        const v = Math.max(0, b.values[i] ?? 0);
        if (!v) continue;
        const y1 = yOfH(base + v);
        const y0 = yOfH(base);
        barRects += `<rect x="${f(xOf(i) - bw / 2)}" y="${f(y1)}" width="${f(bw)}" height="${f(Math.max(0.5, y0 - y1))}" fill="${b.color}" fill-opacity="0.32" stroke="${b.color}" stroke-opacity="0.55" stroke-width="0.75"><title>${escAttr(`${b.name}: ${hText(Math.round(v * 10) / 10)} h`)}</title></rect>`;
        base += v;
      }
    });
  }
  const targetLine =
    `<line x1="${PL}" x2="${PL + innerW}" y1="${f(yOf(target))}" y2="${f(yOf(target))}" stroke="#15803d" stroke-width="1" stroke-dasharray="5 4" opacity="0.7"/>` +
    `<text x="${PL + 6}" y="${f(yOf(target) - 5)}" font-size="12" fill="#15803d">Target ${target}%</text>`;
  // As many week labels as fit, counted back from the last week so the
  // latest is always named; a long range keeps every point, not every label.
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(innerW / 78))));
  const xLabels = labels
    .map((l, i) =>
      (n - 1 - i) % every === 0
        ? `<text x="${f(xOf(i))}" y="${height - 9}" font-size="12" text-anchor="middle" fill="#64748b">${escAttr(l)}</text>`
        : '',
    )
    .join('');
  const ends: Array<{ y: number; text: string; full: string; color: string; bold: boolean }> = [];
  const lines = series
    .map((s) => {
      let path = '';
      let pen = false;
      s.values.forEach((v, i) => {
        if (v === null) { pen = false; return; }
        path += `${pen ? 'L' : 'M'}${f(xOf(i))},${f(yOf(v))}`;
        pen = true;
      });
      const r = (s.reference ? 3 : 4) * (n > 26 ? 0.6 : n > 13 ? 0.8 : 1);
      const dots = s.values
        .map((v, i) => (v === null
            ? ''
            : s.hollow?.[i]
              ? `<circle cx="${f(xOf(i))}" cy="${f(yOf(v))}" r="${r}" fill="#fff" stroke="${s.color}" stroke-width="1.75"/>`
              : `<circle cx="${f(xOf(i))}" cy="${f(yOf(v))}" r="${r}" fill="${s.color}" stroke="#fff" stroke-width="${n > 26 ? 1 : 2}"/>`))
        .join('');
      const i = lastOf(s);
      if (s.endValue !== undefined) {
        if (s.endValue !== null) ends.push({ y: yOf(s.endValue), text: endText(s), full: fullEnd(s), color: s.color, bold: !!s.bold });
      } else if (i >= 0) ends.push({ y: yOf(s.values[i]!), text: endText(s), full: fullEnd(s), color: s.color, bold: !!s.bold });
      return `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="${s.reference ? 1.5 : s.bold ? 3 : 2}"${
        s.reference ? ' stroke-dasharray="6 4"' : ''
      } stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    })
    .join('');
  // Each line's name and last value at its end, nudged apart so two lines
  // ending close together don't overprint.
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15);
  const overflow = ends.length ? ends[ends.length - 1].y - (PT + innerH) : 0;
  if (overflow > 0) for (const e of ends) e.y -= overflow;
  // Kept below the heading, when there is one.
  const floorY = endTitle ? PT + 18 : -Infinity;
  if (ends.length && ends[0].y < floorY) {
    const shift = floorY - ends[0].y;
    for (const e of ends) e.y += shift;
  }
  const xEnd = PL + innerW + AXIS_R + 10;
  const names =
    (endTitle && ends.length
      ? `<text x="${xEnd}" y="${f(PT + 4)}" font-size="11.5" fill="#64748b">${escAttr(endTitle)}</text>`
      : '') +
    ends
      .map(
        (e) =>
          `<g><title>${escAttr(e.full)}</title><circle cx="${xEnd + 4}" cy="${f(e.y)}" r="3.5" fill="${e.color}"/><text x="${xEnd + 12}" y="${f(e.y + 4)}" font-size="12.5" fill="#1e293b"${
            e.bold ? ' font-weight="700"' : ''
          }>${escAttr(e.text)}</text></g>`,
      )
      .join('');
  const empty = all.length === 0
    ? `<text x="${f(PL + innerW / 2)}" y="${f(PT + innerH / 2)}" font-size="13" text-anchor="middle" fill="#64748b">Nothing finished in this range</text>`
    : '';
  const guide = `<line class="trend-guide" x1="0" x2="0" y1="${PT}" y2="${PT + innerH}" stroke="#94a3b8" stroke-width="1" visibility="hidden"/>`;
  return {
    svg: `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Efficiency${hasBars ? ' and hours' : ''}" font-family="inherit">${grid}${barRects}${targetLine}${xLabels}${guide}${lines}${names}${empty}</svg>`,
    xs: labels.map((_, i) => xOf(i)),
    top: PT,
    bottom: PT + innerH,
  };
}
