// KPI page, supervisor only: what each operator made, and the stoppages on
// their watch that ran past the floor's limits. The numbers come from
// core/operator-perf; this draws them in the page's own chart and table
// language — the same cards, axes and legend as the charts above, and the
// same header bar, row height and colour verdicts as the machine table.

import type { KpiThresholds } from '../core/kpi-thresholds';
import { aggregate, type Kpi } from '../core/metrics';
import {
  STOP_KINDS,
  STOP_LIMIT_HRS,
  operatorPerformance,
  outputByTime,
  type OperatorPerf,
  type OperatorStop,
  type StopKind,
} from '../core/operator-perf';
import { yieldPctOf } from '../core/impw';
import type { ProductionRecord } from '../types';
import { renderStackedBarsH, renderStackedLineChart, type BarRow, type StackBucket } from './charts';
import { escapeHtml } from './modal';
import { foldNote } from './kpi-fold';

export interface OperatorView {
  /** Every signed-off record in the window, before the machine filter. */
  records: ProductionRecord[];
  ctByJob?: ReadonlyMap<string, number>;
  /** Machines whose stoppages are judged against the limits. */
  stopsOn: (machineCode: string) => boolean;
  /** Machines the section is narrowed to; empty means every machine. */
  machines: Set<string>;
  /** Derived from `records` and `machines` by applyMachineFilter. */
  perf: OperatorPerf[];
  /** Weekly bars instead of daily — the range runs past a month. */
  weekly: boolean;
  /** The injection presses in the page's order. A press keeps its colour on
   *  every operator's chart, and stacks in this order. */
  machineOrder: string[];
  thresholds: KpiThresholds;
  /** The operator the output chart draws; '' picks the top producer. */
  pick: string;
  /** Operators whose stoppage list is open under their row. */
  open: Set<string>;
  /** Everything in the slice, for the TOTAL rows. Derived like `perf`. */
  total: Kpi | null;
  /** Row to bring into view after the next render (a bar was clicked). */
  scrollTo?: string;
  /** How the operator rows are ordered — both tables alike, set by clicking
   *  a column head of the output table. Unset: by output, most first. */
  sort?: { key: OperatorSortKey; dir: 1 | -1 };
}

/** The output table's columns, each of which sorts the operators. */
export type OperatorSortKey = 'operator' | 'shifts' | 'machines' | 'runHrs' | 'output' | 'scrap' | 'yield' | 'efficiency';

/**
 * One colour per press, by its place in the page's press order — the
 * validated categorical order, so presses that stack next to each other
 * stay apart for colour-blind readers too. The ninth is navy, checked
 * against its neighbours. Hot stamp, and anything past the ninth press,
 * is slate: a different process, not another hue to learn.
 */
const PRESS_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948', '#1e3a8a'];
const NEUTRAL = '#64748b';
const YIELD_INK = '#0f172a';
/** Startup blue; the two setups in the Setup h amber family; breakdown in
 *  the Down h red — the colours the hours chart above already taught. */
const STOP_COLORS: Record<StopKind, string> = {
  startup: '#2a78d6',
  die: '#c2410c',
  change: '#f59e0b',
  breakdown: '#dc2626',
};
const STOP_SHORT: Record<StopKind, string> = {
  startup: 'Startup > 1 h',
  die: 'Die setup > 4 h',
  change: 'Insert / colour > 0.5 h',
  breakdown: 'Breakdown',
};
const STOP_WHAT: Record<string, string> = {
  S: 'Startup',
  D: 'Die setup',
  C: 'Colour change',
  I: 'Insert change',
  B: 'Breakdown',
};
const CHART_OPERATORS = 15;

const nameOf = (op: string): string => op || 'Not recorded';
const hrs = (v: number): string => (v ? v.toFixed(1) : '—');
const verdict = (v: number | null, green: number, amber: number): string =>
  v == null ? '' : v >= green ? 'green' : v >= amber ? 'amber' : 'red';
const when = (shiftId: string): string => {
  const [y, m, d, shift] = [shiftId.slice(0, 4), shiftId.slice(5, 7), shiftId.slice(8, 10), shiftId.slice(11)];
  return `${d}/${m}/${y.slice(2)} ${shift}`;
};
const flaggedTotal = (p: OperatorPerf): number => STOP_KINDS.reduce((n, k) => n + p.tally[k].flagged, 0);
const yieldOf = (good: number, reject: number): number | null => (good + reject > 0 ? yieldPctOf(good, reject) : null);
/** One decimal always, so 98.0% does not sit under 98.4% as "98%". */
const pct = (v: number | null): string => (v == null ? '—' : `${v.toFixed(1)}%`);

/** A press's colour by its place in the injection presses' order. */
export function pressColorOf(order: readonly string[], mc: string): string {
  const i = order.indexOf(mc);
  return i >= 0 && i < PRESS_COLORS.length ? PRESS_COLORS[i] : NEUTRAL;
}
function pressColor(v: OperatorView, mc: string): string {
  return pressColorOf(v.machineOrder, mc);
}
const pressRank = (v: OperatorView, mc: string): number => {
  const i = v.machineOrder.indexOf(mc);
  return i < 0 ? v.machineOrder.length : i;
};

export const pickedOperator = (v: OperatorView): OperatorPerf | undefined => {
  const named = v.perf.filter((p) => p.operator);
  return (
    v.perf.find((p) => p.operator === v.pick) ??
    [...named].sort((a, b) => b.kpi.output - a.kpi.output)[0] ??
    v.perf[0]
  );
};

/** The machines with signed-off work in the window, in the page's order. */
const machinesIn = (v: OperatorView): string[] =>
  [...new Set(v.records.map((r) => r.machineCode))].sort((a, b) => pressRank(v, a) - pressRank(v, b) || a.localeCompare(b));

/**
 * The machine pick after a chip is pressed. From All, a machine narrows
 * the section to it; after that each press adds or takes one away. '' is
 * All, and so is every machine picked or the last one taken away.
 */
export function nextMachinePick(picked: ReadonlySet<string>, mc: string, present: readonly string[]): Set<string> {
  if (!mc) return new Set();
  const next = new Set(picked);
  if (next.has(mc)) next.delete(mc);
  else next.add(mc);
  return present.every((m) => next.has(m)) ? new Set() : next;
}

/**
 * Operators and TOTAL over the picked machines. Every stoppage and every
 * operator's order belongs to one machine, so narrowing the records gives
 * the same figures as the whole floor's, restricted to those machines. A
 * machine with no signed-off work in the window drops out of the pick.
 */
export function applyMachineFilter(v: OperatorView): void {
  const present = new Set(v.records.map((r) => r.machineCode));
  for (const mc of v.machines) if (!present.has(mc)) v.machines.delete(mc);
  const recs = v.machines.size ? v.records.filter((r) => v.machines.has(r.machineCode)) : v.records;
  v.perf = operatorPerformance(recs, v.ctByJob, v.stopsOn);
  v.total = recs.length ? aggregate(recs, v.ctByJob) : null;
}

const SORT_VALUE: Record<OperatorSortKey, (p: OperatorPerf) => number | string | null> = {
  operator: (p) => nameOf(p.operator),
  shifts: (p) => p.kpi.shifts,
  machines: (p) => p.machines.length,
  runHrs: (p) => p.kpi.runHrs,
  output: (p) => p.kpi.output,
  scrap: (p) => p.kpi.scrap,
  yield: (p) => yieldOf(p.kpi.output, p.kpi.scrap),
  efficiency: (p) => p.kpi.efficiency,
};
const DEFAULT_SORT = { key: 'output' as OperatorSortKey, dir: -1 as const };

/**
 * The operators in the order both tables list them: the column picked on
 * the output table, either way round, by name between equals. "Not
 * recorded" stays last, and so does a row with no figure for the column.
 */
export function sortedOperators(v: OperatorView): OperatorPerf[] {
  const { key, dir } = v.sort ?? DEFAULT_SORT;
  const val = SORT_VALUE[key];
  return [...v.perf].sort((a, b) => {
    if (!a.operator !== !b.operator) return !a.operator ? 1 : -1;
    const x = val(a);
    const y = val(b);
    if (x == null || y == null) {
      if (x != null) return -1;
      if (y != null) return 1;
    } else {
      const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
      if (c) return c * dir;
    }
    return nameOf(a.operator).localeCompare(nameOf(b.operator));
  });
}

/** The sort after a column head is clicked: the same column turns round; a
 *  new one starts A → Z for names, most first for figures. */
export function nextOperatorSort(current: OperatorView['sort'], key: OperatorSortKey): { key: OperatorSortKey; dir: 1 | -1 } {
  const now = current ?? DEFAULT_SORT;
  if (now.key === key) return { key, dir: now.dir === 1 ? -1 : 1 };
  return { key, dir: key === 'operator' ? 1 : -1 };
}
const byStoppages = (a: OperatorPerf, b: OperatorPerf): number =>
  flaggedTotal(b) - flaggedTotal(a) || b.hoursOver - a.hoursOver || nameOf(a.operator).localeCompare(nameOf(b.operator));

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

function outputChart(v: OperatorView, p: OperatorPerf | undefined): string {
  const options = sortedOperators(v)
    .map(
      (o) =>
        `<option value="${escapeHtml(o.operator)}"${o === p ? ' selected' : ''}>${escapeHtml(nameOf(o.operator))}</option>`,
    )
    .join('');
  const head = `<div class="kpi-chart-head">
      <h4>Operator output by machine (stacked) vs Yield — by ${v.weekly ? 'week' : 'day'} 🔒</h4>
      <label class="kpi-ops-pick">Operator <select data-op-select>${options}</select></label>
    </div>`;
  if (!p) return `<div class="kpi-chart">${head}</div>`;

  const buckets = outputByTime(p.records, v.weekly);
  const presses = [...new Set(buckets.flatMap((b) => [...b.byMachine.keys()]))].sort(
    (a, b) => pressRank(v, a) - pressRank(v, b) || a.localeCompare(b),
  );
  const yields = buckets
    .map((b) => {
      let good = 0;
      let reject = 0;
      for (const m of b.byMachine.values()) {
        good += m.good;
        reject += m.reject;
      }
      return yieldOf(good, reject);
    });
  const lowest = Math.min(100, ...yields.filter((y): y is number => y != null));
  // The axis starts just below the worst point, so a 97–99% line has room
  // to move instead of running flat along the top of a 0–100 axis. Spans
  // that split into four whole-number ticks: 92, 94, 96, 98, 100.
  const span = [4, 8, 12, 20, 40, 60, 100].find((d) => 100 - d <= lowest - 1) ?? 100;
  const floor = 100 - span;
  const data: StackBucket[] = buckets.map((b, i) => {
    const label = v.weekly ? `wk ${b.key.slice(5)}` : b.key.slice(5);
    const parts = presses
      .filter((mc) => b.byMachine.has(mc))
      .map((mc) => `${mc} ${b.byMachine.get(mc)!.good}`);
    const good = presses.reduce((n, mc) => n + (b.byMachine.get(mc)?.good ?? 0), 0);
    return {
      label,
      segments: presses.map((mc) => b.byMachine.get(mc)?.good ?? 0),
      overlay: yields[i],
      title: `${label} · ${good} good (${parts.join(' · ')})${yields[i] != null ? ` · yield ${yields[i]}%` : ''}`,
    };
  });
  const body = data.length
    ? renderStackedLineChart(data, {
        segmentColors: presses.map((mc) => pressColor(v, mc)),
        segmentLabels: presses,
        overlayLabel: 'Yield %',
        overlayColor: YIELD_INK,
        overlayAsPercent: true,
        overlayFloor: floor,
        labelSegments: true,
        segmentLabelColor: 'auto',
        labelTotals: true,
        segmentGap: true,
      })
    : '<div class="kpi-ops-empty">No pieces counted on their orders in this range.</div>';
  return `<div class="kpi-chart">
    ${head}
    ${body}
    <div class="kpi-chart-note">Good pieces on the orders ${escapeHtml(nameOf(p.operator))} is named on, by machine${
      floor > 0 ? `; Yield axis from ${floor}%` : ''
    }. Pick an operator here or in the table below.</div>
  </div>`;
}

function stoppageChart(v: OperatorView): string {
  const ranked = v.perf.filter((p) => flaggedTotal(p) > 0).sort(byStoppages);
  const shown = ranked.slice(0, CHART_OPERATORS);
  const rows: BarRow[] = shown.map((p) => {
    const name = nameOf(p.operator);
    return {
      label: name.length > 24 ? `${name.slice(0, 23)}…` : name,
      segments: STOP_KINDS.map((k) => p.tally[k].flagged),
      end: `${p.hoursOver.toFixed(1)} h over`,
      clickKey: p.operator || ' ',
      title: `${name} — ${STOP_KINDS.filter((k) => p.tally[k].flagged)
        .map((k) => `${STOP_SHORT[k]}: ${p.tally[k].flagged}`)
        .join(' · ')} · ${p.hoursOver.toFixed(1)} h past the limits. Click to list them.`,
    };
  });
  return `<div class="kpi-chart">
    <div class="kpi-chart-head">
      <h4>Stoppages over the limit by operator (stacked)${ranked.length > CHART_OPERATORS ? ` — top ${CHART_OPERATORS}` : ''} 🔒</h4>
    </div>
    ${
      rows.length
        ? renderStackedBarsH(rows, {
            segmentColors: STOP_KINDS.map((k) => STOP_COLORS[k]),
            segmentLabels: STOP_KINDS.map((k) => STOP_SHORT[k]),
          })
        : '<div class="kpi-ops-empty">No stoppage over its limit in this range.</div>'
    }
    <div class="kpi-chart-note">Count of stoppages over their limit; the figure after each bar is the hours past the limits (every breakdown hour counts). Click an operator to list them.</div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** Fixed column widths in px; null takes what is left. Each table sits
 *  under its chart at half the page width, so they add up to 650 — what a
 *  1366 px screen gives each half (see .kpi-ops-grid). */
const colgroup = (widths: Array<number | null>): string =>
  `<colgroup>${widths.map((w) => (w == null ? '<col>' : `<col style="width:${w}px">`)).join('')}</colgroup>`;

/**
 * Every machine, as many as the cell has room for and "+n" for the rest:
 * the third and later chips carry the cell width they need to show
 * (data-k, see .kpi-ops-mcs), and there is one "+n" per width step. The
 * cell's title lists them all.
 */
function pressChips(v: OperatorView, machines: string[]): string {
  const sorted = [...machines].sort((a, b) => pressRank(v, a) - pressRank(v, b) || a.localeCompare(b));
  const chips = sorted
    .map(
      (mc, i) =>
        `<span class="kpi-ops-press"${i >= 2 ? ` data-k="${i + 1}"` : ''}><i style="background:${pressColor(v, mc)}"></i>${escapeHtml(mc)}</span>`,
    )
    .join('');
  let more = '';
  for (let k = 2; k < sorted.length; k++) more += `<span class="kpi-ops-more" data-k="${k}">+${sorted.length - k}</span>`;
  return `<div class="kpi-ops-mcs">${chips}${more}</div>`;
}

/** A column head of the output table that sorts by it. */
function sortHead(v: OperatorView, key: OperatorSortKey, label: string, num: boolean, title = ''): string {
  const { key: on, dir } = v.sort ?? DEFAULT_SORT;
  const active = on === key;
  const aria = active ? (dir === 1 ? 'ascending' : 'descending') : 'none';
  return `<th class="${num ? 'num ' : ''}kpi-ops-sort${active ? ' is-sorted' : ''}" data-op-sort="${key}" tabindex="0" aria-sort="${aria}" title="${escapeHtml(`${title ? `${title}. ` : ''}Sort both tables by ${label}`)}">${label}<span class="kpi-ops-sort-ind" aria-hidden="true">${active ? (dir === 1 ? '▲' : '▼') : '↕'}</span></th>`;
}

function outputTable(v: OperatorView, pick: OperatorPerf | undefined): string {
  const t = v.thresholds;
  const rows = sortedOperators(v)
    .map((p) => {
      const k = p.kpi;
      const y = yieldOf(k.output, k.scrap);
      const picked = p === pick;
      return `<tr class="${picked ? 'is-picked' : ''}" data-op-pick="${escapeHtml(p.operator)}" tabindex="0" aria-selected="${picked}" title="Chart ${escapeHtml(nameOf(p.operator))}">
        <th class="${p.operator ? '' : 'muted'}" title="${escapeHtml(nameOf(p.operator))}">${escapeHtml(nameOf(p.operator))}</th>
        <td class="num">${k.shifts}</td>
        <td class="kpi-ops-presses" title="${escapeHtml(p.machines.join(', '))}">${pressChips(v, p.machines)}</td>
        <td class="num">${hrs(k.runHrs)}</td>
        <td class="num strong">${k.output || '—'}</td>
        <td class="num ${k.scrap ? 'red' : ''}">${k.scrap || '—'}</td>
        <td class="num ${verdict(y, t.yieldGreen, t.yieldAmber)}">${pct(y)}</td>
        <td class="num ${verdict(k.efficiency, t.effGreen, t.effAmber)}">${k.efficiency == null ? '—' : `${k.efficiency}%`}</td>
      </tr>`;
    })
    .join('');
  const tot = v.total;
  const ty = tot ? yieldOf(tot.output, tot.scrap) : null;
  const allPresses = [...new Set(v.perf.flatMap((p) => p.machines))];
  const foot = tot
    ? `<tfoot><tr class="kpi-ops-total">
        <th>TOTAL</th>
        <td class="num">${v.perf.reduce((n, p) => n + p.kpi.shifts, 0)}</td>
        <td class="muted">${allPresses.length} machine${allPresses.length === 1 ? '' : 's'}</td>
        <td class="num">${hrs(tot.runHrs)}</td>
        <td class="num">${tot.output || '—'}</td>
        <td class="num ${tot.scrap ? 'red' : ''}">${tot.scrap || '—'}</td>
        <td class="num ${verdict(ty, t.yieldGreen, t.yieldAmber)}">${pct(ty)}</td>
        <td class="num ${verdict(tot.efficiency, t.effGreen, t.effAmber)}">${tot.efficiency == null ? '—' : `${tot.efficiency}%`}</td>
      </tr></tfoot>`
    : '';
  return `<div class="kpi-ops-block">
    <div class="kpi-ops-caption"><h4>Operator output &amp; yield 🔒</h4><span>Click a row to chart that operator · a column head to sort both tables</span></div>
    <div class="kpi-ops-wrap">
      <table class="kpi-ops-table kpi-ops-output">
        ${colgroup([150, 56, null, 58, 64, 60, 58, 64])}
        <thead><tr>
          ${sortHead(v, 'operator', 'Operator', false)}
          ${sortHead(v, 'shifts', 'Shifts', true, 'Shifts they are named on')}
          ${sortHead(v, 'machines', 'Machines', false, 'How many machines')}
          ${sortHead(v, 'runHrs', 'Run h', true)}
          ${sortHead(v, 'output', 'Output', true)}
          ${sortHead(v, 'scrap', 'Reject', true)}
          ${sortHead(v, 'yield', 'Yield', true)}
          ${sortHead(v, 'efficiency', 'Effic.', true, 'Efficiency: standard hours of the output ÷ run hours, as in the machine table')}
        </tr></thead>
        <tbody>${rows}</tbody>
        ${foot}
      </table>
    </div>
    <div class="kpi-chart-note">An order's operator is the one named on its sheet for that shift; every hour and piece of that order on that shift is theirs. Shifts counts each operator's own shifts, so the total is operator-shifts. Signed-off shifts only.</div>
  </div>`;
}

function stopDetail(p: OperatorPerf): string {
  const flagged = p.stops.filter((s) => s.flagged);
  if (!flagged.length) {
    return '<tr class="kpi-ops-detail"><td colspan="10"><span class="muted">Nothing over its limit and no breakdowns.</span></td></tr>';
  }
  const row = (s: OperatorStop): string => {
    const limit = s.kind === 'breakdown' ? null : STOP_LIMIT_HRS[s.kind];
    return `<tr>
      <td>${escapeHtml(when(s.shiftId))}</td>
      <td>${escapeHtml(s.machineCode)}</td>
      <td>${escapeHtml(s.jobNumber || '—')}</td>
      <td><i class="kpi-ops-sw" style="background:${STOP_COLORS[s.kind]}"></i>${STOP_WHAT[s.code] ?? s.code}</td>
      <td class="num">${s.hours.toFixed(1)}</td>
      <td class="num">${limit == null ? '—' : limit}</td>
      <td class="num red">${limit == null ? s.hours.toFixed(1) : `+${(s.hours - limit).toFixed(1)}`}</td>
    </tr>`;
  };
  return `<tr class="kpi-ops-detail"><td colspan="10">
    <table class="kpi-ops-stops">
      <thead><tr><th>Started</th><th>Machine</th><th>Order</th><th>Stoppage</th><th class="num">Hours</th><th class="num">Limit h</th><th class="num">Over h</th></tr></thead>
      <tbody>${flagged.map(row).join('')}</tbody>
    </table>
  </td></tr>`;
}

/** "2 / 5": over the limit, of all of that kind. The first of a column
 *  group carries the group's left rule. */
function flaggedCell(flagged: number, events: number, limit: number, first: boolean): string {
  const cls = `num${first ? ' kpi-ops-grp' : ''}`;
  if (!events) return `<td class="${cls} muted">—</td>`;
  const title = `${flagged} of ${events} over ${limit} h`;
  return flagged
    ? `<td class="${cls}" title="${title}"><b class="kpi-ops-over">${flagged}</b><span class="kpi-ops-of"> / ${events}</span></td>`
    : `<td class="${cls} kpi-ops-of" title="${title}">0 / ${events}</td>`;
}
const LIMITED = ['startup', 'die', 'change'] as const;

function stopsTable(v: OperatorView): string {
  // The output table's order, so an operator sits on the same line in both.
  const ranked = sortedOperators(v);
  const body = ranked
    .map((p) => {
      const open = v.open.has(p.operator);
      const k = p.kpi;
      const bd = p.tally.breakdown;
      return `<tr class="kpi-ops-row${open ? ' is-open' : ''}" data-op-open="${escapeHtml(p.operator)}" tabindex="0" aria-expanded="${open}" title="${open ? 'Hide' : 'List'} the stoppages over their limit">
        <th class="${p.operator ? '' : 'muted'}" title="${escapeHtml(nameOf(p.operator))}"><span class="kpi-ops-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>${escapeHtml(nameOf(p.operator))}</th>
        <td class="num kpi-ops-grp" title="Die ${hrs(k.dieHrs)} · colour ${hrs(k.colorHrs)} · insert ${hrs(k.insertHrs)}">${hrs(k.setupHrs)}</td>
        <td class="num">${hrs(k.startupHrs)}</td>
        <td class="num" title="Breakdown and Break/Relief, as Down h in the machine table">${hrs(k.downtimeHrs)}</td>
        ${LIMITED.map((kind, i) => flaggedCell(p.tally[kind].flagged, p.tally[kind].events, STOP_LIMIT_HRS[kind], i === 0)).join('')}
        <td class="num kpi-ops-grp ${bd.events ? '' : 'muted'}">${bd.events || '—'}</td>
        <td class="num ${bd.events ? '' : 'muted'}">${bd.events ? bd.hours.toFixed(1) : '—'}</td>
        <td class="num kpi-ops-grp ${p.hoursOver ? 'red' : 'muted'}">${p.hoursOver ? p.hoursOver.toFixed(1) : '—'}</td>
      </tr>${open ? stopDetail(p) : ''}`;
    })
    .join('');
  const tot = v.total;
  const sum = (kind: StopKind, f: 'flagged' | 'events' | 'hours'): number =>
    v.perf.reduce((n, p) => n + p.tally[kind][f], 0);
  const over = v.perf.reduce((n, p) => n + p.hoursOver, 0);
  const foot = tot
    ? `<tfoot><tr class="kpi-ops-total">
        <th>TOTAL</th>
        <td class="num kpi-ops-grp">${hrs(tot.setupHrs)}</td>
        <td class="num">${hrs(tot.startupHrs)}</td>
        <td class="num">${hrs(tot.downtimeHrs)}</td>
        ${LIMITED.map((kind, i) => flaggedCell(sum(kind, 'flagged'), sum(kind, 'events'), STOP_LIMIT_HRS[kind], i === 0)).join('')}
        <td class="num kpi-ops-grp">${sum('breakdown', 'events') || '—'}</td>
        <td class="num">${hrs(sum('breakdown', 'hours'))}</td>
        <td class="num kpi-ops-grp ${over ? 'red' : ''}">${hrs(over)}</td>
      </tr></tfoot>`
    : '';
  return `<div class="kpi-ops-block">
    <div class="kpi-ops-caption"><h4>Operator setups, startups &amp; downtime against the limits 🔒</h4><span>Same order as the output table · click a row to list the stoppages over their limit</span></div>
    <div class="kpi-ops-wrap">
      <table class="kpi-ops-table kpi-ops-limits">
        ${colgroup([150, 52, 52, 52, 62, 60, 62, 48, 52, 60])}
        <thead>
          <tr class="kpi-ops-groups">
            <th rowspan="2">Operator</th>
            <th colspan="3" class="kpi-ops-grp">Hours logged</th>
            <th colspan="3" class="kpi-ops-grp" title="Over the limit / all of that kind">Over the limit</th>
            <th colspan="2" class="kpi-ops-grp">Breakdowns</th>
            <th rowspan="2" class="num kpi-ops-grp" title="Hours past the limits on the stoppages over them, plus every breakdown hour">Hours over</th>
          </tr>
          <tr>
            <th class="num kpi-ops-grp" title="D + C + I — C/O hours in the machine table">Setup</th>
            <th class="num" title="S">Startup</th>
            <th class="num" title="B + M">Down</th>
            <th class="num kpi-ops-grp" title="Startups over 1 h / all startups">Startup<small>&gt; 1 h</small></th>
            <th class="num" title="Die setups over 4 h / all die setups">Die<small>&gt; 4 h</small></th>
            <th class="num" title="Insert and colour changes over 0.5 h / all of them">Ins / col<small>&gt; 0.5 h</small></th>
            <th class="num kpi-ops-grp">Count</th>
            <th class="num">Hours</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
        ${foot}
      </table>
    </div>
    ${foldNote('pmd.opsStoppages', 'How stoppages are counted', `
      Over the limit reads over / all of that kind; each operator's shifts are in the output table. A die / colour / insert change is one per order however many half-hours the sheet logged it in; a startup runs until the machine runs; a breakdown is each unbroken run of B — the same events as the duration chart.
      One that crosses a shift change goes to the operator who logged most of it, while the hours columns count each half-hour under whoever logged it.
      The hot-stamp machine keys its setups its own way and is left out of the limits.
    `, 'kpi-chart-note')}
  </div>`;
}

/** One chip per machine, coloured as on the output chart, plus All. */
function machineFilter(v: OperatorView, present: string[]): string {
  if (present.length < 2) return '';
  const all = v.machines.size === 0;
  const chip = (mc: string, on: boolean, title: string, swatch: string): string =>
    `<button type="button" class="kpi-ops-chip${on ? ' is-on' : ''}" data-op-machine="${escapeHtml(mc)}" aria-pressed="${on}" title="${escapeHtml(title)}">${swatch}${escapeHtml(mc || 'All')}</button>`;
  return `<div class="kpi-ops-filter${all ? '' : ' is-narrowed'}" role="group" aria-label="Machines">
    <span class="kpi-ops-filter-label">Machine</span>
    ${chip('', all, 'Every machine', '')}
    ${present
      .map((mc) => {
        const on = v.machines.has(mc);
        const title = all ? `Only ${mc}` : on ? `Leave out ${mc}` : `Add ${mc}`;
        return chip(mc, on, title, `<i style="background:${pressColor(v, mc)}"></i>`);
      })
      .join('')}
  </div>`;
}

/** Both charts, each with its table under it, or nothing when the range
 *  has no signed-off work. Output on the left, stoppages on the right. */
export function renderOperatorSection(v: OperatorView): string {
  if (!v.records.length) return '';
  const pick = pickedOperator(v);
  const named = v.perf.filter((p) => p.operator).length;
  const present = machinesIn(v);
  const scope = v.machines.size ? `${v.machines.size} of ${present.length} machines` : 'all machines';
  return `<section class="kpi-ops" aria-label="Operator performance">
    <div class="kpi-ops-head">
      <h3>Operator performance 🔒</h3>
      <span>${named} operator${named === 1 ? '' : 's'} · ${scope} · signed-off shifts · supervisors only</span>
    </div>
    ${machineFilter(v, present)}
    <div class="kpi-ops-grid">
      ${outputChart(v, pick)}
      ${outputTable(v, pick)}
      ${stoppageChart(v)}
      ${stopsTable(v)}
    </div>
  </section>`;
}

export function wireOperatorSection(app: HTMLElement, v: OperatorView, rerender: () => void): void {
  const onActivate = (el: Element, fn: () => void): void => {
    el.addEventListener('click', fn);
    el.addEventListener('keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'Enter' && k !== ' ') return;
      e.preventDefault();
      fn();
    });
  };
  app.querySelectorAll<HTMLElement>('.kpi-ops [data-op-pick]').forEach((tr) =>
    onActivate(tr, () => {
      v.pick = tr.dataset.opPick ?? '';
      rerender();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('.kpi-ops [data-op-machine]').forEach((b) =>
    b.addEventListener('click', () => {
      const mc = b.dataset.opMachine ?? '';
      v.machines = nextMachinePick(v.machines, mc, machinesIn(v));
      applyMachineFilter(v);
      rerender();
      // The page is drawn afresh; keep the keyboard on the chip just pressed.
      app.querySelector<HTMLElement>(`.kpi-ops [data-op-machine="${CSS.escape(mc)}"]`)?.focus({ preventScroll: true });
    }),
  );
  app.querySelectorAll<HTMLElement>('.kpi-ops [data-op-sort]').forEach((th) =>
    onActivate(th, () => {
      const key = th.dataset.opSort as OperatorSortKey;
      v.sort = nextOperatorSort(v.sort, key);
      rerender();
      app.querySelector<HTMLElement>(`.kpi-ops [data-op-sort="${key}"]`)?.focus({ preventScroll: true });
    }),
  );
  app.querySelector<HTMLSelectElement>('.kpi-ops [data-op-select]')?.addEventListener('change', (e) => {
    v.pick = (e.target as HTMLSelectElement).value;
    rerender();
  });
  const toggle = (op: string): void => {
    if (v.open.has(op)) v.open.delete(op);
    else v.open.add(op);
    rerender();
  };
  app.querySelectorAll<HTMLElement>('.kpi-ops [data-op-open]').forEach((tr) => onActivate(tr, () => toggle(tr.dataset.opOpen ?? '')));
  app.querySelectorAll<SVGElement>('.kpi-ops .chart-hit[data-bucket]').forEach((hit) =>
    onActivate(hit, () => {
      const op = (hit.dataset.bucket ?? '').trim();
      v.open.add(op);
      v.scrollTo = op;
      rerender();
    }),
  );
  if (v.scrollTo != null) {
    const op = v.scrollTo;
    v.scrollTo = undefined;
    const row = [...app.querySelectorAll<HTMLElement>('.kpi-ops [data-op-open]')].find((r) => r.dataset.opOpen === op);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row?.focus({ preventScroll: true });
  }
}
