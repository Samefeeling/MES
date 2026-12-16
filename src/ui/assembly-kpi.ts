/**
 * Assembly results (`#/kpi/assembly`), in the shape the PMD KPI page uses.
 *
 * Read from `ASSY_CompletedJobs`: one row per order finished on a day, as
 * Epicor reported it in `CompletedJobs.csv` and a supervisor confirmed who
 * finished it on the Assembly board. The page is laid out the way PMD's is —
 * department and period tabs, a From/To range, headline tiles, one table with
 * a TOTAL under it, and a legend — with what this record can support: orders,
 * quantity and standard hours finished, the people who finished them, and
 * whether each order met its Due Date. See `core/assembly-completions`.
 */

import type { AssemblyAttendance, AssemblyBoardCrew, AssemblyDataLayer, AssemblyResult, AssemblyRosterPerson } from '../types/assembly';
import {
  attendanceByEmployee,
  attendanceWeeks,
  unusualWorkTypes,
  type AttendanceEntry,
  type PersonAttendance,
} from '../core/attendance';
import { firstWords, type HistoryRow } from '../core/assembly-history';
import { lineLayout, type LineLayout } from '../../assembly/src/domain/lineLayout';
import { planPlacements, type PlanPlacement } from '../core/assembly-crew';
import { addDay, chartBuckets, efficiencySeries, personEfficiency, type Bucket, type EffPoint, type EfficiencyInputs, type Grain } from '../core/assembly-efficiency';
import { ASSEMBLY_THRESHOLDS, PRODUCTIVE_HOURS_PER_PERSON, colourClass } from '../core/assembly-metrics';
import {
  completedOrderDays,
  orderLedger,
  completionSummary,
  completionsByLine,
  completionsByPerson,
  mondayOf,
  filterCompletions,
  type CompletedOrderDay,
  type OrderLedger,
  type CompletionSummary,
} from '../core/assembly-completions';
import { SERIES_COLORS, renderEfficiencyTrend, type TrendBarLayer, type TrendSeries } from './charts';
import { departmentTabs } from './kpi-nav';
import { foldNote } from './kpi-fold';
import { resizableColumns } from './resizable-columns';
import { escapeHtml } from './modal';

/**
 * The lines are the Assembly board's, as its plan lays them out now (see
 * `assembly/src/domain/lineLayout`): their names, their order, upholstery by
 * process or not. A completion filed under an older name, a bench or a
 * planner is shown under the line it belongs to today, so this page, the
 * board and its completed-orders dialog always name the same lines — and
 * follow the board when its layout changes.
 */

/** Lines not measured: PMD is moulding's, TBP waits for new equipment. */
const NOT_ASSESSED_LINES = new Set(['PMD', 'TBP']);

/** Is this a line the page leaves out? A name the layout does not know is kept. */
const notAssessed = (layout: LineLayout, raw: string | null | undefined): boolean => {
  const line = layout.lineOf(raw);
  return Boolean(line && NOT_ASSESSED_LINES.has(line.key));
};

export type PeriodKey = 'lastDay' | 'lastWeek' | 'custom';

const PERIODS: Array<{ key: PeriodKey; label: string }> = [
  { key: 'lastDay', label: 'Last 24h' },
  { key: 'lastWeek', label: 'Last Week' },
];

function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const au = (day: string): string =>
  /^\d{4}-\d{2}-\d{2}/.test(day) ? day.slice(0, 10).split('-').reverse().join('/') : '—';

/**
 * The window each period tab means.
 *
 * "Last 24h" is the last working day before today — never today, which has
 * not been worked yet, let alone confirmed. On a Monday it is Friday to
 * Sunday, the same window the board's completed-orders dialog asks about, so
 * what was confirmed this morning is what this tab shows. Named to match the
 * PMD tab beside it, which bridges the weekend the same way.
 */
export function periodRange(key: PeriodKey, now: Date): { from: string; to: string } {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  if (key === 'lastWeek') {
    // Monday to Sunday of the week before this one; a Sunday belongs to the
    // week that is ending, so on a Sunday "last week" is the one before it.
    const monday = new Date(day);
    monday.setDate(day.getDate() - ((day.getDay() + 6) % 7) - 7);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { from: localDay(monday), to: localDay(sunday) };
  }
  const yesterday = new Date(day);
  yesterday.setDate(day.getDate() - 1);
  const from = new Date(yesterday);
  while (from.getDay() === 0 || from.getDay() === 6) from.setDate(from.getDate() - 1);
  return { from: localDay(from), to: localDay(yesterday) };
}

/**
 * The period and range last chosen, kept while MES is open: the page is
 * rebuilt every time it is opened from PMD, and a range somebody typed must
 * not snap back to the default each time. A preset tab is worked out afresh
 * from today; a typed range is kept as typed.
 */
let chosen: { period: PeriodKey; from: string; to: string } | null = null;
let chosenPerson: string | null = null;
let chosenSort: CompletionSort | null = null;

/** A column of the Completions list that sorts it. */
export type CompletionSortKey =
  | 'day' | 'job' | 'part' | 'description' | 'line' | 'orderQty' | 'qty' | 'std' | 'share'
  | 'due' | 'mifot' | 'done' | 'finishedBy' | 'confirmedBy';
export interface CompletionSort {
  key: CompletionSortKey;
  dir: 1 | -1;
}

/** Which way a column sorts when first pressed: names A → Z, figures most first, newest day first, earliest Due first, Late first. */
const FIRST_DIR: Record<CompletionSortKey, 1 | -1> = {
  day: -1, job: 1, part: 1, description: 1, line: 1, orderQty: -1, qty: -1, std: -1, share: -1,
  due: 1, mifot: 1, done: -1, finishedBy: 1, confirmedBy: 1,
};

/** The sort after a column head is pressed: the same column turns round; another starts its own way. */
export function nextCompletionSort(current: CompletionSort | null, key: CompletionSortKey): CompletionSort {
  if (current?.key === key) return { key, dir: current.dir === 1 ? -1 : 1 };
  return { key, dir: FIRST_DIR[key] };
}

/**
 * The Completions list in the order picked: by the column, either way round,
 * then by day and order. A row with nothing in the column (—) stays last
 * either way. No sort picked: as read.
 */
export function sortCompletions(
  rows: readonly CompletedOrderDay[],
  sort: CompletionSort | null,
  describe: (d: CompletedOrderDay) => string = (d) => d.description,
): CompletedOrderDay[] {
  if (!sort) return [...rows];
  const value = (d: CompletedOrderDay): string | number | null => {
    switch (sort.key) {
      case 'day': return d.day;
      case 'job': return d.job;
      case 'part': return d.partNum || null;
      case 'description': return describe(d) || null;
      case 'line': return d.line || null;
      case 'orderQty': return d.orderQty || null;
      case 'qty': return d.qty;
      case 'std': return d.stdHours;
      case 'share': return d.people.length ? d.stdHours / d.people.length : null;
      case 'due': return d.due || null;
      case 'mifot': return d.onTime === null ? (d.due && !d.finished ? 1 : null) : d.onTime ? 2 : 0;
      case 'done': return d.finished ? (d.assumedFull ? 1 : 2) : null;
      case 'finishedBy': return d.people.join(', ') || null;
      case 'confirmedBy': return d.confirmedBy || null;
    }
  };
  const keyed = rows.map((d) => ({ d, v: value(d) }));
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) {
      if (a.v !== null) return -1;
      if (b.v !== null) return 1;
    } else {
      const c = typeof a.v === 'string' ? a.v.localeCompare(String(b.v), 'en', { numeric: true, sensitivity: 'base' }) : a.v - (b.v as number);
      if (c) return c * sort.dir;
    }
    return b.d.day.localeCompare(a.d.day) || a.d.job.localeCompare(b.d.job);
  });
  return keyed.map((k) => k.d);
}

/** A Completions column head that sorts the list by it. */
function sortHead(S: PageState, key: CompletionSortKey, label: string, title = ''): string {
  const on = S.sort?.key === key;
  const aria = on ? (S.sort!.dir === 1 ? 'ascending' : 'descending') : 'none';
  return `<th class="kpi-c-sort${on ? ' is-sorted' : ''}" data-c-sort="${key}" tabindex="0" aria-sort="${aria}" title="${escapeHtml(
    `${title ? `${title}. ` : ''}Press to sort by ${label}${on ? '; again to turn it round' : ''}`,
  )}">${label}<span class="kpi-c-sort-ind" aria-hidden="true">${on ? (S.sort!.dir === 1 ? '▲' : '▼') : '↕'}</span></th>`;
}
let chosenLine: string | null = null;

interface PageState {
  period: PeriodKey;
  from: string;
  to: string;
  rows: AssemblyResult[];
  /** Lines opened out into their orders. */
  expanded: Set<string>;
  /**
   * The person picked (a name pressed anywhere on the page): narrows the
   * Completions table and puts their weeks on the chart. `job` narrows the
   * table to one order.
   */
  person: string | null;
  /** The line picked in the main table (a layout key): puts that line alone on the chart, beside the Total. */
  line: string | null;
  job: string | null;
  /** The Completions list's sort; null: as read. */
  sort: CompletionSort | null;
  loading: boolean;
  error: string;
  roster: AssemblyRosterPerson[];
  /** What of the roster's leave could not be read. */
  rosterWarning: string | null;
  /** The board's line layout (from its plan); the built-in one until the plan is read. */
  layout: LineLayout;
  /** The board's crew plan — who is on which order, which line each order sits on; null until (or unless) read. */
  crew: AssemblyBoardCrew | null;
  /** Payroll's timesheets; null until read (or with none to read). */
  attendance: AssemblyAttendance | null;
  attendanceError: string;
  /** `CompletedJobs.csv`'s standard hours, every day it holds; null until read. */
  history: HistoryRow[] | null;
  historyError: string;
}

const n = (v: number): string => (v ? v.toLocaleString('en-AU') : '—');
const h = (v: number): string => (v ? v.toFixed(1) : '—');
const pct = (v: number | null): string => (v === null ? '—' : `${v}%`);

/** A metric cell, judged the way PMD judges its own. */
function cell(value: string, cls = ''): string {
  return `<td class="num${cls ? ' ' + cls : ''}">${value}</td>`;
}

const onTimeOf = (sum: CompletionSummary): number | null =>
  sum.datedOrders ? Math.round((sum.onTimeOrders / sum.datedOrders) * 100) : null;

/** MIFOT's hover: the orders finished late, or why there are none. */
function lateTitle(sum: CompletionSummary): string {
  if (!sum.datedOrders) return 'No order finished in full with a Due Date in this period';
  const late = sum.lateOrders;
  if (!late.length)
    return sum.datedOrders === 1
      ? 'Finished in full on or before its Due Date'
      : `All ${sum.datedOrders} finished in full on or before their Due Date`;
  const SHOWN = 20;
  const list = late
    .slice(0, SHOWN)
    .map((o) => `${o.job} — finished ${au(o.day)}, due ${au(o.due)}`)
    .join('\n');
  return `Late: ${late.length} of ${sum.datedOrders}\n${list}${late.length > SHOWN ? `\n… and ${late.length - SHOWN} more` : ''}`;
}

/** The MIFOT cell: coloured by its band, the late orders on hover. */
function mifotCell(sum: CompletionSummary): string {
  const t = ASSEMBLY_THRESHOLDS;
  const on = onTimeOf(sum);
  const cls = colourClass(on, t.onTimeGreen, t.onTimeAmber);
  return `<td class="num${cls ? ' ' + cls : ''}${sum.lateOrders.length ? ' kpi-has-late' : ''}" title="${escapeHtml(lateTitle(sum))}">${pct(on)}</td>`;
}

/** A name that narrows the Completions table to that person when pressed. */
function nameButton(name: string, active: string | null, note = ''): string {
  const on = active !== null && active.toLowerCase() === name.toLowerCase();
  const tip = on ? 'Show every completion' : `Show ${name}'s completions`;
  return `<button type="button" class="kpi-name${on ? ' a' : ''}" data-person="${escapeHtml(name)}" title="${escapeHtml(
    note ? `${note}. ${tip}` : tip,
  )}">${escapeHtml(name)}</button>`;
}

/** The names cell: who is on the line, or on the order — temporary help after, marked. */
const namesCell = (names: readonly string[], active: string | null, temps: readonly string[] = []): string =>
  `<td class="kpi-names">${names.map((name) => nameButton(name, active)).join('')}${temps
    .map((t) => `<span class="kpi-temp" title="Temporary help — not on ASSY_Operator; their hours are in Used hours">${escapeHtml(t)}</span>`)
    .join('')}</td>`;

/**
 * A line's name in the main table: pressed, it puts that line alone on the
 * Efficiency chart beside the Total and narrows By person and Completions to
 * it; pressed again, every line.
 */
function lineButton(S: PageState, line: string): string {
  const key = S.layout.lineOf(line)?.key ?? line;
  const on = S.line === key;
  return `<button type="button" class="kpi-line-pick${on ? ' a' : ''}" data-line-pick="${escapeHtml(key)}" title="${
    on ? 'Show every line again' : `Show ${escapeHtml(line)} alone: on the Efficiency chart, in By person and in Completions`
  }">${escapeHtml(line)}</button>`;
}

/**
 * The metric cells of one row — a line, an order, or the floor. `names` is
 * the names cell; the floor's TOTAL leaves it empty, the By person table
 * below being the list of everybody.
 */
function metricCells(
  sum: CompletionSummary,
  names = '<td class="kpi-names"></td>',
  people: Staffing | null = null,
  material = '',
  eff: EffPoint | null = null,
): string {
  const t = ASSEMBLY_THRESHOLDS;
  // A line's or the floor's People: who worked on it (named on its
  // completions) / who the board has on it. An order's: who finished it.
  const temps = sum.tempNames.length
    ? ` <span class="kpi-temp-n" title="${sum.tempNames.length} temporary help (${h(sum.tempHours)} h): ${escapeHtml(sum.tempNames.join(', '))}">+${sum.tempNames.length}</span>`
    : '';
  const peopleCell =
    people && people.planned
      ? `<td class="num${sum.people < people.planned ? ' red' : ''}" title="${sum.people} named on its completions in this period · ${
          people.planned
        } on it on the Assembly board${
          people.planned > people.onShift ? ` (${people.planned - people.onShift} of them on leave or not at work all period)` : ''
        }${sum.tempNames.length ? ` · +${sum.tempNames.length} temporary help` : ''}">${sum.people}${temps} <span class="kpi-exp">/${people.planned}</span></td>`
      : `<td class="num">${n(sum.people)}${temps}</td>`;
  return (
    `<td class="kpi-material"${material ? ` title="${escapeHtml(material)}"` : ''}>${escapeHtml(firstWords(material))}</td>` +
    cell(n(sum.orders)) +
    cell(n(sum.qty)) +
    cell(h(sum.stdHours)) +
    peopleCell +
    usedCells(sum, eff, t) +
    mifotCell(sum) +
    // Who: last, where a long list of names has the room to wrap.
    names
  );
}

/**
 * The person-days behind hours of people × 8 h, as a figure a person reads
 * ("13", "2.5", "0.33"). The hours come rounded to 0.1 h, and a share of a day
 * is a simple fraction (a half, a third, a quarter …), so it is snapped back
 * to one where that fits — 3.8 h is half a day, not 0.51.
 */
function personDaysOf(hours: number): number {
  const days = hours / PRODUCTIVE_HOURS_PER_PERSON;
  const snapped = Math.round(days * 24) / 24;
  return Math.round((Math.abs(snapped * PRODUCTIVE_HOURS_PER_PERSON - hours) < 0.051 ? snapped : days) * 100) / 100;
}

/**
 * What Used hours (and the Worked h tile) add up, line by line, ending in the
 * total shown — e.g. "13 person-days × 8 h = 104 h (no timesheet yet)
 * + 15.0 h temporary help = 112.5 h".
 */
export function hoursTitle(
  p: { timesheetHours: number; estimatedHours: number; tempHours: number },
  shared = 'somebody also on another line that day counts here for their share of the day — a line they were alone on at 100% first',
): string {
  const parts = [
    p.timesheetHours ? `${h(p.timesheetHours)} h from the timesheets` : '',
    p.estimatedHours
      ? Number.isInteger(personDaysOf(p.estimatedHours))
        ? `${personDaysOf(p.estimatedHours)} person-days × ${PRODUCTIVE_HOURS_PER_PERSON} h = ${h(p.estimatedHours)} h (days with no timesheet yet)`
        : // A share of somebody's day: "0.04 person-days" says less than the hours.
          `${h(p.estimatedHours)} h of people's ${PRODUCTIVE_HOURS_PER_PERSON} h days (days with no timesheet yet; ${shared})`
      : '',
    p.tempHours ? `${h(p.tempHours)} h temporary help` : '',
  ].filter(Boolean);
  if (!parts.length) return 'No hours';
  const total = p.timesheetHours + p.estimatedHours + p.tempHours;
  return parts.length > 1 ? `${parts.join('\n+ ')}\n= ${h(total)} h` : parts[0];
}

/**
 * Used hours, Std h / person-day and Efficiency. A line and the TOTAL take
 * them from `eff` — the Efficiency chart's own figure for the whole range, so
 * the two always agree: timesheet hours on days a timesheet covers, people ×
 * 8 h on the others, and temporary help's hours. An order (no `eff`) has no
 * timesheet of its own: people × 8 h and its temps' hours.
 */
function usedCells(sum: CompletionSummary, eff: EffPoint | null, t: typeof ASSEMBLY_THRESHOLDS): string {
  if (!eff) {
    return (
      `<td class="num${sum.hours ? ' kpi-est' : ''}" title="${escapeHtml(
        hoursTitle(
          { timesheetHours: 0, estimatedHours: sum.personDays * PRODUCTIVE_HOURS_PER_PERSON, tempHours: sum.tempHours },
          'somebody on several orders that day counts on each for their share of the day',
        ),
      )}">${sum.hours ? `${h(sum.hours)}*` : '—'}</td>` +
      cell(sum.perPersonDay === null ? '—' : sum.perPersonDay.toFixed(2)) +
      cell(pct(sum.efficiency), colourClass(sum.efficiency, t.effGreen, t.effAmber))
    );
  }
  const hours = pointHours(eff);
  const estimated = eff.estimatedHours > 0;
  const perDay = hours > 0 ? sum.stdHours / (hours / PRODUCTIVE_HOURS_PER_PERSON) : null;
  return (
    `<td class="num${estimated ? ' kpi-est' : ''}" title="${escapeHtml(hoursTitle(eff))}">${hours ? `${h(hours)}${estimated ? '*' : ''}` : '—'}</td>` +
    cell(perDay === null ? '—' : perDay.toFixed(2)) +
    cell(pct(eff.efficiency), colourClass(eff.efficiency, t.effGreen, t.effAmber))
  );
}

/**
 * What the Efficiency chart and the main table both measure: Std h of the
 * confirmed completions over hours — timesheet hours on the days a timesheet
 * covers, people confirmed × 8 h on the others (timesheets arrive a week
 * late, and correct those days when they do), plus temporary help's hours.
 */
function effInput(S: PageState, done: readonly CompletedOrderDay[]): EfficiencyInputs {
  const att = attendanceView(S);
  return {
    rows: null,
    done,
    attendance: att?.entries ?? [],
    covered: att?.weeks ?? new Set<string>(),
    groupOf: att?.groupOf ?? (() => null),
    lines: S.layout.lines,
    lineOfDone: (d: CompletedOrderDay) => S.layout.lineOf(d.line)?.key ?? null,
    excluded: (key: string) => NOT_ASSESSED_LINES.has(key),
  };
}

/** The whole of From–To as one point: each line's (by its name, upper case) and the floor's. */
function rangeEfficiency(S: PageState, done: readonly CompletedOrderDay[]): { byLine: Map<string, EffPoint>; floor: EffPoint } {
  const whole: Bucket = { key: S.from, label: '', from: S.from, to: S.to, partial: false };
  const out = efficiencySeries(effInput(S, done), [whole]);
  return {
    byLine: new Map(out.lines.map((l) => [(S.layout.lineOf(l.key)?.name ?? l.name).toUpperCase(), l.points[0]])),
    floor: out.floor[0],
  };
}

/** People planned on a line (or the floor), and how many of them were on shift. */
interface Staffing {
  planned: number;
  onShift: number;
}

/** The working days of From–To (every day when it holds no weekday). */
function periodDays(from: string, to: string): string[] {
  const all: string[] = [];
  for (let d = from; d && d <= to && all.length < 400; d = addDay(d, 1)) all.push(d);
  const weekdays = all.filter((d) => {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    return wd !== 0 && wd !== 6;
  });
  return weekdays.length ? weekdays : all;
}

/**
 * Each roster person's lane on the board's plan over From–To (a layout key),
 * or null — in General or on no lane, so not on shift — and what put them
 * there (core/assembly-crew). Empty when the plan was not read.
 */
function planOf(S: PageState): Map<string, PlanPlacement> {
  if (!S.crew) return new Map();
  // An order not placed on a line by hand is on the line its completions name.
  const jobLine = new Map<string, string>();
  for (const r of S.history ?? []) if (r.jobNum && r.planner) jobLine.set(r.jobNum, r.planner);
  for (const d of completedOrderDays(S.rows)) if (d.line) jobLine.set(d.job, d.line);
  return planPlacements({
    people: S.roster.map((r) => ({ id: r.id, placed: r.placed, initial: r.line })),
    crew: S.crew,
    days: periodDays(S.from, S.to),
    laneOf: (line) => {
      const l = S.layout.lineOf(line);
      return l && l.key !== 'FACTORY_GENERAL' ? l.key : null;
    },
    lineOfJob: (job) => jobLine.get(job) ?? null,
  });
}

/** Each roster person's lane on the board's plan over From–To, or null. */
function planLaneKeys(S: PageState): Map<string, string | null> {
  return new Map([...planOf(S)].map(([id, p]) => [id, p.lane]));
}

/** A line as the main table groups it (its name, upper case) — so a bench and its lane, or a key and a name, compare equal. */
const lineGroup = (S: PageState, line: string): string => (S.layout.lineOf(line)?.name ?? line).toUpperCase();

/**
 * Each line's planned people and the floor's, from the board's actual
 * arrangement (its saved plan) — not ASSY_Operator, which is only a
 * reference. Supervisors, managers and the lines not assessed are left out.
 * On shift in the period (for the tooltip) = named on a completion, or with hours on a
 * timesheet, or — on the weekdays no timesheet of theirs covers — not on
 * leave on at least one of them.
 */
function staffing(
  S: PageState,
  done: readonly CompletedOrderDay[],
): { byLine: Map<string, Staffing>; total: Staffing } {
  const byLine = new Map<string, Staffing>();
  const total: Staffing = { planned: 0, onShift: 0 };
  if (!S.crew) return { byLine, total };
  const lanes = planLaneKeys(S);
  const att = attendanceView(S);
  const clock = att ? attendanceByEmployee(att.entries, S.from, S.to) : new Map<string, PersonAttendance>();
  const named = new Set(done.flatMap((d) => d.people.map((p) => p.toLowerCase())));
  const weekdays = periodDays(S.from, S.to);
  for (const r of S.roster) {
    if (OFF_THE_FLOOR.test(r.position)) continue;
    const lane = lanes.get(r.id) ?? null;
    if (lane && NOT_ASSESSED_LINES.has(lane)) continue;
    const worked = named.has(r.name.toLowerCase());
    if (!lane) continue;
    const c = r.employeeId ? clock.get(r.employeeId) : undefined;
    const leave = new Set([...r.leaveDays, ...(c?.leaveDays ?? [])]);
    const unsheeted = weekdays.filter((d) => !(r.employeeId && att?.weeks.has(mondayOf(d))));
    const on =
      worked || (c ? c.direct + c.indirect > 0 : false) || unsheeted.some((d) => !leave.has(d));
    const lineName = S.layout.lineOf(lane)?.name ?? lane;
    const key = lineName.toUpperCase();
    const held = byLine.get(key) ?? { planned: 0, onShift: 0 };
    held.planned++;
    total.planned++;
    if (on) {
      held.onShift++;
      total.onShift++;
    }
    byLine.set(key, held);
  }
  return { byLine, total };
}

/** Headline tiles: what the meeting opens with, before anyone drills in. */
function statTiles(sum: CompletionSummary, eff: EffPoint): string {
  const t = ASSEMBLY_THRESHOLDS;
  const hours = pointHours(eff);
  const perDay = hours > 0 ? sum.stdHours / (hours / PRODUCTIVE_HOURS_PER_PERSON) : null;
  const on = onTimeOf(sum);
  const tile = (label: string, value: string, cls = '', title = ''): string =>
    `<div class="kpi-stat${cls ? ' ' + cls : ''}"${title ? ` title="${escapeHtml(title)}"` : ''}><span class="kpi-stat-label">${escapeHtml(
      label,
    )}</span><b class="kpi-stat-value">${value}</b></div>`;
  const band = (v: number | null, green: number, amber: number): string =>
    v === null ? '' : 'is-' + colourClass(v, green, amber);
  return `<div class="kpi-stats">
    ${tile('Orders completed', n(sum.orders))}
    ${tile(
      'Late orders',
      sum.datedOrders ? String(sum.lateOrders.length) : '—',
      sum.datedOrders ? (sum.lateOrders.length ? 'is-red' : 'is-green') : '',
      lateTitle(sum),
    )}
    ${tile('Qty', n(sum.qty))}
    ${tile('Std h', h(sum.stdHours))}
    ${tile(
      'Worked h',
      hours ? `${h(hours)}${eff.estimatedHours > 0 ? '*' : ''}` : '—',
      '',
      hoursTitle(eff),
    )}
    ${tile('People', n(sum.people))}
    ${tile('Std h / person-day', perDay === null ? '—' : perDay.toFixed(2))}
    ${tile('Efficiency', pct(eff.efficiency), band(eff.efficiency, t.effGreen, t.effAmber))}
    ${tile('MIFOT', pct(on), band(on, t.onTimeGreen, t.onTimeAmber), lateTitle(sum))}
  </div>`;
}

/**
 * The completions the page measures: every line but TBP (and PMD), which are
 * not assessed — see `NOT_ASSESSED`.
 */
function assessedDays(S: PageState): CompletedOrderDay[] {
  return completedOrderDays(S.rows, ledgerOf(S))
    .filter((d) => !notAssessed(S.layout, d.line))
    .map((d) => ({ ...d, line: S.layout.lineOf(d.line)?.name ?? d.line }));
}

/** The export's order quantities and running totals, built once per read of it. */
const ledgers = new WeakMap<readonly HistoryRow[], OrderLedger>();
function ledgerOf(S: PageState): OrderLedger | null {
  if (!S.history) return null;
  let held = ledgers.get(S.history);
  if (!held) ledgers.set(S.history, (held = orderLedger(S.history)));
  return held;
}

/** Supervisors and managers are on the roster but finish no orders themselves. */
const OFF_THE_FLOOR = /supervisor|manager/i;

/** What the trend chart draws; drawn once the card is on the page and its size is known. */
interface TrendModel {
  grain: Grain;
  labels: string[];
  series: TrendSeries[];
  target: number;
  /** Hours per line, stacked on the right axis; the stack is the Total's hours. Empty beside a person. */
  bars: TrendBarLayer[];
  /** The line picked in the main table, by name; absent showing every line. */
  picked?: string;
  /** The heading over the right-end figures: the range they are for. */
  range: string;
}

/** The Total line's colour: neutral, so it reads as the sum of the coloured lines. */
const TOTAL_COLOUR = '#1e293b';
/** Hours the floor has and no drawn line does (a timesheet with no line on ASSY_Operator). */
const NO_LINE_COLOUR = '#94a3b8';

/** The history lines' colours: fixed, so a line keeps its colour whichever others appear. */
const lineColour = (layout: LineLayout, key: string): string => {
  const i = layout.lines.filter((l) => !NOT_ASSESSED_LINES.has(l.key)).findIndex((l) => l.key === key);
  return i >= 0 ? SERIES_COLORS[i % SERIES_COLORS.length] : '#94a3b8';
};

/**
 * What the timesheets say, made ready for the page: the lines that are
 * Assembly's (a person on ASSY_Operator, or anybody whose Location is an
 * Assembly one), each roster person's payroll id, and the weeks covered.
 */
interface AttendanceView {
  entries: AttendanceEntry[];
  weeks: Set<string>;
  byName: Map<string, AssemblyRosterPerson>;
  groupOf: (employeeId: string) => string | null;
  /** Payroll names with Assembly hours and no `EmployeeId` on ASSY_Operator. */
  unmatched: string[];
}

function attendanceView(S: PageState): AttendanceView | null {
  if (!S.attendance || S.attendance.entries.length === 0) return null;
  const byEmployee = new Map(S.roster.filter((r) => r.employeeId).map((r) => [r.employeeId, r]));
  const lanes = planLaneKeys(S);
  const entries = S.attendance.entries.filter((e) => byEmployee.has(e.employeeId) || /assembly/i.test(e.location));
  const unmatched = [...new Set(entries.filter((e) => !byEmployee.has(e.employeeId) && e.kind === 'direct').map((e) => e.name || e.employeeId))].sort();
  return {
    entries,
    weeks: attendanceWeeks(entries),
    byName: new Map(S.roster.map((r) => [r.name.toLowerCase(), r])),
    // Hours go to the line the board's plan has the person on; without one,
    // to where they were dragged, else the line their Skills name.
    groupOf: (id) => {
      const r = byEmployee.get(id);
      return (r && lanes.get(r.id)) || S.layout.lineOf(r?.line ?? '')?.key || null;
    },
    unmatched,
  };
}

const hoursOf = (v: number | null): string => (v === null ? '—' : v.toFixed(v >= 100 ? 0 : 1));

/** What each point's hours rest on, for the tooltip. */
function pointDetail(p: EffPoint): string | null {
  if (!p.stdHours && !p.basis) return null;
  return `${hoursOf(p.stdHours)} / ${hoursOf(pointHours(p))} h`;
}

/** A point's hours: timesheet, estimate and temporary help together. */
const pointHours = (p: EffPoint): number => p.timesheetHours + p.estimatedHours + p.tempHours;

/** The From–To range's efficiency, in days, weeks or months: every line, the line picked beside the Total, or the person picked beside the whole floor. */
function trendModel(S: PageState, done: readonly CompletedOrderDay[]): TrendModel | null {
  // Std h of the confirmed completions only, as the main table: a day
  // nobody has confirmed yet has nothing on it.
  const busy = new Set(done.map((d) => d.day));
  const { grain, buckets } = chartBuckets(S.from, S.to, (day) => busy.has(day));
  if (!buckets.length) return null;
  const input = effInput(S, done);
  const hist = efficiencySeries(input, buckets);
  // The whole range's figure, named at each line's right end: its Std h over
  // its hours across every point — not the last point's.
  const rangeOf = (points: EffPoint[]): number | null => {
    const hours = points.reduce((t, p) => t + pointHours(p), 0);
    return hours > 0 ? Math.round((points.reduce((t, p) => t + p.stdHours, 0) / hours) * 100) : null;
  };
  const toSeries = (name: string, color: string, points: EffPoint[], reference = false): TrendSeries => ({
    name,
    color,
    reference,
    endValue: rangeOf(points),
    values: points.map((p) => p.efficiency),
    details: points.map(pointDetail),
    // Hours estimated from the people confirmed, not read off a timesheet.
    hollow: points.map((p) => p.basis === 'estimate'),
  });
  const labels = buckets.map((b) => `${b.label}${b.partial ? '*' : ''}`);
  const range = `${au(S.from).slice(0, 5)} – ${au(S.to).slice(0, 5)}`;
  if (!S.person) {
    const hoursAt = pointHours;
    const bars: TrendBarLayer[] = hist.lines.map((l) => ({
      name: l.name,
      color: lineColour(S.layout, l.key),
      values: l.points.map(hoursAt),
    }));
    // The floor's hours the lines do not hold, so the stack adds up to the
    // Total's hours: direct hours of people with no line on ASSY_Operator.
    const rest = hist.floor.map((p, i) => {
      const v = hoursAt(p) - bars.reduce((t, b) => t + b.values[i], 0);
      return v > 0.05 ? v : 0;
    });
    if (rest.some((v) => v > 0)) bars.push({ name: 'No line', color: NO_LINE_COLOUR, values: rest });
    // A line picked in the main table: that line and its hours alone, the
    // Total beside it (dashed) for comparison.
    if (S.line) {
      const picked = hist.lines.find((l) => l.key === S.line);
      const name = S.layout.lineOf(S.line)?.name ?? S.line;
      return {
        grain,
        range,
        labels,
        target: ASSEMBLY_THRESHOLDS.effGreen,
        series: [
          ...(picked ? [toSeries(picked.name, lineColour(S.layout, picked.key), picked.points)] : []),
          toSeries('Total', '#94a3b8', hist.floor, true),
        ],
        bars: picked ? [{ name: picked.name, color: lineColour(S.layout, picked.key), values: picked.points.map(hoursAt) }] : [],
        picked: name,
      };
    }
    return {
      grain,
      range,
      labels,
      target: ASSEMBLY_THRESHOLDS.effGreen,
      series: [
        ...hist.lines.map((l) => toSeries(l.name, lineColour(S.layout, l.key), l.points)),
        { ...toSeries('Total', TOTAL_COLOUR, hist.floor), bold: true },
      ],
      bars,
    };
  }
  const who = S.roster.find((r) => r.name.toLowerCase() === S.person!.toLowerCase());
  return {
    grain,
    range,
    labels,
    target: ASSEMBLY_THRESHOLDS.effGreen,
    series: [
      toSeries(S.person, SERIES_COLORS[0], personEfficiency(input, buckets, S.person, who?.employeeId ?? '')),
      toSeries('All Assembly', '#94a3b8', hist.floor, true),
    ],
    bars: [],
  };
}

/** How to read the chart: under its card, on the page, like the notes under By person. */
function trendNote(S: PageState, model: TrendModel | null): string {
  const att = attendanceView(S);
  const grain = model?.grain ?? 'week';
  const unit = grain === 'day' ? 'Each point is a day' : grain === 'week' ? 'Each point is a week (from Monday)' : 'Each point is a month';
  const partial = model?.labels.some((l) => l.endsWith('*'));
  const who = S.person ? S.roster.find((r) => r.name.toLowerCase() === S.person!.toLowerCase()) : null;
  return [
    `${unit}, chosen by the length of From–To${partial ? '; * = only part of it is inside From–To' : ''}.`,
    `Efficiency = Std h of the confirmed completions (the same figures as the table above${
      S.person ? `; for ${escapeHtml(S.person)}, their share of confirmed completions` : ''
    }) ÷ hours: direct hours attended on days a timesheet in <code>Attendance</code> covers (● solid point), else the people confirmed on that day's completions × ${PRODUCTIVE_HOURS_PER_PERSON} h (○ hollow point).${
      att ? '' : ' No timesheet read yet, so every point is the estimate.'
    }`,
    model?.picked
      ? `${escapeHtml(model.picked)} alone, picked in the table above${
          model.series.length > 1 ? '' : ' (nothing of it in this range)'
        }: its efficiency (left axis) and its hours (bars, right axis); dashed grey, the Total of every line. Press the line again, or ✕ All lines, for every line.`
      : model?.bars.length
      ? `Bold dark line: Total, every line together (left axis). Bars: each line's hours, stacked (right axis); the stack is the Total's hours${
          model.bars.some((b) => b.name === 'No line') ? ', with grey for direct hours of people who have no line on ASSY_Operator' : ''
        }.`
      : '',
    `On the right: each line's${S.person ? ' (or the person’s)' : ''} efficiency over the whole of From–To — its Std h over its hours across every point, not its last point — with the Total.`,
    'UPL is its three benches together — the export does not tell them apart.',
    S.person
      ? `Dashed grey: the whole floor, for comparison.${
          who && !who.employeeId ? ` ${escapeHtml(S.person)} has no <code>EmployeeId</code> on ASSY_Operator, so their timesheet cannot be matched.` : ''
        }`
      : 'Press a name to see that person beside the floor, or a line in the table above to see that line alone.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The chart's card: legend and the plot (filled in by `drawTrend`). */
function trendCard(S: PageState, model: TrendModel | null): string {
  const legend = model
    ? model.series
        .map(
          (s) =>
            `<span class="trend-key${s.reference ? ' ref' : ''}${s.bold ? ' bold' : ''}"><i style="--c:${s.color}"></i>${escapeHtml(s.name)}</span>`,
        )
        .join('') +
      (model.bars.length
        ? `<span class="trend-key bar" title="Each line's hours, stacked, on the right axis; the stack is the Total's hours"><i></i>Hours</span>`
        : '')
    : '';
  return `<div class="assembly-trend-card">
      <div class="trend-top">
        <div class="trend-legend">${legend}</div>
        ${S.person || S.line ? '<button type="button" class="kpi-filter-clear" data-person-clear title="Every line">✕ All lines</button>' : ''}
      </div>
      <div class="trend-plot" data-trend-plot>${
        model ? '' : '<div class="kpi-empty">Choose a From–To range.</div>'
      }<div class="trend-tip" hidden></div></div>
    </div>`;
}

/**
 * Draw the trend into its card at the card's own size, and keep it drawn to
 * size. Hovering shows a guide and every series' value for that week.
 */
function drawTrend(app: HTMLElement, model: TrendModel | null): ResizeObserver | null {
  const plot = app.querySelector<HTMLElement>('[data-trend-plot]');
  if (!plot || !model) return null;
  const tip = plot.querySelector<HTMLElement>('.trend-tip')!;
  let xs: number[] = [];
  const draw = (): void => {
    const g = renderEfficiencyTrend(
      model.labels,
      model.series,
      model.target,
      { width: plot.clientWidth, height: plot.clientHeight },
      model.bars,
      model.range,
    );
    plot.querySelector('svg')?.remove();
    plot.insertAdjacentHTML('afterbegin', g.svg);
    xs = g.xs;
  };
  draw();
  plot.onmousemove = (e) => {
    const svg = plot.querySelector('svg');
    if (!svg || xs.length === 0) return;
    const box = svg.getBoundingClientRect();
    const x = e.clientX - box.left;
    const i = xs.reduce((best, xi, k) => (Math.abs(xi - x) < Math.abs(xs[best] - x) ? k : best), 0);
    const guide = svg.querySelector<SVGLineElement>('.trend-guide');
    guide?.setAttribute('x1', String(xs[i]));
    guide?.setAttribute('x2', String(xs[i]));
    guide?.setAttribute('visibility', 'visible');
    const rows = model.series
      .map(
        (s) =>
          `<div><i style="--c:${s.color}"></i>${escapeHtml(s.name)}<b>${s.values[i] === null ? '—' : `${s.values[i]}%`}</b>${
            s.details?.[i] ? `<small>${escapeHtml(s.details[i]!)}</small>` : ''
          }</div>`,
      )
      .join('');
    const barTotal = model.bars.reduce((t, b) => t + b.values[i], 0);
    const noLine = model.bars.find((b) => b.name === 'No line')?.values[i] ?? 0;
    const hoursRow = model.bars.length
      ? `<div class="trend-tip-hours">Hours (bars)<b>${hoursOf(barTotal)} h</b>${
          noLine > 0 ? `<small>${hoursOf(noLine)} h no line</small>` : ''
        }</div>`
      : '';
    tip.innerHTML = `<div class="trend-tip-head">${escapeHtml(model.labels[i])}</div>${rows}${hoursRow}`;
    tip.hidden = false;
    const left = xs[i] + 14 + tip.offsetWidth > plot.clientWidth ? xs[i] - 14 - tip.offsetWidth : xs[i] + 14;
    tip.style.left = `${Math.max(0, left)}px`;
  };
  plot.onmouseleave = () => {
    tip.hidden = true;
    plot.querySelector<SVGLineElement>('.trend-guide')?.setAttribute('visibility', 'hidden');
  };
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });
  observer.observe(plot);
  return observer;
}

/**
 * Per person beside the trend, and per completion: the detail under the line
 * table. A person picked (a name pressed anywhere on the page) narrows the
 * Completions list to them and puts their weeks on the chart.
 */
function detailTables(done: readonly CompletedOrderDay[], S: PageState): string {
  const t = ASSEMBLY_THRESHOLDS;
  const filter = { person: S.person, job: S.job };
  const people = completionsByPerson(done);
  // A line picked in the main table narrows the Completions list too.
  const pickedLine = S.line ? lineGroup(S, S.line) : null;
  const pickedName = S.line ? S.layout.lineOf(S.line)?.name ?? S.line : '';
  // An order's description: its own row's, else the export's for that order —
  // what the main table's Description shows on the order.
  const csvDescription = new Map((S.history ?? []).filter((r) => r.jobNum && r.description).map((r) => [r.jobNum!, r.description!]));
  const describe = (d: CompletedOrderDay): string => d.description || csvDescription.get(d.job) || '';
  const shown = sortCompletions(
    filterCompletions(done, filter).filter((d) => !pickedLine || lineGroup(S, d.line) === pickedLine),
    S.sort,
    describe,
  );
  const person = filter.person;
  // A person's share of each completion: its Std h split equally among the
  // people who finished it — the figure their row in By person adds up.
  const share = (d: CompletedOrderDay): number => (d.people.length ? d.stdHours / d.people.length : 0);
  const filterNote = [
    pickedLine ? `on <b>${escapeHtml(pickedName)}</b>` : '',
    person ? `named on by <b>${escapeHtml(person)}</b>` : '',
    filter.job ? `of order <b>${escapeHtml(filter.job)}</b>` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const worked = new Set(people.map((p) => p.name.toLowerCase()));
  const roster = new Map(S.roster.map((r) => [r.name.toLowerCase(), r]));
  // Where the board's plan has each person, and the lines each worked on —
  // a line picked in the main table keeps the people planned on it or named
  // on its completions.
  const plan = planOf(S);
  const placementOf = (name: string): PlanPlacement | null => {
    const r = roster.get(name.toLowerCase());
    return r ? plan.get(r.id) ?? null : null;
  };
  const workedOn = new Map<string, Set<string>>();
  for (const d of done) {
    if (!d.line) continue;
    for (const who of d.people) {
      const set = workedOn.get(who.toLowerCase()) ?? new Set<string>();
      set.add(lineGroup(S, d.line));
      workedOn.set(who.toLowerCase(), set);
    }
  }
  const inLine = (name: string): boolean => {
    if (!pickedLine) return true;
    const lane = placementOf(name)?.lane;
    return (lane ? lineGroup(S, lane) === pickedLine : false) || !!workedOn.get(name.toLowerCase())?.has(pickedLine);
  };
  const HOW: Record<string, string> = {
    dragged: 'dragged to this lane on the board',
    order: 'allocated to an order on this line on the board',
    skills: "on this lane by the board's first placement — the first line of their Skills on ASSY_Operator",
  };
  const planCell = (name: string): string => {
    const p = placementOf(name);
    if (!S.crew) return '<td class="gray" title="The board\'s saved plan was not read">—</td>';
    if (!p || !p.lane) {
      // Say exactly what the saved plan holds, so a person the board shows on
      // a lane and this page does not can be traced to the record behind it.
      const r = roster.get(name.toLowerCase());
      const why = r?.placed
        ? `Dragged to "${r.placed}" on the board's saved plan (ASSY_Plans), which is no line. A move not yet saved on the board (its Save button) is not seen here.`
        : r?.line
          ? `Not dragged, on no order, and the first line of their Skills ("${r.line}") is no line.`
          : 'Not dragged, on no order, and no line in their Skills on ASSY_Operator.';
      return `<td class="gray" title="${escapeHtml(why)}">${r?.placed ? 'General (dragged)' : 'No line'}</td>`;
    }
    const line = S.layout.lineOf(p.lane)?.name ?? p.lane;
    const elsewhere = [...(workedOn.get(name.toLowerCase()) ?? [])].filter((l) => l !== lineGroup(S, p.lane!));
    return `<td class="kpi-plan-line" title="${escapeHtml(`Planned: ${HOW[p.how ?? 'skills']}${elsewhere.length ? `. Named on completions of ${elsewhere.map((l) => S.layout.lineOf(l)?.name ?? l).join(', ')} too` : ''}`)}">${escapeHtml(line)}${elsewhere.length ? ' <span class="kpi-exp">↗</span>' : ''}</td>`;
  };
  // A person's hours are decided day by day, as the chart's are: direct hours
  // attended on a day a timesheet of theirs covers, 8 h on any other day
  // they are named on a completion. Their leave is payroll's as well as the
  // board's.
  const att = attendanceView(S);
  const clock = att ? attendanceByEmployee(att.entries, S.from, S.to) : new Map<string, PersonAttendance>();
  const whole: Bucket = { key: S.from, label: '', from: S.from, to: S.to, partial: false };
  const effInput = { done, attendance: att?.entries ?? [], covered: att?.weeks ?? new Set<string>() };
  const clockOf = (name: string): PersonAttendance | null => {
    const id = roster.get(name.toLowerCase())?.employeeId;
    return id ? clock.get(id) ?? { direct: 0, indirect: 0, leave: 0, leaveDays: [] } : null;
  };
  // Leave inside the period: booked annual leave and days marked off on the
  // board, and the leave lines of the timesheets.
  const leaveDays = (name: string): string[] => [
    ...new Set([
      ...(roster.get(name.toLowerCase())?.leaveDays.filter((d) => d >= S.from && d <= S.to) ?? []),
      ...(clockOf(name)?.leaveDays ?? []),
    ]),
  ];
  const leaveIn = (name: string): number => leaveDays(name).length;
  const leaveCell = (name: string): string => {
    const days = leaveIn(name);
    return `<td class="num${days ? '' : ' gray'}">${days ? `${days} d` : '—'}</td>`;
  };
  /** Away all period: leave, and no direct hour on the timesheet (when there is one). */
  const onLeave = (name: string): boolean => leaveIn(name) > 0 && !((clockOf(name)?.direct ?? 0) > 0);
  const away = S.roster
    .filter((r) => !OFF_THE_FLOOR.test(r.position) && !notAssessed(S.layout, r.line) && !worked.has(r.name.toLowerCase()) && inLine(r.name))
    .map((r) => r.name)
    .sort((a, b) => Number(onLeave(b)) - Number(onLeave(a)) || a.localeCompare(b));
  const picked = (name: string): string =>
    person && person.toLowerCase() === name.toLowerCase() ? ' class="kpi-picked"' : '';
  const personCells = (p: (typeof people)[number]): string => {
    const employeeId = roster.get(p.name.toLowerCase())?.employeeId ?? '';
    const [pt] = personEfficiency(effInput, [whole], p.name, employeeId);
    const hours = pt.timesheetHours + pt.estimatedHours;
    const title =
      pt.basis === 'timesheet'
        ? 'Direct hours attended, from the timesheets'
        : pt.basis === 'mixed'
          ? `${h(pt.timesheetHours)} h from the timesheets + ${h(pt.estimatedHours)} h estimated (${PRODUCTIVE_HOURS_PER_PERSON} h a day named, on days no timesheet covers)`
          : `Estimated: ${PRODUCTIVE_HOURS_PER_PERSON} h for each day named on a completion${employeeId ? ' (no timesheet covers these days)' : ' (no EmployeeId on ASSY_Operator)'}`;
    return (
      `<td class="num${pt.basis === 'timesheet' ? '' : ' kpi-est'}" title="${title}">${h(hours)}${pt.basis === 'timesheet' ? '' : '*'}</td>` +
      cell(pct(pt.efficiency), colourClass(pt.efficiency, t.effGreen, t.effAmber))
    );
  };
  const awayText = (name: string): { text: string; cls: string; title: string } => {
    if (onLeave(name)) return { text: 'On leave', cls: 'kpi-leave', title: 'On leave in this period' };
    const c = clockOf(name);
    if (c && c.direct > 0) {
      return {
        text: `No completion · ${h(c.direct)} direct h`,
        cls: 'gray',
        title: 'At work on direct hours, and named on no confirmed completion in this period',
      };
    }
    if (c && c.indirect > 0) return { text: 'No completion · indirect only', cls: 'gray', title: 'Only indirect hours on the timesheet in this period' };
    return { text: 'No completion', cls: 'gray', title: 'Not on leave, and named on no confirmed completion in this period' };
  };
  const rows =
    people
      .filter((p) => inLine(p.name))
      .map(
        (p) => `<tr${picked(p.name)}><th>${nameButton(p.name, person)}</th>${planCell(p.name)}${cell(n(p.orders))}${cell(h(p.stdHours))}${cell(n(p.days))}${personCells(
          p,
        )}${leaveCell(p.name)}</tr>`,
      )
      .join('') +
    away
      .map((name) => {
        const a = awayText(name);
        return `<tr${picked(name) || ' class="kpi-away"'} title="${a.title}"><th>${nameButton(name, person)}</th>${planCell(name)}<td colspan="5" class="${a.cls}">${
          a.text
        }</td>${leaveCell(name)}</tr>`;
      })
      .join('');
  const warnings = [
    S.rosterWarning,
    S.attendanceError,
    S.historyError,
    ...(S.attendance?.errors.slice(0, 3) ?? []),
    att?.unmatched.length
      ? `${att.unmatched.length} on the timesheets with Assembly direct hours have no EmployeeId on ASSY_Operator (${att.unmatched.slice(0, 6).join(', ')}${
          att.unmatched.length > 6 ? '…' : ''
        }): their hours count for the whole floor only, so the line they work on reads high. Fill in their EmployeeId to fix it.`
      : '',
  ].filter(Boolean);
  const unusual = att ? unusualWorkTypes(att.entries) : [];
  const timedNote = `Efficiency = Std h ÷ Hours. Hours: direct hours attended on days a timesheet covers${
    att ? ` (${S.attendance!.files.length} in <code>Attendance</code>)` : ' (none read yet)'
  }, else ${PRODUCTIVE_HOURS_PER_PERSON} h a day named on a completion — * marks hours that are partly or wholly that estimate.${
    unusual.length ? ` Counted as work: ${unusual.map(escapeHtml).join(', ')}.` : ''
  }`;
  const leaveNote =
    foldNote('assembly.hours', 'How hours are counted', timedNote, 'kpi-chart-note') +
    warnings.map((w) => `<div class="kpi-chart-note">⚠ ${escapeHtml(w!)}</div>`).join('');
  const model = trendModel(S, done);
  return `<div class="assembly-people-grid">
    <h3 class="kpi-section-title apg-title-l">By person<span class="kpi-sub-note">${
      S.line
        ? `<b>${escapeHtml(S.layout.lineOf(S.line)?.name ?? S.line)}</b>: planned on it, or named on its completions · press the line's name again for everybody`
        : 'press a name to see their completions and weeks'
    }</span></h3>
    <h3 class="kpi-section-title apg-title-r">Efficiency<span class="kpi-sub-note">${au(S.from)} – ${au(S.to)} · ${
      S.person ? escapeHtml(S.person) : S.line ? escapeHtml(S.layout.lineOf(S.line)?.name ?? S.line) : 'every line'
    }</span></h3>
    <div class="apg-box-l">
      <div class="kpi-table-wrap">
        <table class="summary-table kpi-table assembly-people-table">
          <thead><tr>
            <th class="kpi-machine-head">Person</th>
            <th title="The line the Assembly board's plan has them on in this period — dragged there, allocated to an order on it, or the board's first placement from their Skills; General (dragged) or No line when on none — hover for the record behind it. Only the board's saved plan is read. ↗: named on another line's completions too. Hover for which.">Plan</th>
            <th title="Orders they are named on. An order three people finished is one order for each of them; its Std h is split three ways.">Orders</th>
            <th title="Their share of the standard hours of the orders they finished — an order finished by three people gives each a third">Std h</th>
            <th title="Days they are named on a completion">Days</th>
            <th title="Direct hours attended on days a timesheet covers (Total Duration at a Direct location, leave excepted), else ${PRODUCTIVE_HOURS_PER_PERSON} h for each day named on a completion (*)">Hours</th>
            <th title="Std h ÷ Hours">Efficiency</th>
            <th title="Days on leave in this period: booked annual leave, days marked off on the board, and leave lines on the timesheets">Leave</th>
          </tr></thead>
          <tbody>${rows || `<tr><td colspan="8" class="kpi-empty">${S.line ? 'Nobody is planned on this line or named on its completions in this period.' : 'Nobody is named on a completion in this period.'}</td></tr>`}</tbody>
        </table>
      </div>
    </div>
    ${trendCard(S, model)}
    <div class="apg-note-l">${leaveNote}</div>
    <div class="apg-note-r">${foldNote('assembly.chart', 'How to read the chart', trendNote(S, model), 'kpi-chart-note')}</div>
  </div>
    ${done.length ? `<h3 class="kpi-section-title">Completions${
      filterNote
        ? `<span class="kpi-filter">${shown.length} ${filterNote} <button type="button" class="kpi-filter-clear" data-clear-filter title="Show every completion">✕ Show all</button></span>`
        : '<span class="kpi-sub-note">press a line, a name or an order to narrow this list</span>'
    }</h3>
    <div class="kpi-table-wrap kpi-bookings">
      <table class="summary-table kpi-table">
        <thead><tr>
          ${sortHead(S, 'day', 'Completed')}${sortHead(S, 'job', 'Order')}${sortHead(S, 'part', 'Part')}
          ${sortHead(S, 'description', 'Description', "The part's description, its first six words (hover for all of it) — as the main table shows it on the order")}
          ${sortHead(S, 'line', 'Line')}
          ${sortHead(S, 'orderQty', 'Order qty', "The order's quantity: Planning1.csv's ProdQty, kept in ASSY_Planning's OrderQty and written onto the completion when it was confirmed; — when the board did not know it then")}
          ${sortHead(S, 'qty', 'Qty', "Quantity finished on this completion (Epicor's labour entries of the day) — hover for the order's total to date")}${sortHead(S, 'std', 'Std h')}
          ${person ? sortHead(S, 'share', 'Share', `${person}'s share: Std h ÷ the people who finished it`) : ''}
          ${sortHead(S, 'due', 'Due')}${sortHead(
            S,
            'mifot',
            'MIFOT',
            'Made In Full, On Time — judged on the day the order was finished in full: Yes on or before its Due Date, Late after it. A part delivered after the Due Date is Late already; one before it is In progress',
          )}${sortHead(S, 'done', 'Order done', "This day finished the order's whole quantity")}${sortHead(S, 'finishedBy', 'Finished by')}${sortHead(
            S,
            'confirmedBy',
            'Confirmed by',
          )}
        </tr></thead>
        <tbody>${shown
          .map(
            (d) => `<tr>
              <td>${au(d.day)}</td><td>${jobButton(d.job, filter.job)}</td><td>${escapeHtml(d.partNum)}</td>
              <td class="kpi-material"${describe(d) ? ` title="${escapeHtml(describe(d))}"` : ''}>${escapeHtml(firstWords(describe(d))) || '—'}</td><td>${escapeHtml(d.line)}</td>
              <td class="num">${d.orderQty ? n(d.orderQty) : '—'}</td>
              <td class="num"${d.doneToDate != null ? ` title="${escapeHtml(`${n(d.doneToDate)} done to date${d.orderQty ? ` of ${n(d.orderQty)}` : ''}`)}"` : ''}>${n(d.qty)}</td><td class="num">${h(d.stdHours)}</td>
              ${person ? `<td class="num">${share(d).toFixed(2)}</td>` : ''}
              <td>${d.due ? au(d.due) : '—'}</td>
              <td class="${d.onTime === null ? 'gray' : d.onTime ? 'green' : 'red'}"${mifotTitle(d)}>${
                d.onTime === null ? (d.due && !d.finished ? 'In progress' : '—') : d.onTime ? 'Yes' : 'Late'
              }</td>
              <td${d.assumedFull ? ` title="${ASSUMED_FULL}"` : ''}>${d.finished ? (d.assumedFull ? 'Yes*' : 'Yes') : '—'}</td>
              <td class="kpi-names">${d.people.map((p) => nameButton(p, person)).join('')}</td><td>${escapeHtml(d.confirmedBy)}</td>
            </tr>`,
          )
          .join('')}</tbody>${
          filterNote && shown.length
            ? `<tfoot><tr class="kpi-total"><th colspan="6">TOTAL</th><td class="num">${n(
                shown.reduce((a, d) => a + d.qty, 0),
              )}</td><td class="num">${h(shown.reduce((a, d) => a + d.stdHours, 0))}</td>${
                person ? `<td class="num">${shown.reduce((a, d) => a + share(d), 0).toFixed(2)}</td>` : ''
              }<td colspan="5"></td></tr></tfoot>`
            : ''
        }
      </table>
    </div>` : ''}`;
}

const ASSUMED_FULL =
  "Taken as finished in full: the order's quantity was not known when this was confirmed (neither the board nor ASSY_Planning held the order any more), nothing says it was a part, and it is the order's last completion in this period";

/** Why a Completions row's MIFOT reads as it does: a part (with what was left), or in full by assumption. */
function mifotTitle(d: CompletedOrderDay): string {
  const left = d.left
    ? `${d.left.qty.toLocaleString('en-AU')}${d.left.of ? ` of ${d.left.of.toLocaleString('en-AU')}` : ''} still to make after this day${
        d.doneToDate != null ? ` (${d.doneToDate.toLocaleString('en-AU')} reported to date)` : ''
      }`
    : '';
  if (!d.finished && d.due) {
    const what = `A part of the order${left ? `: ${left}` : ''}`;
    return ` title="${escapeHtml(d.day > d.due ? `${what} — delivered after its Due Date, so Late already` : `${what} — judged when the order is finished`)}"`;
  }
  if (d.assumedFull && d.due) return ` title="${escapeHtml(ASSUMED_FULL)}"`;
  return d.finished && d.due && d.orderQty && d.doneToDate != null
    ? ` title="${escapeHtml(`In full: ${d.doneToDate.toLocaleString('en-AU')} of ${d.orderQty.toLocaleString('en-AU')} reported by this day`)}"`
    : '';
}

/** An order number that narrows the Completions table to it when pressed. */
function jobButton(job: string, active: string | null): string {
  const on = active === job;
  return `<button type="button" class="kpi-job-link${on ? ' a' : ''}" data-job="${escapeHtml(job)}" title="${
    on ? 'Show every completion' : `Show ${escapeHtml(job)}'s completions`
  }">${escapeHtml(job)}</button>`;
}

/** The Assembly floor over From–To, as its page's TOTAL shows it. */
export interface AssemblyFloorTotals {
  stdHours: number;
  hours: number;
  /** Some of the hours are people × 8 h, no timesheet covering those days yet. */
  estimated: boolean;
}

const floorReads = new Map<string, { at: number; value: Promise<AssemblyFloorTotals> }>();

/**
 * The Assembly floor's Std h and hours over From–To — the same reads and the
 * same sums as KPIs · Assembly's TOTAL row and Efficiency chart — for the
 * factory's Efficiency on the PMD page. Kept 10 minutes per range: it reads
 * the completions, the roster and plan, the timesheets and CompletedJobs.csv.
 */
export function assemblyFloorTotals(dal: AssemblyDataLayer, from: string, to: string): Promise<AssemblyFloorTotals> {
  const key = `${from}|${to}`;
  const held = floorReads.get(key);
  if (held && Date.now() - held.at < 10 * 60 * 1000) return held.value;
  const value = (async (): Promise<AssemblyFloorTotals> => {
    const [rows, roster, attendance, history] = await Promise.all([
      dal.results(from, to),
      dal.roster ? dal.roster().catch(() => null) : Promise.resolve(null),
      dal.attendance ? dal.attendance().catch(() => null) : Promise.resolve(null),
      dal.history ? dal.history().catch(() => null) : Promise.resolve(null),
    ]);
    const S: PageState = {
      period: 'custom', from, to, rows, expanded: new Set(), person: null, line: null, job: null, sort: null,
      loading: false, error: '',
      roster: roster?.people ?? [], rosterWarning: null,
      layout: lineLayout(roster?.layout ?? undefined), crew: roster?.crew ?? null,
      attendance, attendanceError: '', history: history?.rows ?? null, historyError: '',
    };
    const done = assessedDays(S);
    const floor = rangeEfficiency(S, done).floor;
    return { stdHours: floor.stdHours, hours: pointHours(floor), estimated: floor.estimatedHours > 0 };
  })();
  floorReads.set(key, { at: Date.now(), value });
  value.catch(() => floorReads.delete(key));
  return value;
}

export async function renderAssemblyKpi(dal: AssemblyDataLayer): Promise<void> {
  const app = document.getElementById('app')!;
  const period: PeriodKey = chosen?.period ?? 'lastDay';
  const opening = period === 'custom' && chosen ? chosen : periodRange(period, new Date());
  const S: PageState = {
    period,
    from: opening.from,
    to: opening.to,
    rows: [],
    expanded: new Set(),
    person: chosenPerson,
    line: chosenLine,
    job: null,
    sort: chosenSort,
    loading: true,
    error: '',
    roster: [],
    rosterWarning: null,
    crew: null,
    layout: lineLayout(),
    attendance: null,
    attendanceError: '',
    history: null,
    historyError: '',
  };
  let request = 0;
  let trendObserver: ResizeObserver | null = null;

  function render(): void {
    const tabs =
      departmentTabs('assembly') +
      PERIODS.map(
        (p) =>
          `<button class="shift-btn${p.key === S.period ? ' a' : ''}" data-period="${p.key}">${escapeHtml(
            p.label,
          )}</button>`,
      ).join('');

    const done = assessedDays(S);
    const total = completionSummary(done);
    const staff = staffing(S, done);
    const eff = rangeEfficiency(S, done);
    // Lines with people planned and nothing finished still get a row.
    const order = S.layout.lines.filter((l) => !NOT_ASSESSED_LINES.has(l.key)).map((l) => l.name);
    const finishedLines = completionsByLine(done, order);
    const idle = [...staff.byLine.keys()]
      .filter((key) => !finishedLines.some((l) => l.line.toUpperCase() === key))
      .map((key) => ({ line: order.find((l) => l.toUpperCase() === key) ?? key, summary: completionSummary([]), orders: [] as typeof finishedLines[number]['orders'] }));
    const rank = (line: string): number => {
      const i = order.findIndex((l) => l.toUpperCase() === line.toUpperCase());
      return i < 0 ? order.length : i;
    };
    const lines = done.length || staff.byLine.size ? [...finishedLines, ...idle].sort((a, b) => rank(a.line) - rank(b.line)) : [];
    // An order's description: its own row's, else the export's for that order.
    const csvDescription = new Map((S.history ?? []).filter((r) => r.jobNum && r.description).map((r) => [r.jobNum!, r.description!]));
    const body = S.loading
      ? `<tr><td colspan="11" class="kpi-empty">Loading Assembly results…</td></tr>`
      : lines.length === 0
        ? `<tr><td colspan="11" class="kpi-empty">No confirmed completions in this period. They appear once a supervisor confirms who finished each order in the Assembly board's <b>✓ Completed</b> dialog.</td></tr>`
        : lines
            .map((line) => {
              const open = S.expanded.has(line.line);
              const toggle = line.orders.length
                ? `<button type="button" class="kpi-toggle" data-line="${escapeHtml(line.line)}" title="${open ? 'Hide' : 'Show'} the orders on this line">${
                    open ? '–' : '+'
                  }</button>`
                : '<span class="kpi-toggle-gap"></span>';
              return (
                `<tr${line.orders.length ? '' : ' class="kpi-idle" title="People planned on this line, and no completion confirmed in this period"'}><th>${toggle}${lineButton(S, line.line)}</th>${metricCells(line.summary, namesCell(line.summary.names, S.person, line.summary.tempNames), staff.byLine.get(line.line.toUpperCase()) ?? null, '', eff.byLine.get(line.line.toUpperCase()) ?? null)}</tr>` +
                (open
                  ? line.orders
                      .map(
                        (order) =>
                          `<tr class="kpi-sub"><th class="kpi-job-name" title="${escapeHtml(
                            order.partNum,
                          )}"><span class="kpi-job-plain">${escapeHtml(order.job)}</span></th>${metricCells(
                            order.summary,
                            namesCell(order.summary.names, S.person, order.summary.tempNames),
                            null,
                            order.description || csvDescription.get(order.job) || '',
                          )}</tr>`,
                      )
                      .join('')
                  : '')
              );
            })
            .join('');

    app.innerHTML = `
      <div class="kpi assembly-kpi">
        <div class="kpi-head">
          <div class="shift-tabs">${tabs}</div>
          <div class="kpi-range" title="Days the orders were completed">
            <label>From <input type="date" data-range="from" value="${escapeHtml(S.from)}"></label>
            <label>To <input type="date" data-range="to" value="${escapeHtml(S.to)}"></label>
          </div>
        </div>
        ${
          S.error
            ? `<div class="data-error-banner" role="alert"><b>⚠ Partial data only.</b> ${escapeHtml(
                S.error,
              )}</div>`
            : ''
        }
        ${S.loading ? '' : statTiles(total, eff.floor)}

        <div class="kpi-table-wrap">
          <table class="summary-table kpi-table assembly-kpi-table">
            <colgroup>
              <col class="kpi-col-machine">
              <col class="kpi-col-material">
              <col class="kpi-col-metric"><col class="kpi-col-metric"><col class="kpi-col-metric"><col class="kpi-col-metric">
              <col class="kpi-col-metric"><col class="kpi-col-metric"><col class="kpi-col-metric"><col class="kpi-col-metric">
              <col class="kpi-col-names">
            </colgroup>
            <thead><tr>
              <th class="kpi-machine-head">Line</th>
              <th title="The part's description, its first six words (hover for all of it) — on each order under a line; the same as the Completions list's Description">Description</th>
              <th title="Distinct orders with a completion in the period">Orders</th>
              <th title="Quantity Epicor shows finished">Qty</th>
              <th title="Standard hours of that quantity, as Epicor values it">Std h</th>
              <th title="A line and the TOTAL: people named on its completions / people the Assembly board's plan has on it (dragged to its lane, or allocated to its orders). An order: people named as having finished it.">People</th>
              <th title="A line and the TOTAL: direct hours from the timesheets on the days one covers (they arrive a week late), else the people named on its completions × ${PRODUCTIVE_HOURS_PER_PERSON} h (* = partly that estimate) — somebody named on two lines in a day has their day divided between them — a line they were alone on gets its Std h (100%) first, the rest goes to their other lines by orders, and lines alone needing ${PRODUCTIVE_HOURS_PER_PERSON} h or more split it by Std h, so they read the same efficiency — so the lines add up to the TOTAL; temporary help's hours on top (a temp's day counted once). Hover a figure for what it adds up. An order: people × ${PRODUCTIVE_HOURS_PER_PERSON} h, each for their share of the day when on several orders, and its temps' hours. The Efficiency chart's hours.">Used hours</th>
              <th title="Std h per ${PRODUCTIVE_HOURS_PER_PERSON} h of Used hours">Std h / person-day</th>
              <th title="Std h ÷ Used hours — on a line and the TOTAL, the Efficiency chart's figure for the whole of From–To">Efficiency</th>
              <th title="Made In Full, On Time: orders finished in full on or before their Due Date ÷ orders finished in full with a Due Date. Hover a figure for the late orders.">MIFOT</th>
              <th class="kpi-names-head" title="Who they are — press a name to see their completions below">Names</th>
            </tr></thead>
            <tbody>${body}</tbody>
            ${
              S.loading
                ? ''
                : `<tfoot><tr class="kpi-total"><th>TOTAL</th>${metricCells(total, undefined, staff.total, '', eff.floor)}</tr></tfoot>`
            }
          </table>
        </div>

        ${S.loading ? '' : detailTables(done, S)}

        ${foldNote('assembly.notes', 'How these figures are worked out', `
          <div><b>Late orders</b> = the orders finished in full in the period after their Due Date (hover for which); <b>Worked h</b> = the TOTAL's Used hours — timesheet direct hours, else people × ${PRODUCTIVE_HOURS_PER_PERSON} h (*), and temporary help's.</div>
          <div>Every figure comes from <code>ASSY_CompletedJobs</code>: one row per order finished on a day — what <code>CompletedJobs.csv</code> shows reported (every planner but PMD), once a supervisor has confirmed who finished it in the Assembly board's <b>✓ Completed</b> dialog. A big order finished over several days has a row for each day and is <b>one</b> order in every count.</div>
          <div><b>Qty</b> and <b>Std h</b> are Epicor's (<code>LaborDtl_LaborQty</code>, <code>LaborDtl_LaborHrs</code> — standard hours, not clocked time).</div>
          <div><b>Description</b> is the part's description, its first six words (hover for all of it), on each order under a line. <b>People</b> on a line and the TOTAL is <b>worked / planned</b>: worked = the people named on its completions in the period (the TOTAL counts each person once); planned = the people the Assembly board's plan has on that line — exactly as the board's lanes show them — the lane the supervisor dragged them to, else the line of the order they are allocated to that day (the line it was placed on, else the line its completions name), else the lane the board first put them on (the first line their <code>ASSY_Operator</code> Skills name), over the days of From–To — supervisors and managers excepted, leave included. Red: fewer worked than planned; hover for how many of the planned were on leave. A line with people planned and nothing confirmed still has a row. Press a line's name to see it alone on the Efficiency chart, to narrow By person to the people planned on it or named on its completions, and the Completions list to its orders. On an order, People is who finished it. Drag a column header's right edge to resize it; double-click the edge to reset.</div>
          <div><b>Used hours</b> on a line and the TOTAL = direct hours from the timesheets on the days one covers, else person-days × ${PRODUCTIVE_HOURS_PER_PERSON} h (* = partly that estimate), a person-day being one person named on at least one completion on one day — on a line, somebody named on two lines that day counts there for their share of the day — a line they were alone on gets its Std h first, so it reads 100%, and the rest of their ${PRODUCTIVE_HOURS_PER_PERSON} h goes to their other lines by the orders they finished on each; lines they were alone on that need ${PRODUCTIVE_HOURS_PER_PERSON} h or more between them share it by Std h, so all their lines read the same efficiency — so the lines add up to the TOTAL; temporary help's hours on top, a temp's day counted once however many orders they are on. Hover a Used hours figure for what it adds up. On an order: person-days × ${PRODUCTIVE_HOURS_PER_PERSON} h and its temps' hours, somebody on several orders that day counting on each for their share of it, so the orders add up to their line. <b>Std h / person-day</b> = Std h per ${PRODUCTIVE_HOURS_PER_PERSON} h of Used hours, and <b>Efficiency 🟢🟡🔴</b> = Std h ÷ Used hours — ${PRODUCTIVE_HOURS_PER_PERSON} h being the 07:00–15:30 shift less lunch — 🟢 ≥ ${ASSEMBLY_THRESHOLDS.effGreen}% · 🟡 ≥ ${ASSEMBLY_THRESHOLDS.effAmber}%. Per person, an order's Std h is shared equally among the people who finished it. It counts finished work only, so a day spent on an order finished on a later day earns nothing here.</div>
          <div><b>MIFOT 🟢🟡🔴</b> (Made In Full, On Time) = orders finished in full in the period on or before their <b>Due Date</b> ÷ orders finished in full with a Due Date. An order is judged once, on the day it was finished in full (<b>Order done</b>); hover a MIFOT figure for the orders finished late. In the Completions list's MIFOT column, a part of an order delivered after its Due Date is already <b>Late</b>, and one before it is <b>In progress</b> — 🟢 ≥ ${ASSEMBLY_THRESHOLDS.onTimeGreen}% · 🟡 ≥ ${ASSEMBLY_THRESHOLDS.onTimeAmber}%. <b>Order done</b> marks the day the order was finished in full: the quantity reported on it to that day reached its <b>Order qty</b> (Planning1.csv's ProdQty, kept in ASSY_Planning's OrderQty and written onto the completion when it was confirmed); the quantity reported is CompletedJobs.csv's LaborQty; or, when the order's quantity is not known at all, its last completion in the period — nothing says it was a part (<b>Yes*</b>). Only a completion with something of the order left after it is a part (<b>In progress</b>; hover for how much was left).</div>
          <div><b>By person</b> lists everyone on <code>ASSY_Operator</code> (supervisors and managers excepted). <b>Plan</b> is the line the board's plan has them on (hover for why — dragged, an order, or their Skills; ↗ named on another line's completions too). <b>Leave</b> is the days they are on leave in the period — booked annual leave (<code>PlannedAnnualLeave</code>), days marked off on the board, and the leave lines of payroll's timesheets. Somebody named on no confirmed completion is <b>On leave</b> when they have leave and no direct hour in the period, else <b>No completion</b> (with their direct hours when the timesheets have them; indirect-only time is No completion too).</div>
          <div><b>Timesheets</b> are payroll's weekly exports in the <code>Attendance</code> folder beside Planning.csv (sheet <code>Export</code>), matched to people by <code>EmployeeId</code> on ASSY_Operator. <b>Direct h</b> = Total Duration of the lines at a Direct location (the 54-minute break already out of it), leave and Indirect excepted. By person's <b>Hours</b> are a person's direct hours on the days a timesheet of theirs covers, and ${PRODUCTIVE_HOURS_PER_PERSON} h for each other day they are named on a completion (marked *); their Efficiency is Std h ÷ Hours. <b>Efficiency</b> (the chart) covers From–To in days (up to 14 days), weeks (up to 26 weeks) or months: Std h of the confirmed completions ÷ hours, by line — the same figures as the main table's lines and TOTAL — on a day a timesheet covers, the direct hours attended (a person's hours go to their line on the board, else the first line of their Skills); on any other day, the people confirmed on that day's completions × ${PRODUCTIVE_HOURS_PER_PERSON} h (hollow points).</div>
          <div><b>Last 24h</b> is the last working day before today (Friday to Sunday on a Monday); <b>Last Week</b> is Monday to Sunday of the week before this one.</div>
          <div>Press "+" on a line to see the orders behind its figures. Press a line's name to narrow the chart, By person and the Completions list to it. Press a name, or an order number in the Completions list, to narrow that list to it (a name also puts that person on the chart); filtered by a person, it adds their <b>Share</b> of each order (Std h ÷ the people who finished it), which is what their row in By person adds up. ✕ Show all lets go of every one of them.</div>
        `)}
      </div>`;
    wire();
    resizableColumns(app.querySelector<HTMLTableElement>('.assembly-kpi-table'), 'mes.assemblyKpi.columns.v2');
    trendObserver?.disconnect();
    trendObserver = S.loading ? null : drawTrend(app, trendModel(S, assessedDays(S)));
  }

  function wire(): void {
    app.querySelectorAll<HTMLButtonElement>('[data-period]').forEach((b) =>
      b.addEventListener('click', () => {
        S.period = b.dataset.period as PeriodKey;
        const range = periodRange(S.period, new Date());
        S.from = range.from;
        S.to = range.to;
        void load();
      }),
    );
    app.querySelectorAll<HTMLInputElement>('[data-range]').forEach((input) =>
      input.addEventListener('change', () => {
        // Editing either bound is a window of its own; the preset tabs let go.
        S.period = 'custom';
        if (input.dataset.range === 'from') S.from = input.value;
        else S.to = input.value;
        void load();
      }),
    );
    // A name or an order narrows the Completions table; pressing it again,
    // or ✕ Show all, lets go. Nothing is read again for it.
    app.querySelectorAll<HTMLButtonElement>('[data-person]').forEach((b) =>
      b.addEventListener('click', () => {
        const name = b.dataset.person!;
        S.person = S.person?.toLowerCase() === name.toLowerCase() ? null : name;
        chosenPerson = S.person;
        // A person picked goes on the chart; a line picked still narrows By
        // person, and comes back on the chart when the person is let go.
        render();
      }),
    );
    app.querySelectorAll<HTMLButtonElement>('[data-job]').forEach((b) =>
      b.addEventListener('click', () => {
        const job = b.dataset.job!;
        S.job = S.job === job ? null : job;
        render();
      }),
    );
    // A Completions column head sorts the list by it; pressed again, the other way.
    app.querySelectorAll<HTMLElement>('[data-c-sort]').forEach((th) => {
      const sortBy = (): void => {
        S.sort = chosenSort = nextCompletionSort(S.sort, th.dataset.cSort as CompletionSortKey);
        render();
        app.querySelector<HTMLElement>(`[data-c-sort="${th.dataset.cSort}"]`)?.focus({ preventScroll: true });
      };
      th.addEventListener('click', sortBy);
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          sortBy();
        }
      });
    });
    app.querySelector<HTMLButtonElement>('[data-person-clear]')?.addEventListener('click', () => {
      S.person = null;
      chosenPerson = null;
      S.line = chosenLine = null;
      render();
    });
    app.querySelectorAll<HTMLButtonElement>('[data-line-pick]').forEach((b) =>
      b.addEventListener('click', () => {
        const key = b.dataset.linePick!;
        S.line = chosenLine = S.line === key ? null : key;
        if (S.line) S.person = chosenPerson = null;
        render();
      }),
    );
    app.querySelector<HTMLButtonElement>('[data-clear-filter]')?.addEventListener('click', () => {
      S.person = null;
      chosenPerson = null;
      S.job = null;
      S.line = chosenLine = null;
      render();
    });
    app.querySelectorAll<HTMLButtonElement>('[data-line]').forEach((b) =>
      b.addEventListener('click', () => {
        const line = b.dataset.line!;
        if (S.expanded.has(line)) S.expanded.delete(line);
        else S.expanded.add(line);
        render();
      }),
    );
  }

  async function load(): Promise<void> {
    chosen = { period: S.period, from: S.from, to: S.to };
    const current = ++request;
    S.loading = true;
    S.error = '';
    render();
    try {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(S.from) || !/^\d{4}-\d{2}-\d{2}$/.test(S.to)) {
        throw new Error('Choose both dates.');
      }
      if (S.from > S.to) throw new Error('From must be on or before To.');
      const rows = await dal.results(S.from, S.to);
      if (current !== request || !app.isConnected) return;
      S.rows = rows;
    } catch (e) {
      if (current !== request || !app.isConnected) return;
      S.rows = [];
      S.error = e instanceof Error ? e.message : String(e);
    }
    S.loading = false;
    render();
  }

  /** The roster, the timesheets and the export: read once a visit, whatever the period. */
  async function loadContext(): Promise<void> {
    const reason = (r: PromiseRejectedResult): string => (r.reason instanceof Error ? r.reason.message : String(r.reason));
    const [roster, attendance, history] = await Promise.allSettled([
      dal.roster ? dal.roster() : Promise.resolve({ people: [], warning: null, layout: null, crew: null }),
      dal.attendance ? dal.attendance() : Promise.resolve(null),
      dal.history ? dal.history() : Promise.resolve(null),
    ]);
    if (!app.isConnected) return;
    if (attendance.status === 'fulfilled') S.attendance = attendance.value;
    else S.attendanceError = `Timesheets not read (${reason(attendance)}): efficiency stays on person-days.`;
    if (history.status === 'fulfilled') {
      S.history = history.value?.rows ?? null;
      S.historyError = history.value?.errors[0] ?? '';
    } else S.historyError = `CompletedJobs.csv not read (${reason(history)}): orders not placed on a line by hand take no line from it.`;
    if (roster.status === 'fulfilled') {
      S.roster = roster.value.people;
      S.rosterWarning = roster.value.warning;
      if (roster.value.layout) S.layout = lineLayout(roster.value.layout);
      S.crew = roster.value.crew ?? null;
    } else {
      S.rosterWarning = `ASSY_Operator not read (${roster.reason instanceof Error ? roster.reason.message : String(roster.reason)}): nobody without a completion is listed.`;
    }
    if (!S.loading) render();
  }

  void loadContext();
  await load();
}
