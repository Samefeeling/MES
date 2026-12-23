import { breakdownStops, isSafetyCode, pressRunHours, reliabilityOf, type BreakdownStop } from '../core/stops';
import { correctionsOf, figureChanges, type Correction } from '../core/audit';
import { PRODUCTIVE_HOURS_PER_PERSON as ASSEMBLY_DAY_H } from '../core/assembly-metrics';
import type { AssemblyDataLayer } from '../types/assembly';
import { assemblyFloorTotals, renderAssemblyKpi, type AssemblyFloorTotals } from './assembly-kpi';
import { departmentTabs } from './kpi-nav';
import { foldNote } from './kpi-fold';
import type { PmdDataLayer } from '../dal';
import type {
  DieMaster,
  Machine,
  ParetoSlice,
  PlanningOrder,
  ProductionRecord,
  DowntimeEvent,
  RejectEvent,
  ShiftCode,
  StatusCode,
} from '../types';
import {
  NO_DIE,
  chartFilterOn,
  dieOfJob,
  downtimeParetoOf,
  inChartFilter,
  nextPick,
  rejectParetoOf,
  dieRanking,
  sortDies,
} from '../core/reject-pareto';
import { pieceKgByDie, pieceWeight, type PieceWeight } from '../core/part-weight';
import { planListText, type PlanLine, type PlanProduct } from '../core/plan-list';
import { dieLookup, planningOrderMatchesMachine } from '../core/schedule';
import { aggregate, countSetupEvents, type Kpi } from '../core/metrics';
import { repairFromHistory } from '../core/order-history';
import { markUnsignedLines, shiftsAwaitingSignOff, unsignedLabel, unsignedTuples, type UnsignedTuple } from '../core/unsigned';
import {
  COLOR_CHANGE_STD_HRS,
  DIE_CHANGE_STD_HRS,
  INSERT_CHANGE_STD_HRS,
  setupJudgement,
  setupStandardHours,
  HOT_STAMP_DEFAULT_MINUTES_PER_PIECE,
} from '../core/standards';
import {
  attainmentOfTuples,
  withStandardHours,
  withStandbyPress,
  idleShiftTuples,
  kpiComparisonLabel,
  kpiComparisonMode,
  keptPlanTuples,
  keptShiftTuples,
  scheduleTuplesForShift,
  savedPlanMissing,
  savedPlanLines,
  savedScheduleTuples,
  type AttainmentTuple,
  type KpiAttainment,
  type SavedShiftPlan,
} from '../core/kpi-attainment';
import {
  OVERTIME_SHARE, crewSize, firstName, floorStaffing, operatorsOf, pressCrewsByShift, rosterOf, shiftStaffing, unattendedPresses,
  type Roster, type Staffing,
} from '../core/crew';
import {
  DEFAULT_KPI_THRESHOLDS,
  loadKpiThresholds,
  planColourClass,
  saveKpiThresholds,
  type KpiThresholds,
} from '../core/kpi-thresholds';
import {
  buildShiftId,
  currentShift,
  dateKey,
  parseShiftId,
  previousShift,
  shiftBounds,
  slotTimeRange,
  SHIFTS,
  SLOT_MINUTES,
} from '../core/shifts';
import { closeModal, escapeHtml, openModal } from './modal';
import { toast } from './toast';
import {
  renderBoxPlotChart,
  renderHoursOeeChart,
  renderOutputByShiftChart,
  axisBreak,
  OUTPUT_AXIS_BREAK,
  renderParetoByShiftChart,
  renderParetoStackedChart,
  renderParetoChart,
  renderUtilizationByMachineChart,
  renderUtilizationChart,
  utilMonthName,
  SHIFT_COLORS,
  type BoxSeries,
} from './charts';
import {
  UTILIZATION_HOURS_PER_SHIFT,
  UTILIZATION_FIRST_FULL_MONTH,
  UTILIZATION_HOURS_PER_WEEKDAY,
  UTILIZATION_PRESSES,
  UTILIZATION_TOTAL,
  financialYearMonths,
  machineUtilization,
  totalUtilization,
  type UtilizationMonth,
  type UtilizationSeries,
} from '../core/utilization';
import {
  collectChangeoverEvents,
  collectSetupEvents,
  dieChangeoverMedians,
  CHANGEOVER_LABELS,
  type ChangeoverEvent,
  type ChangeoverKind,
  type SetupEvent,
} from '../core/changeover';
import {
  monthOf,
  monthLabel,
  rollUpByMonth,
  spansMonths,
  type ChartBucket as CoreChartBucket,
  type ChartShiftCell,
  type DisplayBucket,
} from '../core/chartrollup';
import { parseHandover } from '../core/handover';
import {
  buildImpwDraft,
  IMPW_IMPROVEMENT_TYPES,
  IMPW_COORDINATOR,
  impwDateFromDescription,
  impwInputDateToIso,
  impwIsoToInputDate,
  IMPW_TYPES,
  IMPW_OTHERS,
  matchImpwOption,
  detectImpwFindings,
  foldBreakdowns,
  impwDraftIssues,
  impwMangoDate,
  impwPlainText,
  impwTicketFromHandovers,
  yieldPctOf,
  EMPTY_IMPW_SITE,
  EMPTY_OPTION,
  IMPW_DESCRIPTION_MAX,
  IMPW_DETAILS_MAX,
  IMPW_RECORD_ROWS,
  type ImpwDraft,
  type ImpwFinding,
  type ImpwRaiser,
  type ImpwRecord,
  type ImpwRecordGroup,
  type ImpwSiteConfig,
  type ImpwSlice,
  type ImpwTarget,
  type MangoOption,
} from '../core/impw';
import {
  clearMangoConnection,
  fetchImpwOptions,
  fetchImpwRecord,
  isMangoConfigured,
  loadMangoConnection,
  mangoCreateUrl,
  mangoSignIn,
  saveMangoConnection,
  submitImpwToMango,
  DEFAULT_MANGO_CONNECTION,
  type MangoConnection,
} from './mango-api';
import { STATUS_MAP } from '../core/status';
import { bdLabelFor } from '../core/breakdown';
import { isSupervisor } from './supervisor-auth';
import { applyMachineFilter, pressColorOf, renderOperatorSection, wireOperatorSection, type OperatorView } from './kpi-operators';
import {
  mountTracePanel,
  renderJobTraceCards,
  unmountTracePanel,
  type TracePanelView,
} from './trace';

/**
 * The hot-stamping ("Hstamp") press is a distinct secondary process, so its
 * output is broken out as its own category subtotal in the KPI TOTAL block
 * rather than lumped into "Other". Matches on machine code OR display name,
 * normalised (lower-cased, spaces / hyphens / underscores stripped) so it
 * works whichever the tenant used — "Hstamp", "HStamp", "Hot Stamp",
 * "Hot-Stamping". The demo "HS" (High-Speed Press) deliberately does NOT
 * match: neither "hshighspeedpress" contains "hstamp" nor "hotstamp".
 */
export function isHotStampMachine(m: Pick<Machine, 'machineCode' | 'displayName'>): boolean {
  const norm = `${m.machineCode} ${m.displayName}`.toLowerCase().replace(/[\s_-]/g, '');
  return norm.includes('hstamp') || norm.includes('hotstamp');
}

// Management KPI view (`#/kpi`) for daily / weekly / monthly meetings.
// Per-machine OEE, output, reject, run/down/setup hours, plus a per-shift
// breakdown (Day / Afternoon / Night) under each machine row.

type PeriodKey = 'last3' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'custom';
type KpiPageView = 'metrics' | TracePanelView;

// Two presets the meetings actually use (Last Week: the last full week,
// Monday to Sunday); any other window is picked
// directly on the always-visible From/To inputs (which is what 'custom'
// is now — no tab). periodRange still understands the removed keys, so
// nothing breaks if one comes back.
const PERIODS: Array<{ key: PeriodKey; label: string }> = [
  { key: 'last3', label: 'Last 24h' },
  { key: 'lastWeek', label: 'Last Week' },
];

const SHIFT_ORDER: ShiftCode[] = SHIFTS.map((s) => s.code);

export interface HandoverEntry {
  jobNumber: string;
  shiftId: string;
  machine: string;
  mold: string;
  material: string;
  method: string;
}

interface ShiftAgg {
  output: number;
  reject: number;
  /** Good ÷ (Good + Reject) in kilograms: `goodKg` / `rejectKg` below. */
  yieldPct: number;
  /** Each order's pieces × what one weighs (core/part-weight), so parts of
   *  different sizes add up; `estimatedKg` is how much of the two rests on
   *  a press-tonnage estimate, the die having no PartWeight. */
  goodKg: number;
  rejectKg: number;
  estimatedKg: number;
  /** What the plan asked for in this slice — the Output tooltip. */
  plan: PlanLine[];
  runHrs: number;
  downHrs: number;
  setupHrs: number;
  dieHrs: number;
  colorHrs: number;
  insertHrs: number;
  /** S slots × 0.5h — warm-up, its own column next to Down h. */
  startupHrs: number;
  /** Distinct shifts rolled into this slice, so Reject can be judged per
   *  shift rather than against a total whose size depends on how wide the
   *  row is. */
  shifts: number;
  /** What the output was worth in standard hours at the planned rate
   *  (Σ good ÷ JobOper_ProdStandard), and how many jobs carried a rate at all.
   *  Carried as ingredients rather than as a percentage so a rolled-up row is
   *  the ratio of the sums — a month with one busy week and three quiet ones
   *  reads as the month it was, not as the mean of four percentages.
   *  Efficiency's denominator is `runHrs`, above. */
  unratedRunHrs: number;
  stdHours: number;
  ratedJobs: number;
  /** The part of `stdHours` at the hot-stamp default (2 min a piece): runs
   *  whose plan gave no standard. Said in the Efficiency tooltip. */
  defaultStdHours?: number;
  /** Comparison numerator: Good capped at each order's plan (Last 24h), or
   *  the credited pieces each signed shift saved (wider periods). In the
   *  equal-weight fallback (no SchedulePlan yet) it is a sum of shift %s. */
  attainedOutput: number | null;
  /** Comparison denominator: the pieces planned, summed once per line. */
  expOutput: number | null;
  /** Schedule Adherence itself: standard hours earned ÷ standard hours
   *  planned (pieces × standard hours per piece), which add up across
   *  parts, presses, shifts and days where pieces do not. */
  attainedHrs: number | null;
  expHrs: number | null;
  comparisonCovered: number;
  comparisonTotal: number;
  /** Good made on orders the plan did not have on this press in this shift —
   *  outside the comparison, reported beside it. */
  unscheduledOutput: number;
  /** Plan lines of shifts nobody has signed off: planned, nothing credited
   *  until they are (AttainmentTuple.unsigned). */
  unsignedLines: number;
  /** Wider periods: machine-shifts with no signed production, counted at
   *  their plan with nothing credited (idleShiftTuples). */
  idleLines: number;
  /** Plan lines of a shift's standby press (AttainmentTuple.standby): more
   *  presses planned than the shift had people to run, so this plan is not
   *  counted — and the standard hours it would have asked for. */
  standbyLines: number;
  standbyHrs: number;
  /** Wider periods: machine-shifts read from the plan sign-off saved, and
   *  order-shifts signed before it was saved, which use their ShiftTarget. */
  savedLines: number;
  fallbackLines: number;
  /** Standard changeover allowances (changeovers × standard duration,
   *  one changeover per order — see countSetupEvents).
   *  null = not computed for this slice; numbers colour the Die / Colour /
   *  Insert hour cells red-amber-blue against the actuals. */
  dieStdHrs: number | null;
  colorStdHrs: number | null;
  insertStdHrs: number | null;
}

interface JobAgg {
  jobNumber: string;
  partDescShort: string;
  color: ColorTag;
  agg: ShiftAgg;
  /** Operators named on the order's sheets (full names). */
  operators: string[];
  /** Epoch ms the order last came off the press inside the window; null
   *  when it has no slot with a status. Orders are listed by this. */
  lastRunAt: number | null;
}

interface ColorTag {
  name: string;
  /** CSS colour for the swatch; '' = let CSS pick the neutral. */
  hex: string;
  neutral: boolean;
}

/**
 * Match a colour word in a part description so the KPIs can show a swatch
 * + label per job. Order matters — compound names (e.g. "Navy", "Charcoal")
 * must come before their generic root ("Blue", "Black") otherwise the
 * generic eats the match. Hex values pick legible-on-white swatches.
 */
const COLOR_KEYWORDS: Array<{ kw: RegExp; name: string; hex: string }> = [
  { kw: /\bcharcoal\b/i, name: 'Charcoal', hex: '#374151' },
  { kw: /\bgraphite\b/i, name: 'Graphite', hex: '#4b5563' },
  { kw: /\bivory\b/i, name: 'Ivory', hex: '#f5e7c4' },
  { kw: /\bcream\b/i, name: 'Cream', hex: '#fff4d6' },
  { kw: /\bbeige\b/i, name: 'Beige', hex: '#e6d3a3' },
  { kw: /\btan\b/i, name: 'Tan', hex: '#d2b48c' },
  { kw: /\bnavy\b/i, name: 'Navy', hex: '#14467c' },
  { kw: /\bsky\b/i, name: 'Sky', hex: '#7dd3fc' },
  { kw: /\bturquoise\b/i, name: 'Turquoise', hex: '#06b6d4' },
  { kw: /\bteal\b/i, name: 'Teal', hex: '#0d9488' },
  { kw: /\bcyan\b/i, name: 'Cyan', hex: '#22d3ee' },
  { kw: /\bblue\b/i, name: 'Blue', hex: '#2563eb' },
  { kw: /\bmaroon\b/i, name: 'Maroon', hex: '#7f1d1d' },
  { kw: /\bburgundy\b/i, name: 'Burgundy', hex: '#9b1c31' },
  { kw: /\bcrimson\b/i, name: 'Crimson', hex: '#dc2626' },
  { kw: /\bscarlet\b/i, name: 'Scarlet', hex: '#ef4444' },
  { kw: /\bred\b/i, name: 'Red', hex: '#dc2626' },
  { kw: /\borange\b/i, name: 'Orange', hex: '#f97316' },
  { kw: /\bamber\b/i, name: 'Amber', hex: '#f59e0b' },
  { kw: /\byellow\b/i, name: 'Yellow', hex: '#eab308' },
  { kw: /\blime\b/i, name: 'Lime', hex: '#84cc16' },
  { kw: /\bolive\b/i, name: 'Olive', hex: '#65a30d' },
  { kw: /\bgreen\b/i, name: 'Green', hex: '#16a34a' },
  { kw: /\bmagenta\b/i, name: 'Magenta', hex: '#d946ef' },
  { kw: /\bviolet\b/i, name: 'Violet', hex: '#7c3aed' },
  { kw: /\bpurple\b/i, name: 'Purple', hex: '#9333ea' },
  { kw: /\bindigo\b/i, name: 'Indigo', hex: '#4338ca' },
  { kw: /\bpink\b/i, name: 'Pink', hex: '#ec4899' },
  { kw: /\bbrown\b/i, name: 'Brown', hex: '#92400e' },
  { kw: /\bchocolate\b/i, name: 'Chocolate', hex: '#7c2d12' },
  { kw: /\bblack\b/i, name: 'Black', hex: '#111827' },
  { kw: /\bwhite\b/i, name: 'White', hex: '#f9fafb' },
  { kw: /\bsilver\b/i, name: 'Silver', hex: '#cbd5e1' },
  { kw: /\bgold\b/i, name: 'Gold', hex: '#d4af37' },
  { kw: /\b(grey|gray)\b/i, name: 'Grey', hex: '#6b7280' },
];

function detectColor(desc: string): ColorTag {
  if (desc) {
    for (const c of COLOR_KEYWORDS) {
      if (c.kw.test(desc)) return { name: c.name, hex: c.hex, neutral: false };
    }
  }
  return { name: 'neutral', hex: '', neutral: true };
}

/**
 * PMD_ProductDieColor (per-Part # die / paint hex) wins over the
 * keyword scan above. The list captures the authoritative shop-floor
 * colour where the description text might be ambiguous ("Postura
 * Standard" doesn't say what colour it is). Keyword fallback covers
 * parts that aren't in the list yet.
 */
function colorForJob(
  partNumber: string,
  desc: string,
  dieColors: Map<string, { hex: string; name: string }>,
): ColorTag {
  // Lookup is keyed by upper-trim Part # so case / whitespace drift
  // between PMD_ProductDieColor and the production / planning sources
  // can't drop the match.
  const direct = partNumber ? dieColors.get(partNumber.trim().toUpperCase()) : undefined;
  if (direct?.hex) {
    return { name: direct.name || direct.hex, hex: direct.hex, neutral: false };
  }
  return detectColor(desc);
}

interface KpiRow {
  machineCode: string;
  /** One period-wide Handover collection for this machine. Handover is
   *  intentionally not part of ShiftAgg: carrying it through every metric
   *  aggregation made the same note appear on machine, shift, order, job,
   *  and category rows. */
  handovers: HandoverEntry[];
  total: ShiftAgg;
  byShift: Record<ShiftCode, ShiftAgg>;
  /** Operators named on the press's sheets, over the period and by shift. */
  operators: string[];
  operatorsByShift: Record<ShiftCode, string[]>;
  /** Per (shift, job) breakdown for the 3rd-level expansion. */
  jobsByShift: Record<ShiftCode, JobAgg[]>;
  /** Per-Job# rollup across every shift in the selected period — drives
   *  the "> Orders" toggle on the machine row. Sorted by output desc. */
  byJobTotal: JobAgg[];
  /** Order-shifts of the period booked and not signed off (core/unsigned). */
  unsigned: UnsignedTuple[];
}

interface KpiState {
  /**
   * The Assembly floor's Std h and hours over the same days, for the
   * factory's Efficiency tile; null while read (or with no Assembly source).
   */
  factory?: AssemblyFloorTotals | { error: string } | null;
  /** KPI periods plus the two operational panels moved from Trace. */
  view: KpiPageView;
  period: PeriodKey;
  /** Custom range bounds (YYYY-MM-DD), used only when period === 'custom'.
   *  Default to a sensible last-7-days window so the first render isn't
   *  empty. */
  customFrom: string;
  customTo: string;
  /** Editable colour thresholds (supervisor-tunable, localStorage). */
  thresholds: KpiThresholds;
  machines: Machine[];
  loading: boolean;
  rows: KpiRow[];
  chartBuckets: ChartBucket[];
  /** YYYY-MM of the rolled-up months the user has opened to daily bars.
   *  Only consulted when the range crosses a month boundary; the newest
   *  month in the range is always daily and never appears here. Shared by
   *  both trend charts — they are two readings of the same days, and
   *  letting them disagree would just invite comparing May against
   *  15 May. */
  expandedMonths: Set<string>;
  /** Machine codes whose shift sub-rows are hidden. */
  collapsed: Set<string>;
  /** "${mc}|${shiftCode}" pairs whose Job#+Part rows are revealed. Default
   *  collapsed so the table stays compact; the operator clicks the row's
   *  ▸ chevron to drill into the per-job split. */
  jobsExpanded: Set<string>;
  /** Machine codes whose per-Job# (across shifts) rollup is revealed —
   *  toggled by the > chevron on the machine row, independent of the
   *  shift breakdown. */
  ordersExpanded: Set<string>;
  /** Floor-wide totals split by PMD_ProductDieColor.Category (e.g.
   *  "Battens"), rendered as subtotal rows above the grand TOTAL.
   *  Parts without a category land in "Other". */
  catTotals: Array<{ category: string; agg: ShiftAgg }>;
  /** The same subtotals for one kind of shift — what the table shows
   *  while `shiftFilter` is set. A category with nothing made and nothing
   *  planned on that shift is left out. */
  catTotalsByShift: Record<ShiftCode, Array<{ category: string; agg: ShiftAgg }>>;
  /** The table's shift filter (the drop-down in its Machine header):
   *  every row then carries that shift's figures only. null = all three.
   *  The tiles and charts stay on the whole period. */
  shiftFilter: ShiftCode | null;
  /** Reject quantity per RejectCode, sliced floor-wide and per machine.
   *  Quantity + shift come directly from PMD_Rejects; the human label is
   *  resolved by RejectCode from PMD_RejectCategories. RejectCategory on
   *  the event row is preserved separately as MachineStatus context so R
   *  rejects can be distinguished from Startup/changeover scrap. Sorted
   *  value-descending. */
  rejectPareto: { floor: ParetoSlice[]; byMachine: Map<string, ParetoSlice[]> };
  /** Breakdown downtime hours per BDCode, sliced the same way. Sourced
   *  from PMD_BreakDownlog (label = breakdown cause from the taxonomy). */
  downtimePareto: { floor: ParetoSlice[]; byMachine: Map<string, ParetoSlice[]> };
  /** Reject code → human description (PMD_RejectCategories, e.g. D01 →
   *  "ShortShot"), so the Reject drill spells the codes out. */
  rejectDescByCode: Map<string, string>;
  /** Every D/C/I changeover and B breakdown in the window, floor-wide.
   *  Feeds the supervisor-only duration box plot — which draws only the
   *  non-hot-stamp events, see hstampCodes — and the die-median import,
   *  which still wants the lot. */
  changeoverEvents: ChangeoverEvent[];
  /** Breakdown stops of the window, signed off or not (core/stops). */
  stops: BreakdownStop[];
  /** Hours each press ran in the window, signed off or not. */
  pressRunHrs: Map<string, number>;
  /** Signed shifts reopened in the window (PMD_AuditLog); null when unread. */
  corrections: Correction[] | null;
  /** Machine codes of the hot-stamping press(es). Their stoppages are
   *  drawn on their own chart instead of the floor-wide one. */
  hstampCodes: Set<string>;
  /** Hot-stamp setups, one per order per shift, with the setup codes
   *  folded together. Feeds the Hstamp setup-by-shift box plot. */
  hstampSetupEvents: SetupEvent[];
  /** jobNumber → DieNumber, resolved order → part → PMD_ProductDieColor.
   *  Lets a die change be attributed to the tool it fitted. */
  dieByJob: Map<string, string>;
  /** Order (trimmed, upper-cased) → its part and description, for the
   *  Output tooltip. */
  productByJob: Map<string, PlanProduct>;
  /** DieNumber → the die's name (PMD_ProductDieColor.Die), for the Reject
   *  Pareto's Die# filter. */
  dieNameByNumber: Map<string, string>;
  /** The reject entries of the window, every press — the Reject Pareto is
   *  built from them on the page so its filters need no new read. null
   *  when the backend cannot list them (the chart then has no filters). */
  rejectEvents: RejectEvent[] | null;
  /** The breakdowns of the window, every press, for the Downtime Pareto
   *  under the chart filter. null when the backend cannot list them. */
  downtimeEvents: DowntimeEvent[] | null;
  /** Each press's work per order, day and shift — what the Output and
   *  Hours charts are summed from when the chart filter is on. */
  chartCells: ChartCell[];
  /** Presses and dies the four charts are narrowed to; empty is every one. */
  chartMachines: Set<string>;
  chartDies: Set<string>;
  /** Every (machine, shift) in the window, measured against the KPI rules
   *  — the input the Mango IMPW findings are detected from. */
  impwSlices: ImpwSlice[];
  /** Shifts that broke a rule, worst first. One per (machine, shift). */
  impwFindings: ImpwFinding[];
  /** The supervisor-only operator tables: per-operator output and the
   *  stoppages over their limits, plus which operator is charted. */
  ops: OperatorView;
  /** Wider periods, before PMD_Production.SchedulePlan existed: some signed
   *  shift saved only its %, so every shift counts once (savedScheduleTuples). */
  equalWeight: boolean;
  /** Everybody on the signed sheets of the period, and by shift. */
  /** Who is rostered on which shift (the People lists) — what tells
   *  somebody on overtime from the shift's own people. */
  roster: Roster;
  staff: Staffing;
  staffByShift: Record<ShiftCode, Staffing>;
  /** Yes / No already recorded against a finding, by its key. */
  impwDecisions: Map<string, ImpwDecision>;
  /** The plant's answers to Mango's placement fields and option lists,
   *  remembered after the first ticket. */
  impwSite: ImpwSiteConfig;
  /** The tenant's Type of Improvement / Coordinator lists, once Mango has
   *  been asked for them. Null until the first ticket dialog fetches them;
   *  kept for the rest of the meeting so a second ticket opens instantly. */
  impwOptions: { typeOfImprovement: MangoOption[]; coordinator: MangoOption[] } | null;
  /** Whether the actions list also shows the ones already decided. */
  impwShowDecided: boolean;
  /** This device's Mango API sign-in. Configured = Yes files the ticket
   *  directly; unconfigured = Yes copies it and opens the form. */
  mango: MangoConnection;
  /** Signed-in user — the ticket's Coordinator (and Email when the host
   *  platform knows one). */
  who: ImpwRaiser;
  /** Failed reads for the current computation. Values from successful
   *  sources still render, but the banner stops missing rows being read as
   *  real zero production/reject/downtime. */
  errors: string[];
  catalogErrors: string[];
}

/** A supervisor's answer to one "raise this in Mango?" action. Kept per
 *  browser: PMD has no list of its own for improvement tickets (Mango is
 *  the register), so this is only here to stop a decided action nagging
 *  the next meeting. */
interface ImpwDecision {
  handoverSaved?: boolean;
  decision: 'yes' | 'no';
  at: number;
  by: string;
  /** Mango's own reference for the ticket ('IMP 0123'), when the API filed
   *  it. Absent on a clipboard hand-off — PMD never saw a ticket number. */
  ticket?: string;
  /** Mango's opaque record id, kept so the ticket can be read back later.
   *  Absent on tickets raised before this was stored, and on clipboard
   *  hand-offs; the lookup falls back to matching on the number. */
  ticketId?: string;
  /** The last answer Mango gave about the ticket's progress. Cached only so
   *  a decided card can say where it got to without asking on every render —
   *  never treated as current, always shown with the time it was read. */
  progress?: ImpwProgress;
}

/** What the meeting asks about a raised ticket, as Mango last answered it. */
interface ImpwProgress {
  stage: string;
  investigator: string;
  dueDate: string;
  closed: string;
  /** When PMD read it, so the card can say how old the answer is. */
  at: number;
}

const IMPW_DECISIONS_KEY = 'pmd.impwDecisions';
const IMPW_SITE_KEY = 'pmd.impwSite';

function loadImpwDecisions(): Map<string, ImpwDecision> {
  try {
    const raw = localStorage.getItem(IMPW_DECISIONS_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out = new Map<string, ImpwDecision>();
    for (const [key, v] of Object.entries(parsed)) {
      const d = normImpwDecision(v);
      if (d) out.set(key, d);
    }
    return out;
  } catch {
    return new Map();
  }
}

/** Rebuild a stored decision field by field. Everything in here was written
 *  by an older build at some point — ticket numbers arrived before ids, and
 *  progress after both — so a missing or wrong-shaped part must degrade to
 *  "not known" rather than reach the panel as `undefined`. */
function normImpwDecision(v: unknown): ImpwDecision | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.decision !== 'yes' && o.decision !== 'no') return null;
  const str = (k: string): string => (typeof o[k] === 'string' ? (o[k] as string) : '');
  // A 'yes' with no ticket number is not a raised ticket — nothing in Mango
  // was ever confirmed — so it is dropped and the finding asks again.
  if (o.decision === 'yes' && !str('ticket')) return null;
  const d: ImpwDecision = {
    decision: o.decision,
    at: typeof o.at === 'number' ? o.at : 0,
    by: str('by'),
    ticket: str('ticket') || undefined,
    ticketId: str('ticketId') || undefined,
    handoverSaved: o.handoverSaved === true || undefined,
  };
  const p = o.progress;
  if (p && typeof p === 'object') {
    const po = p as Record<string, unknown>;
    const ps = (k: string): string => (typeof po[k] === 'string' ? (po[k] as string) : '');
    d.progress = {
      stage: ps('stage'),
      investigator: ps('investigator'),
      dueDate: ps('dueDate'),
      closed: ps('closed'),
      at: typeof po.at === 'number' ? po.at : 0,
    };
  }
  return d;
}

function saveImpwDecisions(m: ReadonlyMap<string, ImpwDecision>): void {
  try {
    localStorage.setItem(IMPW_DECISIONS_KEY, JSON.stringify(Object.fromEntries(m)));
  } catch {
    /* private mode — the in-memory copy still hides decided actions */
  }
}

/** Read field by field rather than spreading the parsed object: an earlier
 *  build stored typeOfImprovement as a plain string, and spreading that
 *  over the {id,name} shape would put a string where the dialog expects an
 *  option and break the ticket rather than just asking again. */
function loadImpwSite(): ImpwSiteConfig {
  try {
    const raw = localStorage.getItem(IMPW_SITE_KEY);
    if (!raw) return { ...EMPTY_IMPW_SITE };
    const p = JSON.parse(raw) as Record<string, unknown>;
    const str = (k: string): string => (typeof p[k] === 'string' ? (p[k] as string) : '');
    const opt = (k: string): MangoOption => {
      const v = p[k];
      if (!v || typeof v !== 'object') return { ...EMPTY_OPTION };
      const o = v as Record<string, unknown>;
      const id = typeof o.id === 'string' ? o.id : '';
      const name = typeof o.name === 'string' ? o.name : '';
      return id && name ? { id, name } : { ...EMPTY_OPTION };
    };
    return {
      region: str('region'),
      branch: str('branch'),
      other: str('other'),
      typeOfImprovement: opt('typeOfImprovement'),
      coordinator: opt('coordinator'),
    };
  } catch {
    return { ...EMPTY_IMPW_SITE };
  }
}

function saveImpwSite(s: ImpwSiteConfig): void {
  try {
    localStorage.setItem(IMPW_SITE_KEY, JSON.stringify(s));
  } catch {
    /* private mode — remembered for this session only */
  }
}

// ChartBucket now lives in core/chartrollup.ts — the month rollup owns the
// shape it aggregates. Re-exported here so the rest of this file reads the
// same as before.
type ChartBucket = CoreChartBucket;
/** One press's work on one order in one shift of one day, for the charts. */
interface ChartCell {
  machine: string;
  job: string;
  day: string;
  shift: ShiftCode;
  cell: ChartShiftCell;
}

let S: KpiState | null = null;
let dalRef: PmdDataLayer;
let assemblyRef: AssemblyDataLayer | undefined;

/**
 * Machine Utilization (supervisor only): the financial year's months, April
 * → March, read once a page load and again when the day turns. Its own
 * read, apart from the period's, so the table never waits on a year of
 * headers.
 */
let utilLoad: {
  key: string;
  loading: boolean;
  months: string[];
  presses: UtilizationSeries[];
  total: UtilizationSeries | null;
  error: string;
  calendarError: string;
} | null = null;

/** What the Utilization charts show: the by-machine chart's period ('YTD'
 *  or a month), and the press the by-month chart is for ('' = every press). */
const utilView = { period: 'YTD', machine: '' };

function ensureUtilization(): void {
  if (!isSupervisor() || !dalRef?.listProductionCounters) return;
  const now = new Date();
  const months = financialYearMonths(now);
  const key = `${months[0]}|${dateKey(now)}`;
  if (utilLoad?.key === key) return;
  // Nothing before MES recorded in full is charted: no need to read it.
  const from = months[0] > UTILIZATION_FIRST_FULL_MONTH ? months[0] : UTILIZATION_FIRST_FULL_MONTH;
  const load = {
    key,
    loading: true,
    months,
    presses: [] as UtilizationSeries[],
    total: null as UtilizationSeries | null,
    error: '',
    calendarError: '',
  };
  utilLoad = load;
  void (async () => {
    const [timelines, calendar] = await Promise.all([
      from > dateKey(now).slice(0, 7)
        ? Promise.resolve([])
        : // Shift ids compare as text ("Afternoon" < "Day"): from the bare date.
          dalRef.listProductionCounters!({ shiftIdFrom: `${from}-01`, shiftIdTo: `${dateKey(now)}-z` }).catch((e) => {
            load.error = (e as Error).message || String(e);
            return [];
          }),
      dalRef.listFactoryCalendar
        ? dalRef.listFactoryCalendar().catch((e) => {
            load.calendarError = (e as Error).message || String(e);
            return [];
          })
        : Promise.resolve([]),
    ]);
    load.presses = machineUtilization(UTILIZATION_PRESSES, months, timelines, calendar, now);
    load.total = totalUtilization(load.presses);
    load.loading = false;
    if (utilLoad === load && S && S.view === 'metrics') render();
  })();
}

/**
 * Two charts side by side: every press (and their Total) over one period —
 * the year to date or a month, picked like the operator — and, on the
 * right, one press by month (the one clicked on the left) or, with none
 * clicked, every press by month. YTD stays first on both.
 */
/** Aggregates added up: a floor total, or one shift across the presses. */
function sumAggs(list: ReadonlyArray<ShiftAgg>) {
  return list.reduce(
    (a, r) => {
      a.output += r.output;
      a.reject += r.reject;
      a.goodKg += r.goodKg;
      a.rejectKg += r.rejectKg;
      a.estimatedKg += r.estimatedKg;
      a.plan.push(...r.plan);
      a.runHrs += r.runHrs;
      a.downHrs += r.downHrs;
      a.setupHrs += r.setupHrs;
      a.dieHrs += r.dieHrs;
      a.colorHrs += r.colorHrs;
      a.insertHrs += r.insertHrs;
      a.startupHrs += r.startupHrs;
      // Machine-shifts, not shifts: floor-wide scrap is judged against
      // every press's shift allowance, the same way each machine row is
      // judged against its own.
      a.shifts += r.shifts;
      if (r.attainedOutput != null) {
        a.attainedOutput = (a.attainedOutput ?? 0) + r.attainedOutput;
      }
      if (r.expOutput != null) a.expOutput = (a.expOutput ?? 0) + r.expOutput;
      if (r.attainedHrs != null) a.attainedHrs = (a.attainedHrs ?? 0) + r.attainedHrs;
      if (r.expHrs != null) a.expHrs = (a.expHrs ?? 0) + r.expHrs;
      a.unratedRunHrs += r.unratedRunHrs;
      a.stdHours += r.stdHours;
      a.ratedJobs += r.ratedJobs;
      a.defaultStdHours = (a.defaultStdHours ?? 0) + (r.defaultStdHours ?? 0);
      a.comparisonCovered += r.comparisonCovered;
      a.comparisonTotal += r.comparisonTotal;
      a.unscheduledOutput += r.unscheduledOutput;
      a.unsignedLines += r.unsignedLines;
      a.idleLines += r.idleLines;
      a.standbyLines += r.standbyLines;
      a.standbyHrs += r.standbyHrs;
      a.savedLines += r.savedLines;
      a.fallbackLines += r.fallbackLines;
      a.dieStdHrs = (a.dieStdHrs ?? 0) + (r.dieStdHrs ?? 0);
      a.colorStdHrs = (a.colorStdHrs ?? 0) + (r.colorStdHrs ?? 0);
      a.insertStdHrs = (a.insertStdHrs ?? 0) + (r.insertStdHrs ?? 0);
      return a;
    },
    {
      output: 0,
      reject: 0,
      goodKg: 0,
      rejectKg: 0,
      estimatedKg: 0,
      plan: [] as PlanLine[],
      runHrs: 0,
      downHrs: 0,
      setupHrs: 0,
      dieHrs: 0,
      colorHrs: 0,
      insertHrs: 0,
      startupHrs: 0,
      shifts: 0,
      unratedRunHrs: 0, stdHours: 0,
      ratedJobs: 0,
      defaultStdHours: 0,
      attainedOutput: null as number | null,
      expOutput: null as number | null,
      attainedHrs: null as number | null,
      expHrs: null as number | null,
      comparisonCovered: 0,
      comparisonTotal: 0,
      unscheduledOutput: 0,
      unsignedLines: 0,
      idleLines: 0,
      standbyLines: 0,
      standbyHrs: 0,
      savedLines: 0,
      fallbackLines: 0,
      dieStdHrs: null as number | null,
      colorStdHrs: null as number | null,
      insertStdHrs: null as number | null,
    },
  );
}

function renderUtilizationSection(): string {
  if (!isSupervisor() || !dalRef.listProductionCounters) return '';
  ensureUtilization();
  const load = utilLoad;
  if (!load) return '';
  const thisMonth = dateKey(new Date()).slice(0, 7);
  const firstFull = utilMonthName(UTILIZATION_FIRST_FULL_MONTH);
  let body: string;
  if (load.loading) body = '<div class="kpi-util-wait">Reading the financial year\'s shifts…</div>';
  else if (load.error) body = `<div class="kpi-util-wait">Production not read: ${escapeHtml(load.error)}</div>`;
  else {
    const total = load.total!;
    // Months that have a figure: from MES's first full month to this one.
    const shown = load.months.filter((m) => m >= UTILIZATION_FIRST_FULL_MONTH && m <= thisMonth);
    if (utilView.period !== 'YTD' && !shown.includes(utilView.period)) utilView.period = 'YTD';
    if (utilView.machine && !load.presses.some((p) => p.machineCode === utilView.machine)) utilView.machine = '';
    const pick = (s: UtilizationSeries): UtilizationMonth =>
      utilView.period === 'YTD' ? s.ytd : s.months.find((m) => m.month === utilView.period)!;
    const periodName =
      utilView.period === 'YTD'
        ? 'Year to date'
        : `${utilMonthName(utilView.period)}${utilView.period === thisMonth ? ' (so far)' : ''}`;
    const options = [
      `<option value="YTD"${utilView.period === 'YTD' ? ' selected' : ''}>Year to date</option>`,
      ...shown
        .slice()
        .reverse()
        .map(
          (m) =>
            `<option value="${m}"${utilView.period === m ? ' selected' : ''}>${escapeHtml(utilMonthName(m))}${m === thisMonth ? ' (so far)' : ''}</option>`,
        ),
    ].join('');
    const machineItems = [
      { machineCode: UTILIZATION_TOTAL, bar: pick(total), total: true },
      ...load.presses.map((p) => ({ machineCode: p.machineCode, bar: { ...pick(p), partial: utilView.period === thisMonth } })),
    ];
    const picked = utilView.machine;
    const series = load.presses.find((p) => p.machineCode === utilView.machine) ?? total;
    const monthBars = [series.ytd, ...series.months.map((m) => ({ ...m, partial: m.month === thisMonth }))];
    // Drawn once the cards are on the page and their width is known (see
    // drawUtilization), at that width.
    utilPlots = {
      machine: (w) => renderUtilizationByMachineChart(machineItems, picked, periodName, w),
      month: (w) => renderUtilizationChart(monthBars, w),
    };
    const byMachine = '<div class="kpi-util-plot" data-util-plot="machine"></div>';
    const byMonth = '<div class="kpi-util-plot" data-util-plot="month"></div>';
    body = `<div class="kpi-util-grid">
      <div class="kpi-chart kpi-util-card">
        <div class="kpi-chart-head">
          <h4>Utilization by machine · ${escapeHtml(periodName)} 🔒</h4>
          <label class="kpi-ops-pick">Month <select data-util-period>${options}</select></label>
        </div>
        ${byMachine}
      </div>
      <div class="kpi-chart kpi-util-card">
        <div class="kpi-chart-head">
          <h4>Utilization by month · ${escapeHtml(utilView.machine || 'All presses')} 🔒</h4>
          ${utilView.machine ? '<button type="button" class="btn kpi-util-all" data-util-machine="">All presses</button>' : '<span class="kpi-util-hint">Click a press on the left to chart it here</span>'}
        </div>
        ${byMonth}
      </div>
    </div>`;
  }
  return `<section class="kpi-util" aria-label="Machine Utilization">
    <h3>Machine Utilization 🔒</h3>
    ${foldNote('pmd.utilization', 'How Utilization is worked out', `Utilization = hours marked <b>R</b> (Running) ÷ available hours, where available = every weekday the FactoryCalendar list does not shut (holidays and RDOs) × ${UTILIZATION_HOURS_PER_WEEKDAY} h, plus ${UTILIZATION_HOURS_PER_SHIFT} h for each shift the press worked on a weekend, holiday or RDO (any status but O). <b>Total</b> = Σ R hours of the nine presses ÷ Σ their available hours. The financial year runs April → March; <b>YTD</b> (dark bar, first) is Σ R hours ÷ Σ available hours of its months from ${escapeHtml(firstFull)}, the first month MES recorded in full — the months before it have no bar. The month under way (paler bar) is the month so far. Click a press on the left chart to see it by month on the right; click it again, or Total, for every press.`, 'kpi-chart-note')}${
      load.calendarError ? `<div class="kpi-chart-note"><b>⚠ FactoryCalendar not read (${escapeHtml(load.calendarError)}): no holidays or RDOs taken off.</b></div>` : ''
    }
    ${body}
  </section>`;
}

/** The Utilization charts' drawings, by plot, at a given width; set by renderUtilizationSection. */
let utilPlots: Record<string, (width: number) => string> = {};
let utilObserver: ResizeObserver | null = null;

/** Draw each Utilization chart at its card's width, and again whenever that width changes. */
function drawUtilization(app: HTMLElement): void {
  utilObserver?.disconnect();
  utilObserver = null;
  const plots = [...app.querySelectorAll<HTMLElement>('.kpi-util [data-util-plot]')];
  const draw = (el: HTMLElement): void => {
    const plot = utilPlots[el.dataset.utilPlot ?? ''];
    const width = el.clientWidth;
    if (!plot || !width || Number(el.dataset.drawnAt) === width) return;
    el.dataset.drawnAt = String(width);
    el.innerHTML = plot(width);
  };
  plots.forEach(draw);
  if (!plots.length || typeof ResizeObserver === 'undefined') return;
  let frame = 0;
  utilObserver = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => plots.forEach((el) => el.isConnected && draw(el)));
  });
  plots.forEach((el) => utilObserver!.observe(el));
}

/** The Utilization charts' month pick and press clicks. */
function wireUtilization(app: HTMLElement): void {
  drawUtilization(app);
  app.querySelector<HTMLSelectElement>('.kpi-util [data-util-period]')?.addEventListener('change', (e) => {
    utilView.period = (e.target as HTMLSelectElement).value;
    render();
  });
  // On the section, not on each bar: a chart is drawn again whenever its
  // card changes width, and its bars with it.
  const section = app.querySelector<HTMLElement>('.kpi-util');
  if (!section) return;
  const go = (e: Event): void => {
    const el = (e.target as Element | null)?.closest?.('[data-util-machine]');
    if (!el || !section.contains(el)) return;
    if (e.type === 'keydown') {
      const k = (e as KeyboardEvent).key;
      if (k !== 'Enter' && k !== ' ') return;
      e.preventDefault();
    }
    utilView.machine = el.getAttribute('data-util-machine') ?? '';
    render();
  };
  section.addEventListener('click', go);
  section.addEventListener('keydown', go);
}
let computeVersion = 0;
let kpiMount = 0;
export function unmountKpi(): void { kpiMount++; computeVersion++; }

/** The 3 most-recently-ENDED shifts as of `now`, oldest → newest. */
function lastThreeShifts(now: Date): string[] {
  const out: string[] = [];
  let sid: string | null = currentShift(now).shiftId;
  for (let i = 0; i < 3 && sid; i++) {
    sid = previousShift(sid);
    if (sid) out.unshift(sid);
  }
  return out;
}

function periodRange(
  key: PeriodKey,
  now: Date,
): { from: Date; to: Date; label: string; shiftIds?: Set<string> } {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (key === 'custom') {
    const fromStr = S?.customFrom || dateKey(d);
    const toStr = S?.customTo || dateKey(d);
    return {
      from: new Date(fromStr + 'T00:00:00'),
      to: new Date(toStr + 'T23:59:59'),
      label: `${fromStr} → ${toStr}`,
    };
  }
  if (key === 'last3') {
    const ids = lastThreeShifts(now);
    const dates = ids.map((s) => s.slice(0, 10)).sort();
    const from = new Date(dates[0] + 'T00:00:00');
    const to = new Date(dates[dates.length - 1] + 'T23:59:59');
    // Weekend bridge: the last 3 completed shifts on a Monday are all
    // Sunday's — and an idle weekend makes that an empty window. Walk
    // `from` back over any Saturday / Sunday so Monday's "Last 24h"
    // reaches the previous Friday and shows the last working day's
    // output (Fri → Sun) instead of empty Sunday cells. Switch to a
    // date-range match (drop shiftIds) so the bridged weekend days are
    // included; on a normal weekday from===to so it's equivalent to the
    // exact 3-shift set.
    let bridged = false;
    while (from.getDay() === 0 || from.getDay() === 6) {
      from.setDate(from.getDate() - 1);
      bridged = true;
    }
    if (bridged) {
      return {
        from,
        to,
        label: `Last working day (${dateKey(from)} → ${dateKey(to)})`,
      };
    }
    return {
      from,
      to,
      label: `Last 3 completed shifts (${ids[0]} → ${ids[ids.length - 1]})`,
      shiftIds: new Set(ids),
    };
  }
  if (key === 'thisWeek' || key === 'lastWeek') {
    const dow = (d.getDay() + 6) % 7; // 0 = Monday
    const monday = new Date(d);
    monday.setDate(d.getDate() - dow);
    if (key === 'lastWeek') monday.setDate(monday.getDate() - 7);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { from: monday, to: sunday, label: `${dateKey(monday)} → ${dateKey(sunday)}` };
  }
  const base = new Date(d.getFullYear(), d.getMonth(), 1);
  if (key === 'lastMonth') base.setMonth(base.getMonth() - 1);
  const from = base;
  const to = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  return {
    from,
    to,
    label: from.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' }),
  };
}

function inRange(
  record: ProductionRecord,
  from: Date,
  to: Date,
  shiftIds?: Set<string>,
): boolean {
  if (shiftIds) return shiftIds.has(record.shiftId);
  const p = parseShiftId(record.shiftId);
  if (!p) return false;
  const d = new Date(p.year, p.month - 1, p.day);
  return d >= from && d <= to;
}

// Handover parsing lives in core/handover.ts so the operator side-panel
// and the KPIs cell agree on every shape (JSON, "People: x\n…", legacy
// plain text) without each file maintaining its own parser copy.

export function collectHandovers(records: ProductionRecord[]): HandoverEntry[] {
  // Handover lives on slotIndex 0 per (machine, shift, job). De-dup by
  // SHIFT + job, because the same job can carry a different handover on
  // successive shifts. Job-only de-dup silently discarded all but one.
  const seen = new Set<string>();
  const out: HandoverEntry[] = [];
  for (const r of records) {
    if (r.slotIndex !== 0) continue;
    if (!r.handoverNote) continue;
    const key = `${r.shiftId}|${r.jobNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const h = parseHandover(r.handoverNote);
    if (!h.machine && !h.mold && !h.material && !h.method) continue;
    out.push({ jobNumber: r.jobNumber, shiftId: r.shiftId, ...h });
  }
  return sortHandoversNewest(out);
}

/** Newest shift first; Job # uses natural order within the same shift. */
export function sortHandoversNewest(
  handovers: ReadonlyArray<HandoverEntry>,
): HandoverEntry[] {
  const jobOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  return [...handovers].sort((a, b) => {
    const aTime = shiftBounds(a.shiftId)?.start.getTime();
    const bTime = shiftBounds(b.shiftId)?.start.getTime();
    if (aTime != null && bTime != null && aTime !== bTime) return bTime - aTime;
    if (aTime != null && bTime == null) return -1;
    if (aTime == null && bTime != null) return 1;
    const shiftOrder = b.shiftId.localeCompare(a.shiftId);
    return shiftOrder || jobOrder.compare(a.jobNumber, b.jobNumber);
  });
}

function toAgg(k: Kpi): ShiftAgg {
  const good = k.output;
  const reject = k.scrap;
  return {
    output: good,
    reject,
    yieldPct: yieldPctOf(k.goodKg, k.rejectKg),
    goodKg: k.goodKg,
    rejectKg: k.rejectKg,
    estimatedKg: k.estimatedKg,
    plan: [],
    runHrs: k.runHrs,
    downHrs: k.downtimeHrs,
    setupHrs: k.setupHrs,
    dieHrs: k.dieHrs,
    colorHrs: k.colorHrs,
    insertHrs: k.insertHrs,
    startupHrs: k.startupHrs,
    shifts: k.shifts,
    unratedRunHrs: k.unratedRunHrs,
    stdHours: k.stdHours,
    ratedJobs: k.ratedJobs,
    defaultStdHours: k.defaultStdHours,
    // Callers attach comparison targets and changeover standards for the
    // same record slice; bare aggregates carry production measures only.
    attainedOutput: null,
    expOutput: null,
    attainedHrs: null,
    expHrs: null,
    comparisonCovered: 0,
    comparisonTotal: 0,
    unscheduledOutput: 0,
    unsignedLines: 0,
    idleLines: 0,
    standbyLines: 0,
    standbyHrs: 0,
    savedLines: 0,
    fallbackLines: 0,
    dieStdHrs: null,
    colorStdHrs: null,
    insertStdHrs: null,
  };
}

function emptyAgg(): ShiftAgg {
  return {
    output: 0,
    reject: 0,
    yieldPct: 100,
    goodKg: 0,
    rejectKg: 0,
    estimatedKg: 0,
    plan: [],
    runHrs: 0,
    downHrs: 0,
    setupHrs: 0,
    dieHrs: 0,
    colorHrs: 0,
    insertHrs: 0,
    startupHrs: 0,
    shifts: 0,
    unratedRunHrs: 0, stdHours: 0,
    ratedJobs: 0,
    attainedOutput: null,
    expOutput: null,
    attainedHrs: null,
    expHrs: null,
    comparisonCovered: 0,
    comparisonTotal: 0,
    unscheduledOutput: 0,
    unsignedLines: 0,
    idleLines: 0,
    standbyLines: 0,
    standbyHrs: 0,
    savedLines: 0,
    fallbackLines: 0,
    dieStdHrs: null,
    colorStdHrs: null,
    insertStdHrs: null,
  };
}

function addComparison(a: ShiftAgg, comparison: KpiAttainment | null): void {
  if (comparison) {
    if (comparison.covered > 0) {
      a.attainedOutput = (a.attainedOutput ?? 0) + comparison.actual;
      a.expOutput = (a.expOutput ?? 0) + comparison.expected;
      a.attainedHrs = (a.attainedHrs ?? 0) + (comparison.creditedHrs ?? 0);
      a.expHrs = (a.expHrs ?? 0) + (comparison.plannedHrs ?? 0);
    } else if (comparison.actual > 0 || (comparison.creditedHrs ?? 0) > 0) {
      // A standby press on its own: nothing asked of it, and what it made in
      // place of a press that fell short is carried up to the shift's total.
      a.attainedOutput = (a.attainedOutput ?? 0) + comparison.actual;
      a.attainedHrs = (a.attainedHrs ?? 0) + (comparison.creditedHrs ?? 0);
    }
    a.comparisonCovered += comparison.covered;
    a.comparisonTotal += comparison.total;
  }
}

/** Add plan lines onto a running agg: the comparison they make, plus the
 *  unscheduled output it leaves out and the unsigned lines in it. */
function addTuples(a: ShiftAgg, lines: ReadonlyArray<AttainmentTuple>): void {
  addComparison(a, attainmentOfTuples(lines));
  for (const line of lines) {
    if (line.source === 'unscheduled') a.unscheduledOutput += line.good;
    if (line.unsigned) a.unsignedLines++;
    if (line.idle) a.idleLines++;
    if (line.standby) {
      a.standbyLines++;
      a.standbyHrs += line.plannedHrs ?? 0;
    }
    if (line.source === 'saved') a.savedLines++;
    if (line.source === 'shiftTarget') a.fallbackLines++;
  }
}

/** Every shift of the period that has finished by `now` — the shifts a plan
 *  is judged on, whether or not anybody booked anything in them. */
function finishedShiftsInPeriod(
  from: Date,
  to: Date,
  shiftIds: Set<string> | undefined,
  now: Date,
): string[] {
  const ids: string[] = [];
  if (shiftIds) ids.push(...shiftIds);
  else {
    for (
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
      d <= to;
      d.setDate(d.getDate() + 1)
    ) {
      for (const shift of SHIFTS) ids.push(buildShiftId(d, shift.code));
    }
  }
  return ids.filter((id) => {
    const bounds = shiftBounds(id);
    return !!bounds && bounds.end <= now;
  });
}

/** Add a bucket's comparison/standards onto a running agg (null-aware:
 *  the first computed bucket turns the fields from null into numbers). */
function addStd(
  a: ShiftAgg,
  comparison: KpiAttainment | null,
  std: { dieStdHrs: number; colorStdHrs: number; insertStdHrs: number },
): void {
  addComparison(a, comparison);
  a.dieStdHrs = (a.dieStdHrs ?? 0) + std.dieStdHrs;
  a.colorStdHrs = (a.colorStdHrs ?? 0) + std.colorStdHrs;
  a.insertStdHrs = (a.insertStdHrs ?? 0) + std.insertStdHrs;
}

function emptyChartShift(): ChartBucket['byShift'][ShiftCode] {
  return { good: 0, reject: 0, runHrs: 0, downHrs: 0, setupHrs: 0, unratedRunHrs: 0, stdHours: 0, ratedJobs: 0 };
}

/**
 * Efficiency from its ingredients: what the output was worth in standard hours
 * at the planned rate, over every hour the press spent running.
 *
 * One function, so the row, the headline tile and the chart overlay cannot
 * drift — and so a rolled-up figure is the ratio of the sums rather than the
 * mean of the percentages under it. `ratedJobs` is what separates "nothing
 * here carries a standard" ("—") from "ran the hours and made nothing" (0%).
 */
function efficiencyOf(parts: {
  unratedRunHrs: number;
  stdHours: number;
  runHrs: number;
  ratedJobs: number;
}): number | null {
  return parts.ratedJobs > 0 && parts.runHrs > 0 && parts.unratedRunHrs === 0
    ? Math.round((parts.stdHours / parts.runHrs) * 100)
    : null;
}

/** The first tile of the meeting: safety stops recorded in the period. */
function safetyTile(): string {
  const n = S!.stops.filter((s) => isSafetyCode(s.code)).length;
  const title = `Stops recorded with a Safety (SAF) breakdown code — guard, light curtain, E-stop, interlock — in the period, signed off or not. ${
    n ? 'Tap for the list.' : 'None recorded.'
  } Injuries and near misses are not recorded in the MES.`;
  return `<button type="button" class="kpi-stat kpi-stat-safety is-${n ? 'red' : 'green'}" data-safety-list title="${escapeHtml(
    title,
  )}"${n ? '' : ' disabled'}><span class="kpi-stat-label">Safety stops</span><b class="kpi-stat-value">${n}</b></button>`;
}

/** Why Efficiency reads "—": the orders that ran with no standard hours, longest
 *  first. A tooltip on a dash is no answer on a tablet, and the fix is one
 *  figure per part in Epicor. */
function unratedNote(eff: number | null): string {
  if (eff != null) return '';
  const byOrder = new Map<string, { machine: string; job: string; hrs: number }>();
  for (const c of S!.chartCells) {
    if (!(c.cell.unratedRunHrs > 0)) continue;
    const key = `${c.machine}|${c.job}`;
    const o = byOrder.get(key) ?? { machine: c.machine, job: c.job, hrs: 0 };
    o.hrs += c.cell.unratedRunHrs;
    byOrder.set(key, o);
  }
  if (!byOrder.size) return '';
  const orders = [...byOrder.values()].sort((a, b) => b.hrs - a.hrs);
  const shown = orders.slice(0, 6).map((o) => `<b>${escapeHtml(o.machine)}</b> ${escapeHtml(o.job)} (${o.hrs.toFixed(1)} h)`);
  return `<div class="kpi-unrated-note">Efficiency shows “—” because ${orders.length === 1 ? 'this order' : `these ${orders.length} orders`} ran with no production standard in Epicor: ${shown.join(' · ')}${
    orders.length > 6 ? ` · and ${orders.length - 6} more` : ''
  }</div>`;
}

/** Every safety stop of the period: press, when, what, how long, whose order. */
function openSafetyList(): void {
  const stops = S!.stops.filter((s) => isSafetyCode(s.code)).sort((a, b) => b.start.getTime() - a.start.getTime());
  const mc = openModal(`<div class="bd-modal kpi-safety-modal">
    <h2 class="bd-title">🛑 Safety stops</h2>
    <p class="bd-sub">${escapeHtml(periodRange(S!.period, new Date()).label)} · ${stops.length} stop${stops.length === 1 ? '' : 's'}, newest first</p>
    <div class="kpi-safety-scroll"><table class="summary-table kpi-safety-table">
      <thead><tr><th>When</th><th>Machine</th><th>What</th><th>Hours</th><th>Order</th></tr></thead>
      <tbody>${stops
        .map(
          (s) => `<tr><td>${escapeHtml(
            s.start.toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }),
          )}</td><td><b>${escapeHtml(s.machineCode)}</b></td><td><span class="bd-code">${escapeHtml(s.code)}</span> ${escapeHtml(
            s.cause || bdLabelFor(s.code) || '',
          )}</td><td class="num">${s.hours.toFixed(1)}</td><td>${escapeHtml(s.jobNumber)}</td></tr>`,
        )
        .join('')}</tbody>
    </table></div>
    <div class="bd-actions"><button type="button" class="btn-primary-big" data-close>Close</button></div>
  </div>`);
  mc.querySelector('[data-close]')?.addEventListener('click', closeModal);
}

/** Under the Downtime Pareto: how often the presses fail and how long each
 *  failure takes, over the presses picked above. The two pull apart what
 *  hours alone hide — many short stops, or a few long ones. */
function reliabilityLine(): string {
  const { machines, dies } = chartFilter();
  const on = (mc: string): boolean => !machines.size || machines.has(mc);
  const ran = [...S!.pressRunHrs].filter(([mc]) => on(mc)).reduce((a, [, h]) => a + h, 0);
  const r = reliabilityOf(S!.stops.filter((s) => on(s.machineCode)), ran);
  if (!r.stops) return '';
  return `<div class="kpi-reliability" title="A stop is an unbroken run of B half-hours with one code. MTTR = breakdown hours ÷ stops. MTBF = hours run ÷ stops. Shifts not signed off yet are included. Safety stops are left out: a guard doing its job is not a failure of the press.">
    <span><b>${r.stops}</b> stops</span><span>MTTR <b>${r.mttrHrs!.toFixed(1)} h</b> each</span><span>MTBF <b>${
      r.mtbfHrs == null ? '—' : r.mtbfHrs.toFixed(1) + ' h'
    }</b> of running between stops</span>${dies.size ? '<small>whole press — not narrowed to the picked dies</small>' : ''}</div>`;
}

/** Supervisors: the signed shifts reopened in the period, who, why, and what moved. */
function correctionsSection(): string {
  if (!isSupervisor() || S!.loading || !S!.corrections?.length) return '';
  const when = (iso: string): string =>
    new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const rows = S!.corrections
    .map(
      ({ unlock, resign }) => `<tr${resign ? '' : ' class="is-open"'}>
        <td>${escapeHtml(when(unlock.at))}</td><td><b>${escapeHtml(unlock.machineCode)}</b> ${escapeHtml(unlock.shiftId)}<br>${escapeHtml(unlock.jobNumber)}</td>
        <td>${escapeHtml(unlock.who || '—')}</td><td>${escapeHtml(unlock.reason || '—')}</td>
        <td>${resign ? escapeHtml(figureChanges(unlock.figures, resign.figures) || 'No figure changed') : '⚠ Not signed again yet'}</td>
        <td>${resign ? `${escapeHtml(resign.who)}<br>${escapeHtml(when(resign.at))}` : '—'}</td></tr>`,
    )
    .join('');
  const open = S!.corrections.filter((c) => !c.resign).length;
  return `<section class="kpi-corrections"><h3>Reopened shifts 🔒 <b>${S!.corrections.length}</b>${open ? ` <em>${open} not signed again</em>` : ''}</h3>
    <div class="kpi-safety-scroll"><table class="summary-table kpi-safety-table"><thead><tr><th>Unlocked</th><th>Shift / order</th><th>By</th><th>Why</th><th>What changed</th><th>Signed again</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

/**
 * The factory's Efficiency: PMD and Assembly together, as the ratio of their
 * sums — Σ standard hours earned ÷ Σ hours — so each weighs by its hours.
 * PMD's hours are its presses' run hours (R), Assembly's its people's direct
 * hours (timesheets, else people × 8 h); the two are different kinds of
 * hour, and the tile's tooltip says so. "—" while PMD's own Efficiency is
 * "—" (a run with no standard) or Assembly's figures are not in.
 */
function factoryTile(
  tot: { stdHours: number; runHrs: number },
  pmdEff: number | null,
  stat: (label: string, value: string, cls?: string, title?: string) => string,
): string {
  const f = S!.factory;
  if (f === undefined || !assemblyRef) return '';
  if (f === null) return stat('Factory eff.', '…', '', 'Reading Assembly’s figures for the same days…');
  if ('error' in f) return stat('Factory eff.', '—', '', `Assembly’s figures could not be read: ${f.error}`);
  const std = tot.stdHours + f.stdHours;
  const hours = tot.runHrs + f.hours;
  const value = pmdEff !== null && hours > 0 ? Math.round((std / hours) * 100) : null;
  const title = [
    'PMD + Assembly: Σ standard hours ÷ Σ hours, the same days.',
    `PMD: ${tot.stdHours.toFixed(1)} std h in ${tot.runHrs.toFixed(1)} run hours${pmdEff === null ? ' (its Efficiency is — : a run with no standard)' : ''}.`,
    `Assembly: ${f.stdHours.toFixed(1)} std h of confirmed completions in ${f.hours.toFixed(1)} h of people's direct hours${f.estimated ? ` (partly people × ${ASSEMBLY_DAY_H} h — no timesheet yet)` : ''}.`,
    'PMD counts press run hours, Assembly people hours: each weighs by its hours.',
  ].join('\n');
  return stat(
    'Factory eff.',
    value === null ? '—' : `${value}%${f.estimated ? '*' : ''}`,
    value === null ? 'kpi-stat-factory' : `kpi-stat-factory is-${colourClass(value, S!.thresholds.effGreen, S!.thresholds.effAmber)}`,
    title,
  );
}

/** First two words of a part description — keeps the per-job row narrow
 *  enough to read on a 10" iPad while still distinguishing "Battery Tray
 *  Black" from "Battery Lid Grey". Caller still sets a full-text title. */
function firstTwoWords(s: string): string {
  if (!s) return '';
  const words = s.trim().split(/\s+/);
  return words.slice(0, 2).join(' ');
}

/**
 * When an order last ran in the window: the end of the latest half-hour
 * slot it has a status in, as epoch ms. null when none of its records
 * carries a status (placeholder rows only), which is not the same as
 * "ran at time zero" and must not sort as if it were.
 *
 * Slot end rather than slot start — a job that occupies 14:00–14:30 came
 * off the press at 14:30, and that is the moment being ordered by.
 */
export function lastRunAt(recs: ProductionRecord[]): number | null {
  let last: number | null = null;
  for (const r of recs) {
    if (!r.statusCode) continue;
    const end = slotTimeRange(r.shiftId, r.slotIndex)?.end.getTime();
    if (end != null && (last === null || end > last)) last = end;
  }
  return last;
}

/**
 * Orders in the sequence the floor finished them, earliest first — the
 * order a supervisor walks the line in, so the list reads like the day
 * rather than like a leaderboard. Ranking by Output instead (as this
 * used to) interleaves Monday and Friday by size, which says nothing
 * about what happened when.
 *
 * An order with no known finish time sorts last: "still unknown" belongs
 * after everything that did come off. Job number breaks ties so two
 * orders ending in the same half-hour keep a stable, repeatable order.
 */
export function byCompletion(
  a: { lastRunAt: number | null; jobNumber: string },
  b: { lastRunAt: number | null; jobNumber: string },
): number {
  const ta = a.lastRunAt ?? Number.POSITIVE_INFINITY;
  const tb = b.lastRunAt ?? Number.POSITIVE_INFINITY;
  // Guard the compare: Infinity - Infinity is NaN, which would leave the
  // unfinished orders in whatever order the Map happened to yield.
  if (ta !== tb) return ta - tb;
  return a.jobNumber < b.jobNumber ? -1 : a.jobNumber > b.jobNumber ? 1 : 0;
}

/**
 * The four boxes, in the order they cost the floor: die change, colour
 * change, insert change, breakdown. Colours come from the status palette
 * so the chart speaks the same language as the operator timeline, and
 * each point carries its press + order so an outlier dot can name itself.
 */
export function changeoverBoxSeries(events: ChangeoverEvent[]): BoxSeries[] {
  const spec: Array<{ kind: ChangeoverKind; color: string; std: number | null }> = [
    { kind: 'die', color: '#ea580c', std: DIE_CHANGE_STD_HRS },
    { kind: 'color', color: '#d97706', std: COLOR_CHANGE_STD_HRS },
    { kind: 'insert', color: '#c2410c', std: INSERT_CHANGE_STD_HRS },
    // A breakdown has no allowance — the floor doesn't budget for one.
    { kind: 'down', color: '#dc2626', std: null },
  ];
  return spec.map((s) => ({
    label: CHANGEOVER_LABELS[s.kind],
    color: s.color,
    std: s.std,
    points: events
      .filter((e) => e.kind === s.kind)
      .map((e) => ({
        value: e.hours,
        label: `${e.machineCode}${e.jobNumber ? ' · ' + e.jobNumber : ''} · ${e.shiftId}`,
      })),
  }));
}

/** Shifts that actually run the hot-stamping press. A shift outside this
 *  list gets a box only when it has events — an empty "Night" box every
 *  week is noise, but a night setup that happened must not be hidden. */
const HSTAMP_SHIFTS: ShiftCode[] = ['Day', 'Afternoon'];

/**
 * Hot-stamp setup spread, one box per shift.
 *
 * The question this chart is for is "does one crew take longer to set up
 * than the other", so the split is by shift and the setup codes are
 * already folded together upstream (collectSetupEvents). Colours are the
 * shift colours the stacked Output chart uses, so blue/green mean the
 * same thing on both.
 *
 * No dashed standard line: the floor's allowances are for a die, colour
 * or insert change on an injection press, and drawing the 4 h die
 * standard across a hot-stamp tool change would invent a target nobody
 * set. The comparison here is shift against shift.
 *
 * `breakdowns` adds one last box only when the press actually broke down
 * in the window. Hot-stamp events are out of the floor-wide chart now, and
 * a breakdown that appears on neither chart would be a stoppage the KPI
 * page had quietly stopped mentioning.
 */
export function hstampSetupBoxSeries(
  events: SetupEvent[],
  breakdowns: ChangeoverEvent[] = [],
): BoxSeries[] {
  const shifts = SHIFTS.map((s) => s.code).filter(
    (code) => HSTAMP_SHIFTS.includes(code) || events.some((e) => e.shiftCode === code),
  );
  const series: BoxSeries[] = shifts.map((code) => ({
    label: `${code} setup`,
    color: SHIFT_COLORS[SHIFTS.findIndex((s) => s.code === code)],
    std: null,
    points: events
      .filter((e) => e.shiftCode === code)
      .map((e) => ({
        value: e.hours,
        label: `${e.machineCode}${e.jobNumber ? ' · ' + e.jobNumber : ''} · ${
          e.shiftId
        } · ${e.codes.join('+')}`,
      })),
  }));
  if (breakdowns.length) {
    series.push({
      label: CHANGEOVER_LABELS.down,
      color: '#dc2626',
      std: null,
      points: breakdowns.map((e) => ({
        value: e.hours,
        label: `${e.machineCode}${e.jobNumber ? ' · ' + e.jobNumber : ''} · ${e.shiftId}`,
      })),
    });
  }
  return series;
}

/** "02 Aug 14:30" — the finish time spelled onto the row's tooltip so the
 *  list's sequence is explicable without opening anything. */
function finishedLabel(t: number | null): string {
  if (t === null) return 'no completed slot in this window';
  const d = new Date(t);
  return `finished ${d.toLocaleDateString('en-AU', { day: '2-digit', month: 'short' })} ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Add a record's per-code reject quantities into a running tally. Reads
 *  the `rejects` JSON ({"D01":3,…}); falls back to the flat rejectCount
 *  under an "Unspecified" bucket when the JSON is absent/unparseable so
 *  no scrap silently vanishes from the Pareto. */
/**
 * The signed history of every order in `signed` that Planning.csv no longer
 * holds and that was signed without its part, cycle time or ShiftTarget —
 * what `repairFromHistory` fills them from. Orders with nothing missing are
 * not read.
 */
async function readHistoryOfDroppedOrders(
  signed: ReadonlyArray<ReadonlyArray<ProductionRecord>>,
  planning: ReadonlyArray<PlanningOrder>,
): Promise<Map<string, ProductionRecord[]>> {
  const planned = new Set(planning.map((o) => o.jobNumber.trim()));
  const tuples = new Map<string, ProductionRecord[]>();
  for (const recs of signed) {
    for (const r of recs) {
      if (!r.jobNumber || r.jobNumber.startsWith('DC_') || planned.has(r.jobNumber.trim())) continue;
      const key = `${r.machineCode}|${r.shiftId}|${r.jobNumber}`;
      tuples.set(key, [...(tuples.get(key) ?? []), r]);
    }
  }
  const needy = new Set<string>();
  for (const recs of tuples.values()) {
    const canon = recs.find((r) => r.slotIndex === 0);
    const missing =
      !recs.some((r) => r.partNumber) ||
      !recs.some((r) => (r.cycleTime ?? 0) > 0) ||
      (canon != null && !(canon.shiftTarget != null && Number.isFinite(canon.shiftTarget) && canon.shiftTarget >= 0));
    if (missing) needy.add(recs[0].jobNumber);
  }
  const out = new Map<string, ProductionRecord[]>();
  await Promise.all(
    [...needy].map(async (job) => {
      const recs = dalRef.listSignedOffProduction
        ? await dalRef.listSignedOffProduction({ jobNumber: job })
        : (await dalRef.listProduction({ jobNumber: job })).filter((r) => r.locked);
      out.set(job, recs);
    }),
  );
  return out;
}

async function compute(now = new Date()): Promise<void> {
  if (!S) return;
  const state = S;
  const version = ++computeVersion;
  const errors: string[] = [];
  const recordError = (label: string, err: unknown): void => {
    console.error(`[kpi] ${label} failed:`, err);
    errors.push(`${label}: ${(err as Error).message || 'read failed'}`);
  };
  state.loading = true;
  state.errors = [];
  const { from, to, shiftIds } = periodRange(state.period, now);
  const comparisonMode = kpiComparisonMode(state.period);
  // listPlanning and the per-machine production reads have no
  // dependencies on each other — parallelise so the screen render
  // isn't pinned to N×latency. Per-machine errors don't abort the whole
  // page: a single 1600T fetch failure used to take down the entire KPI
  // table (Promise.all rejects on the first failure); now each machine
  // that errors just shows up as zeros and the rest still render.
  // Reject / Downtime Pareto come straight from PMD_Rejects /
  // PMD_BreakDownlog — one round-trip each, the SP source-of-truth,
  // and no per-record JSON aggregation in the UI. Filter by the same
  // calendar window the table uses so the Pareto totals match what the
  // table's Reject / Down-hour columns show. Floor + per-machine in
  // parallel; per-machine failures contribute an empty list rather
  // than dropping the floor chart.
  const fromKey = dateKey(from);
  const toKey = dateKey(to);
  // Ask SharePoint for the period only. Without the range every press read
  // its whole history on each period change, and that grows every shift.
  // inRange below still trims to the exact window (or the 3 shifts).
  const shiftRange = { shiftIdFrom: `${fromKey}-`, shiftIdTo: `${toKey}-￿` };
  const paretoMachines = ['', ...S!.machines.map((m) => m.machineCode)];
  const [planning, perMachineRead, dieMaster, dieColorList, rejectParetoBy, downtimeParetoBy, shiftPlans, rejectEvents, downtimeEvents, corrections] =
    await Promise.all([
      dalRef.listPlanning({}).catch((err) => {
        recordError('Planning', err);
        return [] as PlanningOrder[];
      }),
      Promise.all(
        S!.machines.map((m) =>
          dalRef
            .listProduction({ machineCode: m.machineCode, ...shiftRange })
            .then((p) => p.filter((r) => inRange(r, from, to, shiftIds)))
            .catch((err) => {
              recordError(`Production ${m.machineCode}`, err);
              return [] as ProductionRecord[];
            }),
        ),
      ),
      // PartWeight, for Yield by weight (cached: read once a visit).
      dalRef.listDieMaster
        ? dalRef.listDieMaster().catch((err) => {
            recordError('Die master (part weights)', err);
            return [] as DieMaster[];
          })
        : Promise.resolve([] as DieMaster[]),
      dalRef.listProductDieColors
        ? dalRef.listProductDieColors().catch((err) => {
            recordError('Part/die colours', err);
            return [];
          })
        : Promise.resolve([]),
      Promise.all(
        paretoMachines.map((mc) =>
          dalRef.listRejectPareto
            ? dalRef
                .listRejectPareto({ from: fromKey, to: toKey, machineCode: mc || undefined })
                .catch((err) => {
                  recordError(`Reject Pareto ${mc || 'floor'}`, err);
                  return [] as ParetoSlice[];
                })
            : Promise.resolve([] as ParetoSlice[]),
        ),
      ),
      Promise.all(
        paretoMachines.map((mc) =>
          dalRef.listDowntimePareto
            ? dalRef
                .listDowntimePareto({ from: fromKey, to: toKey, machineCode: mc || undefined })
                .catch((err) => {
                  recordError(`Downtime Pareto ${mc || 'floor'}`, err);
                  return [] as ParetoSlice[];
                })
            : Promise.resolve([] as ParetoSlice[]),
        ),
      ),
      // The plan of record of each press-shift (PMD_ShiftPlan).
      dalRef.listShiftPlans
        ? dalRef.listShiftPlans({ from: fromKey, to: toKey }).catch((err) => {
            recordError('Shift plans', err);
            return [] as SavedShiftPlan[];
          })
        : Promise.resolve([] as SavedShiftPlan[]),
      // The same PMD_Rejects read as the floor Pareto above (shared request),
      // as entries, so the chart's filters work on the page.
      dalRef.listRejectEvents
        ? dalRef.listRejectEvents({ from: fromKey, to: toKey }).catch((err) => {
            recordError('Reject entries', err);
            return null;
          })
        : Promise.resolve(null),
      dalRef.listDowntimeEvents
        ? dalRef.listDowntimeEvents({ from: fromKey, to: toKey }).catch((err) => {
            recordError('Breakdown entries', err);
            return null;
          })
        : Promise.resolve(null),
      // Shown to supervisors only, and not worth an error banner. By the day
      // the shift was unlocked, which is when its figures moved.
      dalRef.listAudit && isSupervisor()
        ? dalRef
            .listAudit({ from: from.toISOString(), to: now.toISOString() })
            .then((entries) => correctionsOf(entries).filter((c) => dateKey(new Date(c.unlock.at)) <= toKey))
            .catch((err) => {
              console.warn('[kpi] PMD_AuditLog read failed:', err);
              return null;
            })
        : Promise.resolve(null),
    ]);
  // Ignore a response for a range that is no longer active. All mutations
  // happen below this guard, so an older slow request cannot repaint the
  // table after the user's newer selection has completed.
  if (version !== computeVersion || S !== state) return;
  // KPIs are a management view of *finished* shift work: only signed-off
  // rows count. Excluding unsigned PMD_LiveStatus rows keeps in-progress
  // (and frequently mis-typed) jobs out of the OEE / output / reject totals
  // until the supervisor has reviewed and signed them off.
  const signedProd = perMachineRead.map((recs) => recs.filter((r) => r.locked));
  // An order Planning.csv no longer holds — Epicor completes an order that
  // has overrun its quantity while the press is still on it — may have been
  // signed with no part, no CycleTime and no ShiftTarget, and one such shift
  // leaves its press's Efficiency and Schedule Adherence at "—". Its own
  // signed history has all three: fill them from there (core/order-history).
  const historyByJob = await readHistoryOfDroppedOrders(signedProd, planning).catch((err) => {
    recordError('Order history', err);
    return new Map<string, ProductionRecord[]>();
  });
  if (version !== computeVersion || S !== state) return;
  const perMachineProd = signedProd.map((recs) => repairFromHistory(recs, historyByJob));
  // …but an unsigned shift is not a shift that never ran. A machine-shift
  // with unsigned rows and no signed ones is waiting for its supervisor: its
  // plan still counts and nothing is credited until it is signed, and the
  // table says which shifts those are. Leaving the plan out let a shift
  // nobody signed take its plan out of Schedule Adherence with it.
  // Every order-shift of the window with work on its sheet and no signed
  // record (core/unsigned) — whether or not it was planned, and whatever
  // else of its shift was signed. Only finished shifts: a running shift is
  // not late signing off.
  const finishedBy = (sid: string): boolean => {
    const b = shiftBounds(sid);
    return !!b && b.end <= now;
  };
  // A sheet nobody chose an Operator or Supervisor on, or one with no
  // Machine Status 8 h after its shift ended, is not waiting on anybody.
  const unsignedByMachine = perMachineRead.map((recs) =>
    unsignedTuples(recs, finishedBy, { shiftEnd: (sid) => shiftBounds(sid)?.end ?? null, now }),
  );
  const awaitingSignOff = perMachineRead.map((recs, i) => shiftsAwaitingSignOff(recs, unsignedByMachine[i]));
  // Every finished shift of the window is judged, run or not.
  const periodShifts = finishedShiftsInPeriod(from, to, shiftIds, now);
  // All or nothing over the page, so the floor and category totals never
  // add pieces to shares (see savedScheduleTuples).
  // Shifts with a kept plan are weighed by it, not by what they saved.
  const keptKeys = new Set(shiftPlans.map((p) => `${p.machineCode.trim().toUpperCase()}|${p.shiftId}`));
  const equalWeight = comparisonMode === 'saved'
    && perMachineProd.some((recs) =>
      savedPlanMissing(recs.filter((r) => !keptKeys.has(`${r.machineCode.trim().toUpperCase()}|${r.shiftId}`))));
  state.equalWeight = equalWeight;
  // Which die each part runs on: the plan reads a window that opens on a
  // new die as a die change first (core/schedule dieChangeLeadHours).
  const planCtx = { dieOf: dieLookup(dieColorList) };
  const dieColors = new Map(
    dieColorList.map((c) => [
      c.partNumber.trim().toUpperCase(),
      { hex: c.hex, name: c.name },
    ]),
  );
  // Part # per Job — populated below from every PMD_Production record
  // (which now carries JobHead_PartNum), falling back to planning when
  // the job has no production rows yet. Records win because planning
  // orders roll off Epicor while signed-off production stays.
  const partNumByJob = new Map<string, string>();
  for (const o of planning) partNumByJob.set(o.jobNumber, o.partNumber);

  // JobNum → partDescription lookup. PMD_Production carries the
  // denormalised JobHead_PartDescription on every signed-off row, so
  // resolve from there first; planning is only the seed for jobs that
  // have no production rows yet. Planning rolls off Epicor when an
  // order completes, so trusting planning alone made a finished job's
  // description silently blank — production rows survive forever and
  // are the source of truth here.
  const partDescByJob = new Map<string, string>();
  for (const o of planning) partDescByJob.set(o.jobNumber, o.partDescription);
  // A kept plan names its orders' parts, for the category of a press that
  // never ran an order Epicor has since dropped.
  for (const kept of shiftPlans) {
    for (const j of kept.jobs) {
      if (j.partNumber && !partNumByJob.has(j.jobNumber)) partNumByJob.set(j.jobNumber, j.partNumber);
    }
  }

  /*
   * JobNum → cycle time (hours per piece), for Efficiency.
   *
   * A signed-off row carries its own `CycleTime`, stamped at sign-off, and
   * that is the rate the shift was actually judged by. This is the fallback
   * for a shift still running, which has not been signed off and therefore has
   * no stamped rate — without it the current shift's Efficiency reads "—" all
   * day, which is the shift anybody standing at the board most wants to see.
   */
  const ctByJob = new Map<string, number>();
  for (const o of planning) {
    if (Number.isFinite(o.qtyPerHr) && o.qtyPerHr > 0) {
      for (const machine of S!.machines) {
        if (planningOrderMatchesMachine(o, machine.machineCode, true))
          ctByJob.set(machine.machineCode.trim().toUpperCase() + '|' + o.jobNumber.trim().toUpperCase(), o.qtyPerHr);
      }
    }
  }

  // What a piece of an order weighs: its part's die, else the press's estimate.
  const kgByDie = pieceKgByDie(dieMaster);
  const weigh = (machineCode: string, jobNumber: string): PieceWeight =>
    pieceWeight(machineCode, planCtx.dieOf(partNumByJob.get(jobNumber) ?? ''), kgByDie);

  // One row per order: its signed records and its plan lines. An order the
  // plan asked for that nobody ran still gets its row — 0 made against what
  // it was asked for is the answer to "why is this press red".
  const jobRollup = (
    recsByJob: ReadonlyMap<string, ProductionRecord[]>,
    lines: ReadonlyArray<AttainmentTuple>,
    planned: ReadonlyArray<PlanLine>,
  ): JobAgg[] => {
    const jobs = new Map<string, { jobNumber: string; recs: ProductionRecord[]; lines: AttainmentTuple[] }>();
    const entry = (jobNumber: string) => {
      const key = jobNumber.trim().toUpperCase();
      let found = jobs.get(key);
      if (!found) {
        found = { jobNumber, recs: [], lines: [] };
        jobs.set(key, found);
      }
      return found;
    };
    for (const [jobNumber, recs] of recsByJob) entry(jobNumber).recs.push(...recs);
    // A line for the press's whole shift (a plan kept without its orders)
    // belongs to no order: it counts on the shift's row, not as a blank one.
    for (const line of lines) if (line.jobNumber.trim()) entry(line.jobNumber).lines.push(line);
    return [...jobs.values()]
      .map(({ jobNumber, recs, lines: own }) => {
        const desc = partDescByJob.get(jobNumber) ?? '';
        const agg = recs.length ? toAgg(aggregate(recs, ctByJob, weigh)) : emptyAgg();
        addTuples(agg, own);
        const key = jobNumber.trim().toUpperCase();
        agg.plan = planned.filter((l) => l.jobNumber.trim().toUpperCase() === key);
        return {
          jobNumber,
          partDescShort: firstTwoWords(desc),
          color: colorForJob(partNumByJob.get(jobNumber) ?? '', desc, dieColors),
          agg,
          operators: operatorsOf(recs),
          lastRunAt: lastRunAt(recs),
        };
      })
      .sort(byCompletion);
  };
  // Every machine's plan lines, kept for the category subtotals.
  const linesByMachine: AttainmentTuple[][] = (() => {
    const perPress = S!.machines.map((m, i): AttainmentTuple[] => {
    const all = perMachineProd[i];
    // Every plan line of this press in the window (see AttainmentTuple).
    // A shift with a kept plan (PMD_ShiftPlan) is judged by it — Last 24h
    // and wider periods alike, run or not: it is the plan as it stood while
    // the shift ran, and Planning.csv has moved on since. A shift with none
    // falls back: Last 24h to Planning.csv as it stands now, a wider period
    // to the plan each signed shift saved (ScheduleAttain / SchedulePlan)
    // and Planning.csv for the presses with nothing signed.
    const press = m.machineCode.trim().toUpperCase();
    const keptByShift = new Map(
      shiftPlans.filter((p) => p.machineCode.trim().toUpperCase() === press).map((p) => [p.shiftId, p] as const),
    );
    const signedShifts = new Set(all.map((r) => r.shiftId));
    // Standard hours per piece of an order on this press: the CycleTime its
    // signed rows carry, else Planning.csv's, else what its kept plan
    // implies (hours ÷ pieces).
    const rateByJob = new Map<string, number>();
    for (const r of all) {
      const key = r.jobNumber.trim().toUpperCase();
      if (key && !rateByJob.has(key) && Number.isFinite(r.cycleTime) && (r.cycleTime ?? 0) > 0) rateByJob.set(key, r.cycleTime!);
    }
    const keptRate = (line: AttainmentTuple, key: string): number | undefined => {
      const job = keptByShift.get(line.shiftId)?.jobs.find((j) => j.jobNumber.trim().toUpperCase() === key);
      return job && job.pieces > 0 && (job.hours ?? 0) > 0 ? job.hours! / job.pieces : undefined;
    };
    const hoursPerPiece = (line: AttainmentTuple): number | undefined => {
      const key = (line.jobNumber || line.leadJob || '').trim().toUpperCase();
      if (!key) return undefined;
      return rateByJob.get(key) ?? ctByJob.get(press + '|' + key) ?? keptRate(line, key);
    };
    const pieceLines: AttainmentTuple[] =
      comparisonMode === 'schedule'
        ? [...new Set([...periodShifts, ...signedShifts])].flatMap((sid) => {
            const kept = keptByShift.get(sid);
            return kept
              ? keptPlanTuples(kept, all, awaitingSignOff[i].has(sid))
              : scheduleTuplesForShift(all, planning, m.machineCode, sid, now, awaitingSignOff[i].has(sid), planCtx);
          })
        : [
            ...keptShiftTuples(
              [...keptByShift.values()].filter((p) => signedShifts.has(p.shiftId) || periodShifts.includes(p.shiftId)),
              all,
              awaitingSignOff[i],
              equalWeight,
            ),
            ...savedScheduleTuples(all.filter((r) => !keptByShift.has(r.shiftId)), equalWeight),
            ...idleShiftTuples(
              m.machineCode,
              periodShifts.filter((sid) => !signedShifts.has(sid) && !keptByShift.has(sid)),
              planning,
              now,
              awaitingSignOff[i],
              equalWeight,
              planCtx,
            ),
          ];
    return withStandardHours(markUnsignedLines(pieceLines, unsignedByMachine[i]), hoursPerPiece, equalWeight);
    });
    // The shift's standby press is contingency, not commitment: where more
    // presses were planned than the shift had operators, one press's plan
    // is left out (core/kpi-attainment `withStandbyPress`).
    // The people who could run a planned press: not a supervisor without
    // production of their own, not somebody on a press that had no plan —
    // and no press that runs unattended is waiting for one of them.
    const crews = pressCrewsByShift(perMachineProd.flat());
    const judged = withStandbyPress(
      perPress.flat(),
      (shiftId, planned) =>
        (crews.get(shiftId)?.operators ?? []).filter((o) => o.presses.some((press) => planned.has(press))).length,
      (shiftId) => unattendedPresses(crews.get(shiftId)?.unattended),
    );
    let at = 0;
    return perPress.map((own) => judged.slice(at, (at += own.length)));
  })();

  // The orders behind those figures, for the Output tooltip. The lines above
  // can be a whole shift in one (a sign-off's saved total, an idle press, an
  // equal-weight share), so the orders are read from the plan itself: the
  // plan kept for the shift, else what each figure falls back to.
  const startOf = (sid: string): number => shiftBounds(sid)?.start.getTime() ?? 0;
  const planByMachine: PlanLine[][] = S!.machines.map((m, i) => {
    const all = perMachineProd[i];
    const press = m.machineCode.trim().toUpperCase();
    const kept = new Map(
      shiftPlans.filter((p) => p.machineCode.trim().toUpperCase() === press).map((p) => [p.shiftId, p] as const),
    );
    const signed = new Set(all.map((r) => r.shiftId));
    const standby = new Set(linesByMachine[i].filter((l) => l.standby).map((l) => l.shiftId));
    return [...new Set([...periodShifts, ...signed])].sort((a, b) => startOf(a) - startOf(b)).flatMap((sid) => {
      const plan = kept.get(sid);
      const lines = plan
        ? keptPlanTuples(plan, all)
        : comparisonMode === 'saved' && signed.has(sid)
          ? savedPlanLines(all.filter((r) => r.shiftId === sid))
          : scheduleTuplesForShift(all, planning, m.machineCode, sid, now, false, planCtx);
      return lines
        .filter((l) => l.source !== 'unscheduled' && l.planned !== 0)
        .map((l): PlanLine => ({
          machineCode: m.machineCode,
          shiftId: sid,
          jobNumber: l.jobNumber,
          ...(l.leadJob ? { leadJob: l.leadJob } : {}),
          pieces: l.planned,
          ...(standby.has(sid) ? { standby: true } : {}),
        }));
    });
  });

  const charts = new Map<string, ChartBucket>();
  const chartCells: ChartCell[] = [];
  // Every (machine, shift instance) in the window, for the Mango IMPW
  // findings. Collected here rather than from the rendered rows because
  // byShift rolls Day/Afternoon/Night across the whole period — an
  // improvement ticket needs the ONE shift it happened on (Mango's Date of
  // occurrence is a required field).
  const impwSlices: ImpwSlice[] = [];
  const rows: KpiRow[] = S!.machines.map((m, i) => {
    const all = perMachineProd[i];
    // PMD_Production / PMD_LiveStatus now carry JobHead_PartNum on
    // every row. Use it as the authoritative source — overrides the
    // planning fallback so a job whose order has rolled off Epicor
    // still resolves a swatch.
    for (const r of all) {
      if (r.partNumber) partNumByJob.set(r.jobNumber, r.partNumber);
      // Production wins for partDescription too — see partDescByJob
      // comment above. Skip blanks so we never blow away a planning seed
      // with an empty production row (the non-canonical slots carry '').
      if (r.partDescription) partDescByJob.set(r.jobNumber, r.partDescription);
    }
    const lines = linesByMachine[i];
    const linesFor = (code: ShiftCode): AttainmentTuple[] =>
      lines.filter((line) => parseShiftId(line.shiftId)?.code === code);
    const planFor = (code: ShiftCode): PlanLine[] =>
      planByMachine[i].filter((line) => parseShiftId(line.shiftId)?.code === code);
    // A saved plan is the press's for the shift, not any one order's: it
    // cannot be shared out between the orders after the fact, so the order
    // rows of a wider period show what they made and no plan.
    const orderLines = (l: AttainmentTuple[]): AttainmentTuple[] => (comparisonMode === 'saved' ? [] : l);
    // Single pass per machine: partition into byShift × byDateBucket, then
    // aggregate each slice once at the end. Avoids re-filtering `all` 3×
    // and re-walking each shift slice to bucket by date.
    const buckets = new Map<ShiftCode, Map<string, ProductionRecord[]>>();
    for (const code of SHIFT_ORDER) buckets.set(code, new Map());
    for (const r of all) {
      const p = parseShiftId(r.shiftId);
      if (!p) continue;
      const dateKey = r.shiftId.slice(0, 10);
      const m2 = buckets.get(p.code);
      if (!m2) continue;
      const arr = m2.get(dateKey) ?? [];
      arr.push(r);
      m2.set(dateKey, arr);
    }
    // Signed ShiftTarget snapshots define the comparison buckets for every period.

    const byShift: Record<ShiftCode, ShiftAgg> = {
      Day: emptyAgg(),
      Afternoon: emptyAgg(),
      Night: emptyAgg(),
    };
    const jobsByShift: Record<ShiftCode, JobAgg[]> = {
      Day: [],
      Afternoon: [],
      Night: [],
    };
    const operatorsByShift: Record<ShiftCode, string[]> = { Day: [], Afternoon: [], Night: [] };
    for (const code of SHIFT_ORDER) {
      const shiftBuckets = buckets.get(code)!;
      const flat: ProductionRecord[] = [];
      const stdAcc: Array<{ dieStdHrs: number; colorStdHrs: number; insertStdHrs: number }> = [];
      for (const [dateKey, recs] of shiftBuckets) {
        flat.push(...recs);
        const k = aggregate(recs, ctByJob, weigh);
        // Standards use signed status blocks. Every comparison uses the
        // saved tuple targets; Last 24h caps over-production per job.
        const bShiftId = `${dateKey}-${code}`;
        // foldBreakdowns keeps B slots only — k.downtimeHrs is the downtime
        // *kind* and also carries M (Break/Relief), which every shift books.
        const bdFolded = foldBreakdowns(recs, SLOT_MINUTES / 60);
        impwSlices.push({
          machineCode: m.machineCode,
          machineName: m.displayName,
          shiftId: bShiftId,
          output: k.output,
          reject: k.scrap,
          yieldPct: yieldPctOf(k.goodKg, k.rejectKg),
          breakdownHrs: +bdFolded.reduce((a, b) => a + b.hours, 0).toFixed(2),
          breakdowns: bdFolded,
          // Part # / description come from the maps above, not from the row
          // in hand: they are denormalised onto the canonical slot only, so
          // reading them off a per-status row would leave the ticket blank.
          jobs: [...new Set(recs.map((r) => r.jobNumber).filter(Boolean))].map((jobNumber) => ({
            jobNumber,
            partNumber: partNumByJob.get(jobNumber) ?? '',
            partDescription: partDescByJob.get(jobNumber) ?? '',
          })),
          // Written into the shift's Handover when Mango confirmed a ticket,
          // so every device knows it is already raised — not just the browser
          // that raised it.
          raisedTicket: impwTicketFromHandovers(recs.map((r) => r.handoverNote)),
        });
        stdAcc.push(setupStandardHours(countSetupEvents(recs)));
        const cb = charts.get(dateKey) ?? {
          key: dateKey, // full YYYY-MM-DD — the month rollup groups on it
          label: dateKey.slice(5), // MM-DD
          byShift: { Day: emptyChartShift(), Afternoon: emptyChartShift(), Night: emptyChartShift() },
        };
        const cell = cb.byShift[code];
        cell.good += k.output;
        cell.reject += k.scrap;
        cell.runHrs += k.runHrs;
        cell.downHrs += k.downtimeHrs;
        cell.setupHrs += k.setupHrs;
        cell.unratedRunHrs += k.unratedRunHrs;
        cell.stdHours += k.stdHours;
        cell.ratedJobs += k.ratedJobs;
        charts.set(dateKey, cb);
        // The same shift per order, for the chart filter: every figure is
        // summed per order in aggregate, so the orders add up to the cell.
        const byJobRecs = new Map<string, ProductionRecord[]>();
        for (const r of recs) byJobRecs.set(r.jobNumber, [...(byJobRecs.get(r.jobNumber) ?? []), r]);
        for (const [job, jr] of byJobRecs) {
          const kj = aggregate(jr, ctByJob);
          chartCells.push({
            machine: m.machineCode,
            job,
            day: dateKey,
            shift: code,
            cell: {
              good: kj.output,
              reject: kj.scrap,
              runHrs: kj.runHrs,
              downHrs: kj.downtimeHrs,
              setupHrs: kj.setupHrs,
              unratedRunHrs: kj.unratedRunHrs,
              stdHours: kj.stdHours,
              ratedJobs: kj.ratedJobs,
            },
          });
        }
      }
      byShift[code] = toAgg(aggregate(flat, ctByJob, weigh));
      operatorsByShift[code] = operatorsOf(flat);
      for (const std of stdAcc) addStd(byShift[code], null, std);
      addTuples(byShift[code], linesFor(code));
      byShift[code].plan = planFor(code);

      // 3rd-level breakdown: group this shift's records by JobNum,
      // aggregate each, attach the part description (first two words).
      const byJob = new Map<string, ProductionRecord[]>();
      for (const r of flat) {
        const arr = byJob.get(r.jobNumber) ?? [];
        arr.push(r);
        byJob.set(r.jobNumber, arr);
      }
      jobsByShift[code] = jobRollup(byJob, orderLines(linesFor(code)), planFor(code));
    }
    const total = toAgg(aggregate(all, ctByJob, weigh));
    // Machine total = Σ of its shift standards, and every plan line it has.
    for (const code of SHIFT_ORDER) {
      const s = byShift[code];
      addStd(total, null, {
        dieStdHrs: s.dieStdHrs ?? 0,
        colorStdHrs: s.colorStdHrs ?? 0,
        insertStdHrs: s.insertStdHrs ?? 0,
      });
    }
    addTuples(total, lines);
    total.plan = planByMachine[i];

    // Per-Job# rollup across every shift in the period. The supervisor
    // uses this to answer "how is each order doing on 1600T over the
    // week?" without scanning three shift sub-tables. Listed in the
    // sequence the press finished them, so the rollup reads down the
    // week the way the machine lived it.
    const allByJob = new Map<string, ProductionRecord[]>();
    for (const r of all) {
      if (!r.jobNumber) continue;
      const arr = allByJob.get(r.jobNumber) ?? [];
      arr.push(r);
      allByJob.set(r.jobNumber, arr);
    }
    const byJobTotal: JobAgg[] = jobRollup(allByJob, orderLines(lines), planByMachine[i]);

    return {
      machineCode: m.machineCode,
      handovers: collectHandovers(all),
      total,
      byShift,
      operators: operatorsOf(all),
      operatorsByShift,
      jobsByShift,
      byJobTotal,
      unsigned: unsignedByMachine[i],
    };
  });

  S!.rows = rows;
  // Who was on: operators off the sheets, and the supervisors who signed —
  // they sign every press and run none, so they are counted by shift and
  // for the floor, not against a press.
  const everyRecord = perMachineProd.flat();
  const staffOf = (code: ShiftCode): Staffing =>
    shiftStaffing(everyRecord.filter((r) => parseShiftId(r.shiftId)?.code === code), S!.roster);
  S!.staffByShift = { Day: staffOf('Day'), Afternoon: staffOf('Afternoon'), Night: staffOf('Night') };
  S!.staff = floorStaffing(everyRecord, SHIFT_ORDER.map((code) => S!.staffByShift[code]));
  // Judged against the SAME thresholds the table paints with, so a Mango
  // ticket can never claim a shift missed a target the screen shows as met.
  S!.impwSlices = impwSlices;
  S!.impwFindings = detectImpwFindings(impwSlices, {
    yieldTarget: S!.thresholds.yieldAmber,
    rejectPerShiftMax: REJECT_PER_SHIFT_MAX,
  });

  // Every changeover and breakdown in the window, floor-wide, for the
  // supervisor's box plot. Collected across all presses at once so the
  // distribution answers "how long does a die change take HERE", not
  // "on this one machine" — but each event keeps its press and order so
  // an outlier can be named.
  S!.changeoverEvents = collectChangeoverEvents(perMachineProd.flat());
  // Every stop as it was recorded, signed off or not: a safety stop does not
  // wait for a signature to have happened.
  S!.stops = breakdownStops(perMachineRead.flat());
  S!.pressRunHrs = pressRunHours(perMachineRead.flat());
  S!.corrections = corrections;
  // The hot-stamping press is a different process and its stoppages are
  // drawn separately (see hstampSetupBoxSeries): its setup codes mean one
  // thing between them, and mixed into the floor-wide boxes they widened
  // the die / insert distributions with work that is not a die change.
  S!.hstampCodes = new Set(S!.machines.filter(isHotStampMachine).map((m) => m.machineCode));
  // Per operator, signed-off work only like everything else here. The
  // hot-stamp press's setups are not judged against the injection limits.
  // The supervisor's machine pick carries over to the new window.
  const hstampCodes = S!.hstampCodes;
  S!.ops.records = perMachineProd.flat();
  S!.ops.ctByJob = ctByJob;
  S!.ops.stopsOn = (mc) => !hstampCodes.has(mc);
  S!.ops.weekly = to.getTime() - from.getTime() > 31 * 86_400_000;
  S!.ops.machineOrder = S!.machines.filter((m) => !isHotStampMachine(m)).map((m) => m.machineCode);
  applyMachineFilter(S!.ops);
  S!.hstampSetupEvents = collectSetupEvents(
    perMachineProd.filter((_, i) => S!.hstampCodes.has(S!.machines[i].machineCode)).flat(),
  );
  // order → part → die, so a die change can be attributed to the tool it
  // fitted. partNumByJob is production-first (see above), which matters
  // here: an order that has rolled off Epicor planning still resolves.
  const dieByPart = new Map<string, string>();
  for (const c of dieColorList) {
    if (c.dieNumber) dieByPart.set(c.partNumber.trim().toUpperCase(), c.dieNumber.trim());
  }
  S!.dieByJob = new Map(
    Array.from(partNumByJob.entries())
      .map(([job, part]) => [job, dieByPart.get(part.trim().toUpperCase()) ?? ''] as const)
      .filter(([, die]) => die),
  );
  S!.dieNameByNumber = new Map();
  for (const c of dieColorList) {
    const no = c.dieNumber.trim();
    if (no && c.die.trim() && !S!.dieNameByNumber.has(no)) S!.dieNameByNumber.set(no, c.die.trim());
  }
  S!.rejectEvents = rejectEvents;
  S!.downtimeEvents = downtimeEvents;

  // Floor-wide totals split by PMD_ProductDieColor.Category. Resolution
  // chain per record: JobNum → Part # (partNumByJob, fully populated by
  // the rows pass above — records win over planning) → Category. Parts
  // with no category row land in "Other" so the subtotals always sum to
  // the grand TOTAL.
  //
  // Exception: anything run on the hot-stamping press is bucketed as its
  // own "Hstamp" category (machine wins over part category) so hot-stamp
  // output shows on its own line in the Chair / Shell / Component summary
  // instead of disappearing into "Other" — which is where its
  // uncategorised parts landed before. Bucketing stays exclusive, so
  // pulling Hstamp out deducts exactly that total from "Other" and the
  // subtotals still sum to the grand TOTAL.
  const categoryByPart = new Map<string, string>();
  for (const c of dieColorList) {
    if (c.category) categoryByPart.set(c.partNumber.trim().toUpperCase(), c.category);
  }
  const byCategory = new Map<string, ProductionRecord[]>();
  const categoryFor = (machine: Machine, partNumber: string): string => {
    if (isHotStampMachine(machine)) return 'Hstamp';
    const part = partNumber.trim().toUpperCase();
    return (part && categoryByPart.get(part)) || 'Other';
  };
  for (const recs of perMachineProd) {
    for (const r of recs) {
      const machine = S!.machines.find((m) => m.machineCode === r.machineCode);
      const part = partNumByJob.get(r.jobNumber) ?? '';
      const cat = machine ? categoryFor(machine, part) : 'Other';
      const arr = byCategory.get(cat) ?? [];
      arr.push(r);
      byCategory.set(cat, arr);
    }
  }
  // Plan lines go to the category of their part, by the same rule — so a
  // press that was planned and never ran still counts against its category.
  const partByJobKey = new Map(
    [...partNumByJob].map(([job, part]) => [job.trim().toUpperCase(), part] as const),
  );
  const linesByCategory = new Map<string, AttainmentTuple[]>();
  S!.machines.forEach((machine, i) => {
    for (const line of linesByMachine[i] ?? []) {
      // A saved shift's plan goes with the order that made most of it.
      const job = line.leadJob ?? line.jobNumber;
      const cat = categoryFor(machine, partByJobKey.get(job.trim().toUpperCase()) ?? '');
      const arr = linesByCategory.get(cat) ?? [];
      arr.push(line);
      linesByCategory.set(cat, arr);
      if (!byCategory.has(cat)) byCategory.set(cat, []);
    }
  });
  const planByCategory = new Map<string, PlanLine[]>();
  S!.machines.forEach((machine, i) => {
    for (const line of planByMachine[i]) {
      const cat = categoryFor(machine, partByJobKey.get((line.jobNumber || line.leadJob || '').trim().toUpperCase()) ?? '');
      planByCategory.set(cat, [...(planByCategory.get(cat) ?? []), line]);
    }
  });
  S!.productByJob = new Map(
    [...partByJobKey].map(([job, partNumber]) => [job, { partNumber, description: '' }] as const),
  );
  for (const [job, description] of partDescByJob) {
    const key = job.trim().toUpperCase();
    S!.productByJob.set(key, { partNumber: S!.productByJob.get(key)?.partNumber ?? '', description });
  }
  const catTotalsOf = (code: ShiftCode | null): Array<{ category: string; agg: ShiftAgg }> => {
    const onShift = (x: { shiftId: string }): boolean => !code || parseShiftId(x.shiftId)?.code === code;
    return Array.from(byCategory.entries())
      .map(([category, allRecs]) => {
        const recs = allRecs.filter(onShift);
        const catLines = (linesByCategory.get(category) ?? []).filter(onShift);
        const agg = recs.length ? toAgg(aggregate(recs, ctByJob, weigh)) : emptyAgg();
        addTuples(agg, catLines);
        agg.plan = (planByCategory.get(category) ?? []).filter(onShift);
        return { category, agg, blank: !recs.length && !catLines.length };
      })
      // The period's list keeps every category it found; one shift's list
      // drops those that shift had nothing to do with.
      .filter((c) => !code || !c.blank)
      .map(({ category, agg }) => ({ category, agg }))
      .sort((a, b2) => b2.agg.output - a.agg.output);
  };
  S!.catTotals = catTotalsOf(null);
  S!.catTotalsByShift = { Day: catTotalsOf('Day'), Afternoon: catTotalsOf('Afternoon'), Night: catTotalsOf('Night') };

  // paretoMachines = ['', ...machineCodes] above; index 0 is the floor,
  // indices 1..N are the per-machine slices. The drill-down keys on the
  // machine code (or 'FLOOR') to look up the right slice.
  const rejectByMachine = new Map<string, ParetoSlice[]>();
  const downtimeByMachine = new Map<string, ParetoSlice[]>();
  S!.machines.forEach((m, i) => {
    rejectByMachine.set(
      m.machineCode,
      applyRejectDescriptions(rejectParetoBy[i + 1] ?? [], S!.rejectDescByCode),
    );
    downtimeByMachine.set(m.machineCode, downtimeParetoBy[i + 1] ?? []);
  });
  S!.rejectPareto = {
    floor: applyRejectDescriptions(rejectParetoBy[0] ?? [], S!.rejectDescByCode),
    byMachine: rejectByMachine,
  };
  S!.downtimePareto = {
    floor: downtimeParetoBy[0] ?? [],
    byMachine: downtimeByMachine,
  };

  S!.chartCells = chartCells;
  S!.chartBuckets = Array.from(charts.entries())
    .sort(([a], [b2]) => (a < b2 ? -1 : a > b2 ? 1 : 0))
    .map(([, v]) => v);
  // Drop expansions for months the new range no longer covers, so changing
  // the dates can't leave a month open that isn't on screen — and so the
  // newest month (always daily anyway) never lingers in the set.
  const live = new Set(S!.chartBuckets.map((b) => monthOf(b.key)));
  for (const m of [...S!.expandedMonths]) if (!live.has(m)) S!.expandedMonths.delete(m);
  state.errors = errors;
  state.loading = false;
  render();
  // The factory's Efficiency needs Assembly's figures for the same days:
  // read after the page is up, so PMD's own figures never wait on them.
  state.factory = null;
  if (assemblyRef) {
    assemblyFloorTotals(assemblyRef, fromKey, toKey).then(
      (t) => {
        if (version !== computeVersion || S !== state) return;
        state.factory = t;
        render();
      },
      (e) => {
        if (version !== computeVersion || S !== state) return;
        state.factory = { error: (e as Error).message || 'read failed' };
        render();
      },
    );
  }
}

function colourClass(v: number | null, green: number, amber: number): string {
  if (v == null) return 'gray';
  if (v >= green) return 'green';
  if (v >= amber) return 'amber';
  return 'red';
}

function comparisonLabel(): 'Schedule Adherence' {
  return kpiComparisonLabel(kpiComparisonMode(S!.period));
}

type ComparisonSlice = Pick<
  ShiftAgg,
  | 'attainedOutput'
  | 'expOutput'
  | 'attainedHrs'
  | 'expHrs'
  | 'comparisonCovered'
  | 'comparisonTotal'
  | 'unscheduledOutput'
  | 'unsignedLines'
  | 'idleLines'
  | 'standbyLines'
  | 'standbyHrs'
  | 'savedLines'
  | 'fallbackLines'
>;

function comparisonPct(a: ComparisonSlice): number | null {
  return a.comparisonCovered === a.comparisonTotal && a.attainedHrs != null && a.expHrs != null && a.expHrs > 0
    // Never past 100 %: a standby press's output only makes up what the
    // shift's other presses fell short by, and a slice that holds the
    // standby without the press it stood in for is capped the same way.
    ? Math.min(100, Math.round((a.attainedHrs / a.expHrs) * 100))
    : null;
}

/** What a slice's standby presses mean for its figure, for a tooltip. */
function standbyLine(a: Pick<ComparisonSlice, 'standbyLines' | 'standbyHrs'>): string {
  if (!a.standbyLines) return '';
  return ' Standby press: ' + a.standbyLines + ' plan line' + (a.standbyLines === 1 ? '' : 's')
    + ' left out of the plan' + (S!.equalWeight ? '' : ' (' + a.standbyHrs.toFixed(1) + ' standard h)')
    + ' — more presses were planned in the shift than it had people to run them (a supervisor counts only with production of their own; somebody on a press with no plan does not; a press that runs unattended needs nobody), and the one that made least is taken as the standby.'
    + ' What it made still counts, up to what the shift\'s other presses fell short by.';
}

/** Standard hours earned of those planned, for a tooltip. */
function hoursLine(a: Pick<ComparisonSlice, 'attainedHrs' | 'expHrs'>): string {
  return S!.equalWeight
    ? ''
    : ' Standard hours: earned ' + (a.attainedHrs ?? 0).toFixed(1) + ' h of ' + (a.expHrs ?? 0).toFixed(1) + ' h planned.';
}

function floorAdherenceTitle(a: ComparisonSlice): string {
  if (!a.comparisonTotal) return 'Nothing was planned in this period.';
  return 'Floor Schedule Adherence = Σ standard hours earned ÷ Σ standard hours planned, over every press and every finished shift of the period'
    + ' (pieces × the part\'s standard hours per piece — pieces of different parts cannot be added, their standard hours can).'
    + hoursLine(a)
    + (a.comparisonCovered < a.comparisonTotal
      ? ' ' + (a.comparisonTotal - a.comparisonCovered) + ' of ' + a.comparisonTotal
        + ' plan lines have no known quantity or rate — no percentage until they do.'
      : '')
    + standbyLine(a);
}

function comparisonTitle(a: ComparisonSlice): string {
  const missing = a.comparisonCovered < a.comparisonTotal;
  if (kpiComparisonMode(S!.period) === 'schedule') {
    return 'Plan = Planning.csv: each order\'s share of the shift\'s planned runtime × JobOper_ProdStandard,'
      + ' in the shifts its "no of shift" is crewed for, up to the order quantity — counted whether the press ran or not.'
      + ' An order no longer in Planning.csv uses the ShiftTarget saved when it ran.'
      + ' Credited = min(Good, plan) per order. Adherence = Σ credited × standard hours per piece ÷ Σ plan × standard hours per piece.'
      + hoursLine(a)
      + ' ' + a.comparisonCovered + '/' + a.comparisonTotal + ' planned orders have a known quantity'
      + (missing ? ' — incomplete plan: percentage and full plan total are unavailable.' : '.')
      + ' Planned ' + (a.expOutput ?? 0) + ' pcs; credited ' + (a.attainedOutput ?? 0) + ' pcs.'
      + (a.unscheduledOutput > 0
        ? ' ' + a.unscheduledOutput + ' pcs made on orders not planned here — not credited.'
        : '')
      + (a.unsignedLines > 0
        ? ' ' + a.unsignedLines + ' planned order-shift' + (a.unsignedLines === 1 ? ' is' : 's are')
          + ' not signed off yet — planned, nothing credited until signed.'
        : '')
      + (a.savedLines > 0
        ? ' ' + a.savedLines + ' planned order-shift' + (a.savedLines === 1 ? '' : 's')
          + ' ' + (a.savedLines === 1 ? 'is' : 'are')
          + ' judged by the plan kept while the shift ran (PMD_ShiftPlan) — Planning.csv may have moved '
          + (a.savedLines === 1 ? 'it' : 'them') + ' since.'
        : '')
      + standbyLine(a);
  }
  const plural = (n: number, one: string): string => n + ' ' + one + (n === 1 ? '' : 's');
  return 'Plan = the plan kept for each press-shift while it ran (PMD_ShiftPlan), credited min(Good, plan) per order;'
    + ' a signed press-shift with no kept plan uses what its sign-off saved: its Last 24h Schedule Adherence'
    + ' (PMD_Production.ScheduleAttain) and the pieces its plan asked for (SchedulePlan). Credited = ScheduleAttain × SchedulePlan.'
    + (S!.equalWeight
      ? ' Some shifts were signed before SchedulePlan existed, so there is nothing to weight by:'
        + ' this is the plain average of ' + plural(a.comparisonTotal, 'machine-shift') + ', each counted once.'
      : ' Adherence = Σ credited × standard hours per piece ÷ Σ plan × standard hours per piece.'
        + hoursLine(a)
        + ' Planned ' + (a.expOutput ?? 0) + ' pcs; credited ' + (a.attainedOutput ?? 0) + ' pcs.')
    + (a.fallbackLines > 0
      ? ' ' + plural(a.fallbackLines, S!.equalWeight ? 'machine-shift' : 'order-shift')
        + ' signed before the plan was saved use the ShiftTarget saved when they ran, capped per order.'
      : '')
    + (missing
      ? ' ' + (a.comparisonTotal - a.comparisonCovered) + ' of ' + a.comparisonTotal
        + ' have no known plan quantity — percentage and plan total are unavailable.'
      : '')
    + (a.idleLines > 0
      ? ' ' + plural(a.idleLines, 'machine-shift') + ' planned with nothing signed: the plan counts, nothing is credited.'
        + ' The plan is the one kept for the press while the shift ran (PMD_ShiftPlan), or else what Planning.csv still holds.'
        + (a.unsignedLines > 0 ? ' ' + a.unsignedLines + ' of them booked work nobody has signed off yet.' : '')
      : '')
    + (a.unscheduledOutput > 0
      ? ' ' + a.unscheduledOutput + ' pcs made in shifts with nothing planned on the press — not credited.'
      : '')
    + standbyLine(a);
}

/** Output and plan come from the same signed machine-shift-job tuples. */
function outputCell(a: ComparisonSlice & { output: number; plan: ReadonlyArray<PlanLine> }): string {
  // The orders that were planned, not how the plan is worked out: that is
  // the Schedule Adherence column's tooltip.
  const title = escapeHtml(planListText(a.plan, (job) => S!.productByJob.get(job)));
  const hasData = a.comparisonTotal > 0 || a.output > 0;
  if (!hasData) return '<td class="num">—</td>';
  // Wider periods: an order row has no share of its shift's saved plan, and
  // the equal-weight average has no pieces to show beside the output.
  if (kpiComparisonMode(S!.period) === 'saved' && (a.comparisonTotal === 0 || S!.equalWeight)) {
    const pct = comparisonPct(a);
    const cls = pct == null ? '' : planColourClass(pct, S!.thresholds);
    return '<td class="num ' + cls + '" title="' + title + '">' + a.output + '</td>';
  }
  const complete = a.comparisonCovered === a.comparisonTotal && a.expOutput != null;
  const plan = complete ? String(a.expOutput) : '—';
  const pct = comparisonPct(a);
  const cls = pct == null ? '' : planColourClass(pct, S!.thresholds);
  return '<td class="num ' + cls + '" title="' + title + '">'
    + a.output + ' <span class="kpi-exp">/' + plan + '</span></td>';
}

/** Beside a row's name when it holds work booked and not signed off
 *  (`tuples`, core/unsigned): its figures credit none of it until it is —
 *  or when all it was planned for was as a shift's standby press: its "—"
 *  is "not held to a plan", not "nothing planned". `withPress` names the
 *  press in the tooltip (the TOTAL row's list covers every press). */
function unsignedTag(a: ComparisonSlice, tuples: ReadonlyArray<UnsignedTuple> = [], withPress = false): string {
  if (tuples.length) {
    const shown = tuples.slice(0, 12).map((t) => unsignedLabel(t, withPress));
    const more = tuples.length > shown.length ? ['… and ' + (tuples.length - shown.length) + ' more'] : [];
    const title = 'Not signed off yet — booked on the sheet, credited nothing until it is signed:\n'
      + [...shown, ...more].join('\n')
      + (a.unsignedLines > 0 ? '\nTheir plan counts: ' + a.unsignedLines + ' planned order-shift' + (a.unsignedLines === 1 ? '' : 's') + '.' : '');
    return '<span class="kpi-unsigned" title="' + escapeHtml(title) + '">'
      + (tuples.length > 1 ? tuples.length + ' ' : '') + 'unsigned</span>';
  }
  if (a.standbyLines > 0 && a.comparisonTotal === 0) {
    return '<span class="kpi-unsigned kpi-standby" title="' + escapeHtml(standbyLine(a).trim()) + '">standby</span>';
  }
  return a.unsignedLines > 0 && a.unsignedLines === a.comparisonTotal
    ? '<span class="kpi-unsigned" title="Booked, not signed off yet: the plan counts, nothing is credited until it is signed.">unsigned</span>'
    : '';
}

/** The tuples of one shift code (Day / Afternoon / Night). */
const unsignedOn = (tuples: ReadonlyArray<UnsignedTuple>, code: ShiftCode | null | undefined): UnsignedTuple[] =>
  code ? tuples.filter((t) => parseShiftId(t.shiftId)?.code === code) : [...tuples];

/** Die / Colour / Insert hour cell judged against the standard allowance
 *  (changeovers × standard, one per order). Blue = within standard,
 *  amber = one block
 *  over, red = worse; plain when the slice wasn't judged / had none. */
function setupCell(actualHrs: number, stdHrs: number | null, stdEachHrs: number, label: string): string {
  const v = actualHrs ? actualHrs.toFixed(1) : '—';
  // Changeover hours ride the ordinary green/amber/red system — within
  // standard is green (not the plan-blue used for Output). setupJudgement
  // still returns 'blue' for at/under standard; remap it to green here.
  const cls = setupJudgement(actualHrs, stdHrs).replace('blue', 'green');
  if (!cls) return `<td class="num">${v}</td>`;
  const changeovers = Math.round((stdHrs ?? 0) / stdEachHrs);
  const title = `${label}: ${changeovers} changeover${changeovers === 1 ? '' : 's'} × ${stdEachHrs}h standard = ${(stdHrs ?? 0).toFixed(1)}h allowed — actual ${actualHrs.toFixed(1)}h${
    actualHrs > (stdHrs ?? 0) ? ` (+${(actualHrs - (stdHrs ?? 0)).toFixed(1)}h over)` : ' (within standard)'
  }`;
  return `<td class="num ${cls}" title="${escapeHtml(title)}">${v}</td>`;
}

/** The two halves of a handover's stamp, kept apart because the detail list
 *  stacks them down a narrow rail and the table cell joins them on one line. */
function handoverStamp(shiftId: string, compact = false): { date: string; shift: string } {
  const p = parseShiftId(shiftId);
  if (!p) return { date: shiftId || 'Unknown shift', shift: '' };
  // Midday avoids DST / timezone edge cases when formatting this wall date.
  const date = new Date(p.year, p.month - 1, p.day, 12).toLocaleDateString('en-AU', {
    day: '2-digit',
    month: 'short',
    ...(compact ? {} : { year: 'numeric' as const }),
  });
  return { date, shift: compact ? p.code : `${p.code} shift` };
}

function handoverShiftLabel(shiftId: string, compact = false): string {
  const { date, shift } = handoverStamp(shiftId, compact);
  return shift ? `${date} · ${shift}` : date;
}

/** One compact entry on the machine row. Detail text never participates in
 *  the table's width calculation; the button opens the full grouped view. */
function formatHandoverCell(machineCode: string, handovers: HandoverEntry[]): string {
  if (handovers.length === 0) return '<td class="kpi-ho-cell muted">—</td>';
  const sorted = sortHandoversNewest(handovers);
  const latest = sorted[0];
  const countLabel = `${sorted.length} handover${sorted.length === 1 ? '' : 's'}`;
  const latestLabel = `${handoverShiftLabel(latest.shiftId, true)} · Job ${latest.jobNumber || '—'}`;
  return `<td class="kpi-ho-cell">
    <button type="button" class="kpi-ho-summary" data-handover-machine="${escapeHtml(
      machineCode,
    )}" aria-haspopup="dialog" aria-label="View ${escapeHtml(countLabel)} for ${escapeHtml(
      machineCode,
    )}" title="${escapeHtml(`${countLabel} · latest: ${latestLabel}`)}">
      <span class="kpi-ho-count">${sorted.length}</span>
      <span class="kpi-ho-latest">${escapeHtml(latestLabel)}</span>
      <span class="kpi-ho-arrow" aria-hidden="true">›</span>
    </button>
  </td>`;
}

/** Expanded hierarchy rows intentionally carry no Handover content. */
function emptyHandoverCell(): string {
  return '<td class="kpi-ho-cell kpi-ho-empty" aria-hidden="true"></td>';
}

function handoverField(icon: string, label: string, value: string): string {
  if (!value) return '';
  return `<div class="kpi-ho-field">
    <span class="kpi-ho-field-label">${icon} ${escapeHtml(label)}</span>
    <p>${escapeHtml(value)}</p>
  </div>`;
}

/**
 * Full Handover history for one machine: one flat row per handover, newest
 * shift first and Job # order within a shift.
 *
 * The rows are deliberately NOT boxed per shift. What the notes are read
 * for is the text, and the stamp that identifies them (date, shift, job) is
 * three short strings — so it goes down a narrow rail on the left in small
 * type and the notes get the whole rest of the width. Boxing each shift
 * spent that width on chrome and made the dialog taller for the same
 * content, which is what forced the scrolling in the first place.
 */
function openHandoverDetail(machineCode: string, handovers: HandoverEntry[]): void {
  const sorted = sortHandoversNewest(handovers);
  const rows = sorted
    .map((h) => {
      const stamp = handoverStamp(h.shiftId);
      const notes =
        handoverField('🛠', 'Machine', h.machine) +
        handoverField('🧩', 'Mold', h.mold) +
        handoverField('📦', 'Material', h.material) +
        handoverField('📋', 'Method', h.method);
      return `<article class="kpi-ho-row">
        <div class="kpi-ho-meta">
          <b>${escapeHtml(stamp.date)}</b>
          <span class="kpi-ho-meta-shift">${escapeHtml(stamp.shift)}</span>
          <span class="kpi-ho-meta-job">${escapeHtml(h.jobNumber || '—')}</span>
        </div>
        <div class="kpi-ho-notes">${
          notes || '<p class="kpi-ho-none">No detail recorded.</p>'
        }</div>
      </article>`;
    })
    .join('');
  const mc = openModal(`<div class="bd-modal kpi-handover-modal">
    <div class="kpi-ho-modal-head">
      <div>
        <h2 class="bd-title">📝 Handover — ${escapeHtml(machineCode)}</h2>
        <p class="bd-sub">${sorted.length} handover${
          sorted.length === 1 ? '' : 's'
        } · newest first</p>
      </div>
      <button type="button" class="btn-primary-big kpi-ho-close" data-handover-close>Close</button>
    </div>
    <div class="kpi-ho-history">${rows}</div>
  </div>`);
  mc.querySelector('[data-handover-close]')?.addEventListener('click', closeModal);
}

/** Job-name row header: the job number is a button that opens the Trace
 *  detail popup (slot-by-slot timeline) for that job, followed by the
 *  muted part-description. */
function jobNameTh(jobNumber: string, partDescShort: string, fullDesc: string): string {
  return `<th class="kpi-job-name" title="${escapeHtml(fullDesc)}"><button type="button" class="kpi-job-link" data-job-trace="${escapeHtml(
    jobNumber,
  )}" title="View slot-by-slot Trace detail for ${escapeHtml(
    jobNumber,
  )}">${escapeHtml(jobNumber)}</button><span class="kpi-job-part">${escapeHtml(
    partDescShort,
  )}</span></th>`;
}

/** Color cell. Pass `undefined` for rolled-up rows (machine / shift /
 *  total) where there is no single colour to point at; pass a ColorTag
 *  on a job row to render swatch + label ("neutral" when no colour word
 *  was found in the part description). */
/** Operator column of a press, shift or order row: first names, the full
 *  names on hover. No names = a row that is not one press's work. */
function operatorCell(names?: ReadonlyArray<string>): string {
  if (!names || !names.length) return '<td class="kpi-op-cell muted">—</td>';
  return '<td class="kpi-op-cell" title="' + escapeHtml(names.join(', ')) + '">'
    + escapeHtml(names.map(firstName).join(', ')) + '</td>';
}

const NO_STAFF: Staffing = { crew: { operators: [], supervisors: [] }, overtime: [], shifts: 0, people: 0 };

/** 12, 12.5, 11.9 — people, to one decimal where it is not a whole number. */
function peopleCount(n: number): string {
  return String(+n.toFixed(1));
}

/** Operator column of a shift or floor total: how many people were on —
 *  operators and the supervisors who signed, somebody on overtime at half
 *  (`OVERTIME_SHARE`) — and who, on hover. `floor` = the three shifts
 *  added up; otherwise one kind of shift, averaged over its days. */
function crewCell(staff: Staffing, floor = false): string {
  const { crew } = staff;
  const names = crewSize(crew);
  if (!names) return '<td class="kpi-op-cell muted">—</td>';
  const shown = peopleCount(staff.people);
  const days = floor ? Math.max(...SHIFT_ORDER.map((code) => S!.staffByShift[code].shifts)) : staff.shifts;
  const lead = floor
    ? shown + ' people: Day + Afternoon + Night added up' + (days > 1 ? ', each averaged over its shifts' : '') + '.'
    : days > 1
      ? shown + ' people a shift on average, over ' + days + ' shifts.'
      : shown + (staff.people === 1 ? ' person' : ' people') + ' on shift.';
  const overtime = staff.overtime.length
    ? ' On overtime (not rostered on the shift, counted as ' + OVERTIME_SHARE + '): ' + staff.overtime.join(', ') + '.'
    : '';
  const title = lead
    + (days > 1 ? ' Seen in the period —' : '')
    + (crew.operators.length ? ' Operators (' + crew.operators.length + '): ' + crew.operators.join(', ') + '.' : '')
    + (crew.supervisors.length ? ' Supervisors (' + crew.supervisors.length + '): ' + crew.supervisors.join(', ') + '.' : '')
    + overtime;
  return '<td class="kpi-op-cell kpi-op-count" title="' + escapeHtml(title) + '">' + shown + '</td>';
}

function colorCell(c?: ColorTag): string {
  if (!c) return `<td class="kpi-color-cell muted">—</td>`;
  if (c.neutral) {
    return `<td class="kpi-color-cell"><span class="kpi-swatch is-neutral" aria-hidden="true"></span><span class="kpi-color-name muted">neutral</span></td>`;
  }
  return `<td class="kpi-color-cell"><span class="kpi-swatch" style="background:${c.hex}" aria-hidden="true"></span><span class="kpi-color-name">${escapeHtml(
    c.name,
  )}</span></td>`;
}

/** Rejects against the per-shift allowance, scaled by the shifts the
 *  figure rolls up — one verdict for a table cell and the headline tile. */
function rejectJudgement(reject: number, shifts: number): { cls: 'green' | 'red'; verdict: string } {
  const span = Math.max(1, shifts);
  const cls = reject <= REJECT_PER_SHIFT_MAX * span ? 'green' : 'red';
  const perShift =
    span === 1
      ? `${reject} in the shift`
      : `${reject} over ${span} shifts = ${(reject / span).toFixed(1)}/shift`;
  return { cls, verdict: `${perShift} · ${cls === 'green' ? '🟢 within' : '🔴 above'} ${REJECT_PER_SHIFT_MAX} per shift` };
}

/** Efficiency cell tooltip: what the figure is made of, or why there is none. */
function efficiencyTitle(a: {
  unratedRunHrs: number;
  ratedJobs: number;
  stdHours: number;
  runHrs: number;
  defaultStdHours?: number;
}): string {
  const dflt = a.defaultStdHours ?? 0;
  const atDefault =
    dflt > 0.05
      ? `\n${dflt.toFixed(1)} of them at the Hstamp default of ${HOT_STAMP_DEFAULT_MINUTES_PER_PIECE} min a piece (no JobOper_ProdStandard)`
      : '';
  return a.unratedRunHrs > 0
    ? `${a.unratedRunHrs.toFixed(1)} run hours have no production standard; Efficiency unavailable`
    : a.ratedJobs > 0
      ? `${a.stdHours.toFixed(1)} standard hours of output in ${a.runHrs.toFixed(1)} run hours${atDefault}`
      : 'No job in this slice carries a production standard';
}

/** Scrap a single shift is allowed before the number turns red. */
export const REJECT_PER_SHIFT_MAX = 5;

/**
 * Reject is judged PER SHIFT, never against the raw row total: five
 * rejects is one shift's tolerance, so a slice covering N shifts stays
 * green up to N × that. Scaling matters because the same column carries
 * one shift (sub-row) and a whole week of them (machine row, TOTAL) —
 * a flat cut-off would paint a machine red for three green shifts.
 *
 * When `drillKey` is given (machine code, or 'FLOOR') and the row has
 * scrap, the number becomes a button that opens the per-code Pareto
 * drill-down. Sub-rows (shift / job / category) pass nothing and render a
 * plain number.
 */
export function rejectCell(reject: number, shifts: number, drillKey?: string): string {
  // No scrap at all: a dash, uncoloured. Green here would read as a
  // measurement ("we made 0 bad parts") on rows that simply logged none.
  if (!reject) return `<td class="num">—</td>`;
  const { cls, verdict } = rejectJudgement(reject, shifts);
  if (!drillKey) {
    return `<td class="num ${cls}" title="${escapeHtml(verdict)}">${reject}</td>`;
  }
  return `<td class="num ${cls}"><button type="button" class="kpi-reject-drill" data-reject-drill="${escapeHtml(
    drillKey,
  )}" title="${escapeHtml(verdict)} — tap to break down by RejectCode (Pareto)">${reject}</button></td>`;
}

/** Same idea for Down hours: clickable on the machine head + floor TOTAL,
 *  opens the BDCode breakdown for that scope. Sub-rows stay plain. */
function downHrsCell(downHrs: number, drillKey?: string): string {
  const v = downHrs ? downHrs.toFixed(1) : '—';
  if (!drillKey || !downHrs) return `<td class="num">${v}</td>`;
  return `<td class="num"><button type="button" class="kpi-downtime-drill" data-downtime-drill="${escapeHtml(
    drillKey,
  )}" title="Break down ${downHrs.toFixed(1)} h of breakdown by BDCode (Pareto)">${v}</button></td>`;
}

/** Yield by weight, with the kilograms behind it and the plain piece count
 *  beside it: the two differ when big and small parts scrap differently. */
function yieldCell(a: Pick<ShiftAgg, 'output' | 'reject' | 'goodKg' | 'rejectKg' | 'estimatedKg'>): string {
  // Yield is meaningless without pieces: a slice with no output AND no
  // reject shows '—', not a green "100%" that reads as a perfect shift.
  if (!a.output && !a.reject) return '<td class="num">—</td>';
  const pct = yieldPctOf(a.goodKg, a.rejectKg);
  const kg = (v: number): string =>
    v.toLocaleString('en-AU', { minimumFractionDigits: v < 100 ? 1 : 0, maximumFractionDigits: v < 100 ? 1 : 0 }) + ' kg';
  const total = a.goodKg + a.rejectKg;
  const estimated = total > 0 ? Math.round((a.estimatedKg / total) * 100) : 0;
  const title = `By weight: ${kg(a.goodKg)} good, ${kg(a.rejectKg)} rejected\nBy pieces: ${yieldPctOf(a.output, a.reject)}%`
    + (a.estimatedKg > 0
      ? `\n${estimated < 1 ? 'Under 1' : estimated}% of the weight is estimated from press tonnage (no PartWeight on the die)`
      : '');
  return `<td class="num ${colourClass(pct, S!.thresholds.yieldGreen, S!.thresholds.yieldAmber)}" title="${escapeHtml(title)}">${pct}%</td>`;
}

function aggCells(
  a: ShiftAgg,
  _legacy: number | null = null,
  colourOee = true,
  rejectDrillKey?: string,
  downtimeDrillKey?: string,
): string {
  const t = S!.thresholds;
  const eff = efficiencyOf(a);
  const oc = colourClass(eff, t.effGreen, t.effAmber);
  const planPct = comparisonPct(a);
  const pc = planColourClass(planPct, t);
  // Empty cells render an em-dash instead of "0" / "0.0%" — a literal
  // zero in an Efficiency / output column reads as a real measurement (the
  // press ran but made nothing), where what we actually mean is "no
  // data for this slice". The dash makes that distinction visible.
  const h = (v: number): string => (v ? v.toFixed(1) : '—');
  return `
    ${outputCell(a)}
    ${rejectCell(a.reject, a.shifts, rejectDrillKey)}
    ${yieldCell(a)}
    <td class="num">${h(a.runHrs)}</td>
    ${downHrsCell(a.downHrs, downtimeDrillKey)}
    <td class="num">${h(a.startupHrs)}</td>
    ${setupCell(a.dieHrs, a.dieStdHrs, DIE_CHANGE_STD_HRS, 'Die change')}
    ${setupCell(a.colorHrs, a.colorStdHrs, COLOR_CHANGE_STD_HRS, 'Colour change')}
    ${setupCell(a.insertHrs, a.insertStdHrs, INSERT_CHANGE_STD_HRS, 'Insert change')}
    <td class="num ${colourOee ? oc : ''}" title="${escapeHtml(efficiencyTitle(a))}">${eff == null ? '—' : eff + '%'}</td>
    <td class="num ${pc}"${a.comparisonTotal ? ` title="${escapeHtml(comparisonTitle(a))}"` : a.standbyLines ? ` title="${escapeHtml(standbyLine(a).trim())}"` : ''}>${planPct == null ? '—' : planPct + '%'}</td>`;
}

/**
 * Supervisor-only editor for the green / amber colour thresholds. Hidden
 * for operators (read-only view); a signed-in supervisor can tune them
 * per plant and the values persist per-browser. Six number inputs:
 * green + amber for Efficiency, Yield and the active comparison metric.
 */
function buildThresholdEditor(): string {
  if (!isSupervisor()) return '';
  const t = S!.thresholds;
  const field = (key: keyof KpiThresholds, label: string): string =>
    `<label class="kpi-th-field">${escapeHtml(label)}
      <input type="number" min="0" max="100" step="1" data-th="${key}" value="${t[key]}">
    </label>`;
  return `<div class="kpi-thresholds">
    <span class="kpi-th-title">🎚 Colour thresholds</span>
    <div class="kpi-th-group"><b>Efficiency</b>${field('effGreen', '🟢 ≥')}${field('effAmber', '🟡 ≥')}</div>
    <div class="kpi-th-group"><b>Yield</b>${field('yieldGreen', '🟢 ≥')}${field('yieldAmber', '🟡 ≥')}</div>
    <div class="kpi-th-group"><b>Output / ${comparisonLabel()}</b>${field('planBlue', '🟢 ≥')}${field('planAmber', '🟡 ≥')}</div>
    <button type="button" class="kpi-th-reset" data-th-reset title="Restore default thresholds">Reset</button>
  </div>`;
}

// ---------------------------------------------------------------------------
// Mango IMPW — "ready to raise" actions
// ---------------------------------------------------------------------------

/**
 * Mango's Improvement Workflow form. Mango is the system of record for
 * improvement actions exactly as it is for maintenance work orders, so PMD
 * deep-links into it with the ticket already written rather than keeping a
 * second copy of the register. Overridable per tenant — set
 * VITE_MANGO_IMPW_URL if this site's IMPW form sits on another path.
 */
const MANGO_IMPW_URL =
  (import.meta.env as Record<string, string | undefined>).VITE_MANGO_IMPW_URL ||
  'https://my.mangolive.com/improvement-workflow';

/** Per-trigger glyph for the action card. */


/**
 * The text fields of POST /api/v4/improvement, in the order the dialog asks
 * for them. `site` marks the plant-wide answers — those are remembered
 * between tickets; the rest are drafted fresh from the finding.
 *
 * The two option fields (Type of Improvement, Coordinator) are not here:
 * they are picked from lists Mango issues, and are rendered separately.
 */
const IMPW_TEXT_FIELDS: Array<{
  field: 'description' | 'originatorName' | 'improvementDetails' | 'region' | 'branch' |
    'department' | 'other';
  label: string;
  required?: boolean;
  area?: boolean;
  site?: boolean;
  maxLength?: number;
  hint?: string;
}> = [
  {
    field: 'description',
    label: 'Brief Description',
    required: true,
    maxLength: IMPW_DESCRIPTION_MAX,
  },
  { field: 'originatorName', label: 'Name', required: true, hint: 'who raised it' },
  {
    field: 'improvementDetails',
    label: 'Details of Improvement and/or Proposed Action',
    required: true,
    area: true,
    maxLength: IMPW_DETAILS_MAX,
  },
  { field: 'region', label: 'Region', required: true },
  { field: 'branch', label: 'Branch', required: true },
  { field: 'department', label: 'Department', required: true },
  { field: 'other', label: 'Other', required: true },
];

/** "1600T · Night 26 Aug 2026" — the same date wording the Handover cell
 *  uses, so one page never dates the same shift two ways. */
function impwWhen(shiftId: string): string {
  const s = handoverStamp(shiftId);
  return s.shift ? `${s.shift} · ${s.date}` : s.date;
}

/** "just now" / "2 h ago" / "3 d ago" — how old a Mango answer is. A stage
 *  read last week is not today's stage, and the row has to say so. */
function impwSince(at: number): string {
  const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (!at) return 'at an unknown time';
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} d ago`;
}

/**
 * The Mango ticket this finding already has, or '' if it has none.
 *
 * Two sources, and the shift's own Handover is the one that counts: it is
 * written when Mango confirms a ticket and it lives in SharePoint, so every
 * device sees it. The local ledger is the second source, for the browser
 * that filed the ticket in the moment before the Handover write lands (and
 * for a site where the Handover column is not wired up yet).
 *
 * Non-empty means the improvement exists. Nothing may offer to raise it
 * again — that is how one bad shift ends up with two tickets and two people
 * investigating the same night.
 */
function impwTicketFor(f: ImpwFinding): string {
  return f.raisedTicket || S!.impwDecisions.get(f.key)?.ticket || '';
}

/**
 * Where the ticket got to, as of the last time anyone asked — stage and due
 * date on the row itself, the rest in the tooltip, because the row is one
 * dense line and the stage is the part a meeting scans for.
 *
 * Shown only once Mango HAS been asked: an empty chip would read as "nobody
 * has touched it", which is a claim PMD has no right to make.
 */
function impwProgressChip(d: ImpwDecision): string {
  const p = d.progress;
  if (!p) return '';
  const short = [
    p.stage,
    p.closed ? `closed ${impwMangoDate(p.closed)}` : p.dueDate ? `due ${impwMangoDate(p.dueDate)}` : '',
  ].filter(Boolean).join(' · ');
  const full = [
    p.stage ? `Current Stage: ${p.stage}` : '',
    p.investigator ? `Investigator: ${p.investigator}` : '',
    p.dueDate ? `To be completed by: ${impwMangoDate(p.dueDate)}` : '',
    p.closed ? `Closed: ${impwMangoDate(p.closed)}` : '',
  ].filter(Boolean).join(' · ');
  if (!short) {
    return `<span class="kpi-impw-progress is-blank" title="Read from Mango ${escapeHtml(
      impwSince(p.at),
    )}">no stage yet</span>`;
  }
  return `<span class="kpi-impw-progress" title="${escapeHtml(full)} — read from Mango ${escapeHtml(
    impwSince(p.at),
  )}">${escapeHtml(short)}</span>`;
}

/**
 * The actions block: every shift in the window that broke a KPI rule, worst
 * first, each with Yes / No. Decided ones drop out of the list (the meeting
 * has moved on) but stay reachable behind the toggle so a "No" can be
 * undone.
 */
function buildImpwPanel(): string {
  if (S!.loading) return '';
  const open = S!.impwFindings.filter((f) => !impwTicketFor(f) && !S!.impwDecisions.has(f.key));
  const shown = S!.impwShowDecided ? S!.impwFindings : S!.impwFindings.filter((f) => !S!.impwDecisions.has(f.key) || S!.impwDecisions.get(f.key)?.decision === 'yes');
  const rows = shown.map((f) => {
    const d = S!.impwDecisions.get(f.key);
    const ticket = impwTicketFor(f);
    // A confirmed ticket number is a button: pressing it asks Mango where
    // the ticket has got to, and the answer stays on the row afterwards.
    // The Handover already holds the ticket when that is where it came
    // from, so only a locally-filed one still offers to save it.
    const action = ticket
      ? `<button type="button" class="kpi-impw-ticket" data-impw-open="${escapeHtml(f.key)}" title="Ask Mango where ${escapeHtml(ticket)} has got to">${escapeHtml(ticket)}</button>${d ? impwProgressChip(d) : ''}${d?.ticket && !d.handoverSaved ? `<button type="button" data-impw-sync="${escapeHtml(f.key)}">Save to Handover</button>` : '<span>Saved</span>'}`
      : d?.decision === 'no' ? `<button type="button" data-impw-undo="${escapeHtml(f.key)}">Undo skip</button>`
      : `<button type="button" class="kpi-impw-yes" data-impw-yes="${escapeHtml(f.key)}">Raise IMPW</button><button type="button" class="kpi-impw-no" data-impw-no="${escapeHtml(f.key)}">Skip</button>`;
    return `<li class="kpi-impw-row"><b>${escapeHtml(f.machineCode)}</b><span>${escapeHtml(impwWhen(f.shiftId))}</span><span class="kpi-impw-summary" title="${escapeHtml(f.reasons.join('; '))}">${escapeHtml(f.reasons.join('; '))}</span><div class="kpi-impw-row-actions">${action}</div></li>`;
  }).join('');
  return `<section class="kpi-impw" aria-label="Mango improvement actions"><div class="kpi-impw-head"><h3>IMPW <span class="kpi-impw-count">${open.length}</span></h3>${isSupervisor() ? `<button type="button" class="kpi-impw-conn-btn" data-impw-conn>API access</button>` : ''}<button type="button" class="kpi-impw-toggle" data-impw-toggle>${S!.impwShowDecided ? 'Hide' : 'Show'} skipped</button></div><ul class="kpi-impw-list">${rows || '<li>No pending actions</li>'}</ul></section>`;
}
/**
 * The Mango sign-in, entered on the device rather than compiled in — the
 * account password is rotated, and a build-time secret would mean a rebuild
 * and redeploy every rotation.
 *
 * Held in this browser's localStorage. That is a real trade-off and the
 * dialog says so: it buys a sign-in the site can change on its own, at the
 * cost of a password sitting in browser storage on a shop-floor device. Use
 * an account scoped to raising improvement tickets, not a person's own
 * Mango login. The password is never shown back, never logged, and never
 * goes into the ticket text or the clipboard.
 */
function openMangoConnection(after?: () => void): void {
  if (!isSupervisor()) return;
  const c = S!.mango;
  const saved = isMangoConfigured(c);
  const mc = openModal(`<div class="bd-modal kpi-mango-modal">
    <h2 class="bd-title">Mango API access</h2>
    <p class="bd-sub">Set once on this device. With it, <b>Yes</b> files the ticket straight into
      Mango; without it, PMD copies the filled form and opens IMPW for you to paste.</p>
    <div class="kpi-mango-form">
      <label class="kpi-impw-field is-area"><span class="kpi-impw-label">API address</span>
        <input type="text" data-mango="baseUrl" value="${escapeHtml(c.baseUrl)}"></label>
      <label class="kpi-impw-field"><span class="kpi-impw-label">Username</span>
        <input type="text" data-mango="username" autocomplete="off" value="${escapeHtml(c.username)}"></label>
      <label class="kpi-impw-field"><span class="kpi-impw-label">Password${
        saved ? ' <em>saved — leave blank to keep</em>' : ''
      }</span>
        <input type="password" data-mango="password" autocomplete="new-password" value="" placeholder="${
          saved ? '••••••••' : ''
        }"></label>
    </div>
    <p class="kpi-mango-paths">Tickets are posted to <code>${escapeHtml(
      mangoCreateUrl(c),
    )}</code>. The account needs <b>API access</b> switched on inside Mango — an ordinary Mango
      login is not automatically an API login.</p>
    <p class="kpi-mango-warn">🔒 The sign-in is stored in this browser only — it is not shared with
      other devices and never leaves the page except to Mango. Use a Mango account created for
      raising improvement tickets, not a personal login. Each iPad or PC that files tickets needs
      this set once.</p>
    <div class="kpi-mango-test" data-mango-result></div>
    <div class="bd-actions kpi-mango-actions">
      ${
        saved
          ? '<button type="button" class="btn-ghost-big" data-mango-clear>Forget sign-in</button>'
          : ''
      }
      <button type="button" class="btn-ghost-big" data-mango-test>Test API access</button>
      <button type="button" class="btn-ghost-big" data-mango-cancel>Cancel</button>
      <button type="button" class="btn-primary-big" data-mango-save>Save</button>
    </div>
  </div>`);

  // What the boxes currently say, with a blank password meaning "keep the
  // one already stored" — so correcting the URL cannot silently wipe the
  // sign-in, and Test checks what Save would save.
  const readConn = (): MangoConnection => {
    const read = (k: string): string =>
      mc.querySelector<HTMLInputElement>(`[data-mango="${k}"]`)?.value.trim() ?? '';
    const password = mc.querySelector<HTMLInputElement>('[data-mango="password"]')?.value ?? '';
    return {
      baseUrl: read('baseUrl') || DEFAULT_MANGO_CONNECTION.baseUrl,
      username: read('username'),
      password: password || c.password,
    };
  };

  mc.querySelector('[data-mango-cancel]')?.addEventListener('click', closeModal);
  mc.querySelector('[data-mango-clear]')?.addEventListener('click', () => {
    clearMangoConnection();
    S!.mango = loadMangoConnection();
    S!.impwOptions = null;
    closeModal();
    toast('Mango sign-in forgotten — tickets copy to the clipboard', 'ok');
    render();
  });

  // Finding out the password is wrong here, at the settings screen, beats
  // finding out three fields into a ticket in front of the meeting.
  const result = mc.querySelector<HTMLElement>('[data-mango-result]');
  mc.querySelector('[data-mango-test]')?.addEventListener('click', () => {
    const next = readConn();
    if (!isMangoConfigured(next)) {
      if (result) {
        result.innerHTML = `<p class="kpi-impw-bad">Fill in the address, username and password first.</p>`;
      }
      return;
    }
    if (result) result.innerHTML = `<p class="kpi-impw-ok">Signing in to Mango…</p>`;
    void mangoSignIn(next).then(async (r) => {
      if (!result) return;
      const access = r.ok ? await fetchImpwOptions(next) : r;
      if (!access.ok) {
        result.innerHTML = `<p class="kpi-impw-bad" role="alert">${escapeHtml(access.message)}</p>`;
        return;
      }
      // A sign-in that works is kept at once: a Test that passed and was
      // never saved left the device filing by clipboard ("Copy & open Mango")
      // while the person believed the API was on.
      const kept = keepMangoConnection(next);
      result.innerHTML = kept
        ? '<p class="kpi-impw-ok">✓ Improvement API accessible — sign-in saved on this device. Ticket creation is confirmed only when Mango returns a number.</p>'
        : '<p class="kpi-impw-bad" role="alert">✓ Mango answered, but this browser refused to store the sign-in (private mode or storage blocked) — it works until the page is reloaded.</p>';
    });
  });

  mc.querySelector('[data-mango-save]')?.addEventListener('click', () => {
    const next = readConn();
    const kept = keepMangoConnection(next);
    closeModal();
    toast(
      !kept ? 'This browser did not store the sign-in — it works until the page is reloaded'
        : isMangoConfigured(next) ? 'Mango connection saved' : 'Saved — sign-in still incomplete',
      kept && isMangoConfigured(next) ? 'ok' : 'warn',
    );
    render();
    after?.();
  });
}

/** Store the sign-in and use it from now on; false when the browser would not keep it. */
function keepMangoConnection(next: MangoConnection): boolean {
  const kept = saveMangoConnection(next);
  S!.mango = next;
  // The option lists belong to whoever is signed in; a new sign-in must
  // re-ask rather than offer the last account's coordinators.
  S!.impwOptions = null;
  return kept;
}

function findingByKey(key: string): ImpwFinding | undefined {
  return S!.impwFindings.find((f) => f.key === key);
}

function recordImpwDecision(
  key: string,
  decision: 'yes' | 'no',
  ticket = '',
  ticketId = '',
): void {
  // The id is what reads the ticket back later; the number is what the floor
  // calls it. Both are kept — neither substitutes for the other.
  S!.impwDecisions.set(key, { decision, at: Date.now(), by: S!.who.name, ticket, ticketId });
  saveImpwDecisions(S!.impwDecisions);
}

/** Clipboard with a fallback: the async API needs a secure context and a
 *  live user gesture, and this app is also served from plain-HTTP intranet
 *  hosts. Returns false only when both paths fail, so the caller can show
 *  the text to copy by hand. */
async function copyImpwText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function readImpwForm(mc: HTMLElement, base: ImpwDraft): ImpwDraft {
  const out: ImpwDraft = { ...base };
  mc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-impw]').forEach((el) => {
    // Narrow to the text keys so the assignment stays typed — the two
    // option fields are objects and are read separately below.
    switch (el.dataset.impw) {
      case 'description':
      case 'originatorName':
      case 'improvementDetails':
      case 'region':
      case 'branch':
      case 'department':
      case 'other':
      case 'source':
      case 'type':
      case 'investigator':
        out[el.dataset.impw] = el.value;
        break;
      default:
        break;
    }
  });
  const when = mc.querySelector<HTMLInputElement>('[data-impw-date]');
  if (when) out.improvementDate = impwInputDateToIso(when.value) ?? '';
  // Signed in: the value is Mango's own id, and the name comes back from
  // the list it was issued in, so the pair can never be half-edited.
  mc.querySelectorAll<HTMLSelectElement>('[data-impw-opt]').forEach((sel) => {
    // A select still waiting on Mango holds nothing but the placeholder;
    // reading it would wipe the pick remembered from the last ticket
    // before the list that could re-select it has even arrived.
    if (sel.disabled) return;
    const key = sel.dataset.impwOpt === 'coordinator' ? 'coordinator' : 'typeOfImprovement';
    const list = S!.impwOptions?.[key] ?? [];
    out[key] = list.find((o) => o.id === sel.value) ?? { ...EMPTY_OPTION };
  });
  // Clipboard mode: no lists to pick from, so the name is typed and there
  // is no id — which is all the web form needs.
  mc.querySelectorAll<HTMLInputElement>('[data-impw-opt-name]').forEach((inp) => {
    const key = inp.dataset.impwOptName === 'coordinator' ? 'coordinator' : 'typeOfImprovement';
    out[key] = { id: '', name: inp.value.trim() };
  });
  return out;
}

function impwIssuesHtml(draft: ImpwDraft, target: ImpwTarget): string {
  const issues = impwDraftIssues(draft, target);
  if (!issues.length) {
    return target === 'api'
      ? `<p class="kpi-impw-ok">Ready to create in Mango.</p>`
      : `<p class="kpi-impw-ok">Ready to copy into Mango.</p>`;
  }
  return `<p class="kpi-impw-bad" role="alert">Complete the required fields. ${issues
    .map((i) => escapeHtml(i))
    .join(' · ')}</p>`;
}

/** The two fields Mango will only accept as one of its own {id, name}
 *  entries. Everything else on the create body is free text. */
const IMPW_OPTION_FIELDS: Array<{ field: 'typeOfImprovement' | 'coordinator'; label: string }> = [
  { field: 'typeOfImprovement', label: 'Type of Improvement' },
  { field: 'coordinator', label: 'Coordinator' },
];

/**
 * The ticket itself: PMD's draft of the improvement, every field editable
 * before it goes anywhere.
 *
 * Type of Improvement and Coordinator are the plant's own lists, and PMD
 * asks Mango for them rather than guessing — GET /api/v4/improvement/new
 * returns the exact {id, name} pairs the POST will accept, so a pick here
 * cannot be a value Mango has never heard of. Without a sign-in there is
 * nothing to ask, so they fall back to typed names for the paste-in path.
 * Region / Branch / Other are remembered after the first ticket.
 */
function openImpwTicket(finding: ImpwFinding): void {
  // Last line of defence against a duplicate. The panel already hides the
  // Raise button once a ticket exists, but a stale render, a second tab or a
  // colleague filing the same shift on another device can all put a click
  // here after the fact — and a second ticket for one shift is two people
  // investigating the same night.
  const already = impwTicketFor(finding);
  if (already) {
    toast(`${already} was already raised for this shift`, 'warn');
    render();
    return;
  }
  // The dialog does two genuinely different things depending on whether the
  // Mango sign-in is set, so it must not promise the same one in both.
  // Read again: a sign-in saved since this page loaded (another tab, the
  // connection dialog) counts at once.
  S!.mango = loadMangoConnection();
  const direct = isMangoConfigured(S!.mango);
  const target: ImpwTarget = direct ? 'api' : 'paste';
  let draft = buildImpwDraft(finding, S!.who, S!.impwSite);
  let submitting = false;

  const textRow = (spec: (typeof IMPW_TEXT_FIELDS)[number]): string => {
    const value = draft[spec.field];
    const cap = spec.maxLength ? ` maxlength="${spec.maxLength}"` : '';
    const control = spec.field === 'other'
      ? `<select data-impw="other">${IMPW_OTHERS.map((v) => `<option${v === value ? ' selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select>`
      : spec.area
      ? `<textarea data-impw="${spec.field}" rows="5"${cap}>${escapeHtml(value)}</textarea>`
      : `<input type="text" data-impw="${spec.field}" value="${escapeHtml(value)}"${cap}>`;
    return `<label class="kpi-impw-field${spec.area ? ' is-area' : ''}${
      spec.site ? ' is-site' : ''
    }">
      <span class="kpi-impw-label">${escapeHtml(spec.label)}${
        spec.required ? ' <b class="kpi-impw-req">*</b>' : ''
      }${spec.site ? ' <em>site</em>' : ''}${
        spec.hint ? ` <em>${escapeHtml(spec.hint)}</em>` : ''
      }</span>
      ${control}
    </label>`;
  };

  // Signed in: a <select> that starts empty and is filled once Mango
  // answers. Not signed in: a plain name, which is all the web form needs.
  const optionRow = (spec: (typeof IMPW_OPTION_FIELDS)[number]): string => {
    const current = draft[spec.field];
    const control = direct
      ? `<select data-impw-opt="${spec.field}" disabled>
           <option value="">Loading Mango's list…</option>
         </select>`
      : spec.field === 'typeOfImprovement'
        ? `<select data-impw-opt-name="${spec.field}">${IMPW_IMPROVEMENT_TYPES.map((v) => `<option${v === current.name ? ' selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select>`
        : `<input type="text" data-impw-opt-name="${spec.field}" value="${escapeHtml(current.name)}">`;
    return `<label class="kpi-impw-field">
      <span class="kpi-impw-label">${escapeHtml(spec.label)} <b class="kpi-impw-req">*</b>${
        direct ? ' <em>from Mango</em>' : ' <em>site</em>'
      }</span>
      ${control}
    </label>`;
  };

  const submitLabel = direct ? 'Create ticket' : 'Copy &amp; open Mango';
  const submitNote = direct
    ? 'The ticket number will be saved to this shift’s Handover.'
    : 'Copy the draft, then complete submission in Mango.';
  // Why the button copies instead of creating: the sign-in is kept per
  // browser, so a device it was never saved on files by clipboard.
  const noApi = direct
    ? ''
    : `<p class="kpi-impw-bad kpi-impw-noapi">No Mango API sign-in is saved on this device, so this ticket is copied for pasting into Mango instead of created.${
        isSupervisor()
          ? ' <button type="button" class="kpi-impw-linkbtn" data-impw-setup>Set up API access</button>'
          : ' A supervisor can set it up under IMPW → API access.'
      }</p>`;
  const mc = openModal(`<div class="bd-modal kpi-impw-modal" role="dialog" aria-modal="true" aria-labelledby="impw-dialog-title">
    <div class="kpi-impw-modal-head">
      <div>
        <h2 class="bd-title" id="impw-dialog-title">New improvement</h2>
        <p class="bd-sub">${escapeHtml(finding.machineCode)} · ${escapeHtml(impwWhen(finding.shiftId))} · ${escapeHtml(
          finding.reasons.join(' · '),
        )}</p>
      </div>
      <button type="button" class="kpi-impw-close" data-impw-cancel aria-label="Close dialog">&times;</button>
    </div>
    ${noApi}<div class="kpi-impw-issues">${impwIssuesHtml(draft, target)}</div>
    <div class="kpi-impw-form">
      <h3 class="kpi-impw-section">Improvement details</h3>${IMPW_TEXT_FIELDS.filter((f) => f.field === 'description').map(textRow).join('')}
      ${IMPW_OPTION_FIELDS.filter((f) => f.field === 'typeOfImprovement').map(optionRow).join('')}
      <label class="kpi-impw-field"><span class="kpi-impw-label">Source <b class="kpi-impw-req">*</b></span><select data-impw="source"><option>Employee</option></select></label>
      <label class="kpi-impw-field"><span class="kpi-impw-label">Type <b class="kpi-impw-req">*</b></span><select data-impw="type">${IMPW_TYPES.map((v) => `<option${v === draft.type ? ' selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select></label>
      <div class="kpi-impw-field kpi-impw-when-field">
        <span class="kpi-impw-label">Date of occurrence <b class="kpi-impw-req">*</b></span>
        <input type="date" data-impw-date value="${escapeHtml(impwIsoToInputDate(draft.improvementDate))}" title="The day it happened — follows the date in the Brief Description">
      </div>
      ${IMPW_TEXT_FIELDS.filter((f) => f.area).map(textRow).join('')}<h3 class="kpi-impw-section">Assignment</h3>${IMPW_TEXT_FIELDS.filter((f) => f.field === 'originatorName').map(textRow).join('')}${IMPW_OPTION_FIELDS.filter((f) => f.field === 'coordinator').map(optionRow).join('')}<label class="kpi-impw-field"><span class="kpi-impw-label">Investigator</span><input type="text" data-impw="investigator" title="Who the plant is asking to investigate. Mango's v4 API has no investigator field, so this is written into the details — Mango assigns the real one, and pressing the ticket number reads it back." value="${escapeHtml(draft.investigator ?? '')}"></label><h3 class="kpi-impw-section">Location &amp; department</h3>${IMPW_TEXT_FIELDS.filter((f) => ['region', 'branch', 'department', 'other'].includes(f.field)).map(textRow).join('')}
    </div>
    <p class="kpi-impw-note">${submitNote}</p>
    <div class="bd-actions kpi-impw-modal-actions">
      <button type="button" class="btn-ghost-big" data-impw-copy>Copy details</button><button type="button" class="btn-ghost-big" data-impw-cancel>Cancel</button>
      <button type="button" class="btn-primary-big" data-impw-submit>${submitLabel}</button>
    </div>
  </div>`);

  const issuesHost = mc.querySelector<HTMLElement>('.kpi-impw-issues');
  const submitBtn = mc.querySelector<HTMLButtonElement>('[data-impw-submit]');
  // Date of occurrence follows the date the Brief Description names, when an
  // edit to the description changes it; a date typed in the box stands until then.
  const descEl = mc.querySelector<HTMLTextAreaElement | HTMLInputElement>('[data-impw="description"]');
  const dateEl = mc.querySelector<HTMLInputElement>('[data-impw-date]');
  let descDate = impwDateFromDescription(descEl?.value ?? '');
  const revalidate = (): void => {
    const now = impwDateFromDescription(descEl?.value ?? '');
    if (now && now !== descDate && dateEl) dateEl.value = impwIsoToInputDate(now);
    descDate = now;
    draft = readImpwForm(mc, draft);
    if (issuesHost) issuesHost.innerHTML = impwIssuesHtml(draft, target);
    if (submitBtn) submitBtn.disabled = submitting || impwDraftIssues(draft, target).length > 0;
  };
  const wire = (): void => {
    mc.querySelectorAll('[data-impw], [data-impw-opt], [data-impw-opt-name], [data-impw-date]').forEach((el) => {
      el.addEventListener('change', revalidate);
    });
  };
  revalidate();
  wire();
  if (direct) {
    void fillImpwOptions(mc, () => draft, revalidate, () => {
      handOffImpwByClipboard(finding, readImpwForm(mc, draft));
    });
  }

  mc.querySelectorAll('[data-impw-cancel]').forEach((button) => button.addEventListener('click', closeModal));
  mc.querySelector('[data-impw-setup]')?.addEventListener('click', () =>
    openMangoConnection(() => {
      if (isMangoConfigured(S!.mango)) openImpwTicket(finding);
    }),
  );
  mc.querySelector('[data-impw-copy]')?.addEventListener('click', () => {
    draft = readImpwForm(mc, draft);
    void copyImpwText(impwPlainText(draft)).then((ok) =>
      toast(ok ? 'IMPW details copied' : 'Copy blocked — select the text manually', ok ? 'ok' : 'warn'),
    );
  });
  mc.querySelector('[data-impw-submit]')?.addEventListener('click', () => {
    if (submitting) return;
    draft = readImpwForm(mc, draft);
    const issues = impwDraftIssues(draft, target);
    if (issues.length) {
      if (issuesHost) issuesHost.innerHTML = impwIssuesHtml(draft, target);
      toast('Fill the required fields first', 'warn');
      return;
    }
    // Remember the plant's own answers for the next ticket. Department is
    // not among them — it follows the breakdown, not the site.
    S!.impwSite = {
      region: draft.region,
      branch: draft.branch,
      other: draft.other,
      typeOfImprovement: { ...draft.typeOfImprovement },
      coordinator: { ...draft.coordinator },
    };
    saveImpwSite(S!.impwSite);
    if (direct) {
      submitting = true;
      void fileImpwViaApi(finding, draft, mc).finally(() => { submitting = false; });
    }
    else handOffImpwByClipboard(finding, draft);
  });
}

/**
 * Fetch the tenant's Type of Improvement and Coordinator lists and put them
 * in the dialog's two selects, pre-selecting whatever was picked last time.
 *
 * A failure here is not fatal: the selects say so, and the paste-in path is
 * offered in their place — the same rule as everywhere else in this
 * feature, that Mango being unreachable must never stop a ticket being
 * written.
 */
async function fillImpwOptions(
  mc: HTMLElement,
  currentDraft: () => ImpwDraft,
  revalidate: () => void,
  onFallback: () => void,
): Promise<void> {
  let lists = S!.impwOptions;
  if (!lists) {
    const res = await fetchImpwOptions(S!.mango);
    if (!res.ok) {
      mc.querySelectorAll<HTMLSelectElement>('[data-impw-opt]').forEach((sel) => {
        sel.innerHTML = `<option value="">Mango's list unavailable</option>`;
      });
      const issuesHost = mc.querySelector<HTMLElement>('.kpi-impw-issues');
      if (issuesHost) {
        issuesHost.innerHTML = `<p class="kpi-impw-bad" role="alert">${escapeHtml(res.message)}</p>
          <p class="kpi-impw-fallback">Type of Improvement and Coordinator have to come from
            Mango, so this ticket cannot be filed directly right now — but you can still
            <button type="button" class="kpi-impw-linkbtn" data-impw-fallback>copy it and open IMPW</button>.</p>`;
        issuesHost.querySelector('[data-impw-fallback]')?.addEventListener('click', onFallback);
      }
      return;
    }
    lists = { typeOfImprovement: res.typeOfImprovement, coordinator: res.coordinator };
    S!.impwOptions = lists;
  }
  const draft = currentDraft();
  mc.querySelectorAll<HTMLSelectElement>('[data-impw-opt]').forEach((sel) => {
    const key = sel.dataset.impwOpt === 'coordinator' ? 'coordinator' : 'typeOfImprovement';
    let list = lists![key];
    if (key === 'typeOfImprovement') {
      // The plant files every KPI improvement under one Type of Improvement,
      // so offer only that — unless this tenant spells it differently, where
      // narrowing to nothing would leave the ticket unfileable. Mango's own
      // full list beats an empty select.
      const narrowed = list.filter((o) => IMPW_IMPROVEMENT_TYPES.some((name) => !!matchImpwOption([o], name)));
      if (narrowed.length) list = narrowed;
    } else {
      // Every PMD improvement goes to the one coordinator — the same rule.
      const narrowed = list.filter((o) => !!matchImpwOption([o], IMPW_COORDINATOR));
      if (narrowed.length) list = narrowed;
    }
    const chosen = (matchImpwOption(list, draft[key].name) ?? list.find((o) => o.id === draft[key].id))?.id;
    sel.innerHTML = [
      `<option value="">${list.length ? 'Choose…' : 'Mango returned no options'}</option>`,
      ...list.map(
        (o) =>
          `<option value="${escapeHtml(o.id)}"${o.id === chosen ? ' selected' : ''}>${escapeHtml(
            o.name,
          )}</option>`,
      ),
    ].join('');
    sel.disabled = false;
  });
  revalidate();
}

/**
 * File the ticket through Mango's API. The dialog stays open until Mango
 * answers, so a failure lands on the form the operator is still looking at
 * rather than behind a closed modal — and a failure is not a dead end: the
 * copy-and-paste path is still right there, and the same button offers it.
 */
async function fileImpwViaApi(
  finding: ImpwFinding,
  draft: ImpwDraft,
  mc: HTMLElement,
): Promise<void> {
  const btn = mc.querySelector<HTMLButtonElement>('[data-impw-submit]');
  const issuesHost = mc.querySelector<HTMLElement>('.kpi-impw-issues');
  const label = btn?.innerHTML ?? '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = 'Filing in Mango…';
  }
  const res = await submitImpwToMango(draft, S!.mango);
  if (res.ok) {
    recordImpwDecision(finding.key, 'yes', res.ticketRef, res.ticketId);
    await saveImpwHandover(finding);
    closeModal();
    toast(res.message, 'ok');
    render();
    return;
  }
  if (btn) {
    btn.disabled = !!res.uncertain;
    btn.innerHTML = label;
  }
  if (issuesHost) {
    issuesHost.innerHTML = `<p class="kpi-impw-bad" role="alert">${escapeHtml(res.message)}</p>
      <p class="kpi-impw-fallback">Creation was not confirmed. Check Mango before submitting again. You can
        <button type="button" class="kpi-impw-linkbtn" data-impw-fallback>copy the ticket and open IMPW</button>
        instead, and the shift stays on the list either way.</p>`;
    issuesHost.querySelector('[data-impw-fallback]')?.addEventListener('click', () => {
      handOffImpwByClipboard(finding, draft);
    });
  }
  toast('Mango did not accept it — see the message above', 'err');
}

async function saveImpwHandover(finding: ImpwFinding): Promise<void> {
  const decision = S!.impwDecisions.get(finding.key);
  if (!decision?.ticket || decision.handoverSaved) return;
  try {
    if (!dalRef.appendImpwHandover) throw new Error('Handover writeback is unavailable');
    await dalRef.appendImpwHandover(finding.machineCode, finding.shiftId, decision.ticket);
    decision.handoverSaved = true;
    saveImpwDecisions(S!.impwDecisions);
    await compute();
  } catch (error) {
    toast(`${decision.ticket} created; Handover not saved: ${(error as Error).message}. Use Save to Handover to retry.`, 'err');
  }
}

// ---------------------------------------------------------------------------
// Reading a raised ticket back
// ---------------------------------------------------------------------------

const IMPW_GROUP_TITLE: Record<ImpwRecordGroup, string> = {
  progress: 'Where it has got to',
  ticket: 'The ticket',
  outcome: 'What Mango holds',
};

/**
 * One group of read-back fields, laid out as the new-improvement dialog lays
 * out its own: the same section heading, the same labelled field, the same
 * two-column grid. One dialog writes the ticket and the other reads it back,
 * and they are the same ticket — a reader should not have to re-learn where
 * to look. The only difference is that nothing here is an input, because
 * nothing here is PMD's to change.
 *
 * Blank fields are dropped rather than shown as "—": a list of empty labels
 * buries the two lines that matter.
 */
function impwRecordGroupHtml(rec: ImpwRecord, group: ImpwRecordGroup): string {
  const rows = IMPW_RECORD_ROWS.filter((r) => r.group === group && rec[r.field]);
  if (!rows.length) return '';
  // The group rides on every element rather than being inferred from
  // position: a ticket Mango has not started yet has no progress fields at
  // all, and the next group must not inherit the green the stage earned.
  const fields = rows
    .map((r) => `<div class="kpi-impw-field is-${group}${r.block ? ' is-area' : ''}">
      <span class="kpi-impw-label">${escapeHtml(r.label)}</span>
      <output>${escapeHtml(r.date ? impwMangoDate(rec[r.field]) : rec[r.field])}</output>
    </div>`)
    .join('');
  return `<h3 class="kpi-impw-section is-${group}">${escapeHtml(IMPW_GROUP_TITLE[group])}</h3>${fields}`;
}

/**
 * What Mango holds for a ticket PMD raised.
 *
 * The three questions a review meeting actually asks — what stage is it at,
 * who has it, when is it due — lead the dialog, because they are the reason
 * anyone presses the ticket number. Everything else Mango returns follows.
 *
 * Nothing here is editable. PMD posts an improvement once and never again;
 * the API has no PUT for an improvement, and even if it did, Mango is the
 * register and a second place to edit a stage would be a second version of
 * the truth.
 */
function openImpwStatus(key: string): void {
  const finding = findingByKey(key);
  // A ticket read off the shift's Handover has no local decision behind it —
  // it was filed on another device — and must still be openable, or the
  // lookup would only work for whoever happened to press Yes.
  const ref = finding ? impwTicketFor(finding) : (S!.impwDecisions.get(key)?.ticket ?? '');
  if (!ref) return;
  const d = S!.impwDecisions.get(key);
  const where = finding
    ? `${finding.machineCode} · ${impwWhen(finding.shiftId)}`
    : 'Raised from the KPI review';

  // Deliberately carries kpi-impw-modal as well: every rule that shapes the
  // new-improvement dialog then shapes this one, so the pair cannot drift
  // apart the next time either is restyled.
  const mc = openModal(`<div class="bd-modal kpi-impw-modal kpi-impw-status-modal" role="dialog" aria-modal="true" aria-labelledby="impw-status-title">
    <div class="kpi-impw-modal-head">
      <div>
        <h2 class="bd-title" id="impw-status-title">${escapeHtml(ref)}</h2>
        <p class="bd-sub">${escapeHtml(where)}${
          d?.by ? ` · raised by ${escapeHtml(d.by)}` : ''
        }${d?.at ? ` ${escapeHtml(impwSince(d.at))}` : ''}</p>
      </div>
      <button type="button" class="kpi-impw-close" data-status-close aria-label="Close dialog">&times;</button>
    </div>
    <div class="kpi-impw-form kpi-impw-status-body" data-status-body></div>
    <p class="kpi-impw-note">Mango owns every value here — PMD reads it, and never writes it back.</p>
    <div class="bd-actions kpi-impw-modal-actions">
      <button type="button" class="btn-ghost-big" data-status-close>Close</button>
      <button type="button" class="btn-primary-big" data-status-refresh>⟳ Ask Mango</button>
    </div>
  </div>`);

  const body = mc.querySelector<HTMLElement>('[data-status-body]');
  const refresh = mc.querySelector<HTMLButtonElement>('[data-status-refresh]');
  mc.querySelectorAll('[data-status-close]').forEach((b) => b.addEventListener('click', closeModal));

  // No sign-in on this device: the number was recorded when the ticket was
  // filed, but reading it back is an API call and there is nothing to make
  // it with. Say which, rather than showing a failure that looks like Mango.
  if (!isMangoConfigured(S!.mango)) {
    if (body) {
      body.innerHTML = `<p class="kpi-impw-bad">PMD kept the ticket number, but looking it up needs
        the Mango sign-in on this device — set it under <b>⚙ Mango connection</b>, or open Mango and
        search for ${escapeHtml(ref)}.</p>`;
    }
    refresh?.remove();
    return;
  }

  const load = (): void => {
    if (body) body.innerHTML = `<p class="kpi-impw-ok">Asking Mango about ${escapeHtml(ref)}…</p>`;
    if (refresh) refresh.disabled = true;
    void fetchImpwRecord({ id: d?.ticketId, number: ref }, S!.mango).then((res) => {
      if (refresh) refresh.disabled = false;
      if (!body) return;
      if (!res.ok || !res.record) {
        body.innerHTML = `<p class="kpi-impw-bad" role="alert">${escapeHtml(res.message)}</p>
          <p class="kpi-impw-fallback">The ticket is still in Mango either way — this only failed to
            read it back.</p>`;
        return;
      }
      const rec = res.record;
      // Keep the three progress fields on the decision so the row can show
      // them after the dialog closes. Stored with the time read, never as a
      // fact about now.
      const dec = rememberImpwTicket(key, ref);
      dec.progress = {
        stage: rec.currentStage,
        investigator: rec.investigator,
        dueDate: rec.dueDate,
        closed: rec.dateClosed,
        at: Date.now(),
      };
      // Mango's id is worth keeping once seen: a ticket raised before PMD
      // stored ids can then be looked up directly instead of by number.
      if (!dec.ticketId && rec.id) dec.ticketId = rec.id;
      saveImpwDecisions(S!.impwDecisions);
      const groups = (['progress', 'ticket', 'outcome'] as ImpwRecordGroup[])
        .map((g) => impwRecordGroupHtml(rec, g))
        .join('');
      body.innerHTML =
        groups ||
        `<p class="kpi-impw-bad">Mango returned the ticket but every field was empty.</p>`;
      // The card behind the dialog now knows the stage too.
      render();
    });
  };
  refresh?.addEventListener('click', load);
  load();
}

/**
 * The local entry for a ticket, creating one when the ticket was read off the
 * shift's Handover instead of filed here. Such an entry is marked as already
 * saved to the Handover, because that is literally where it was read from —
 * offering to write it back would be an offer to duplicate a line.
 */
function rememberImpwTicket(key: string, ticket: string): ImpwDecision {
  const existing = S!.impwDecisions.get(key);
  if (existing) return existing;
  const fresh: ImpwDecision = {
    decision: 'yes',
    at: 0,
    by: '',
    ticket,
    handoverSaved: true,
  };
  S!.impwDecisions.set(key, fresh);
  return fresh;
}

/** The no-API path, and the fallback when the API refuses: copy the filled
 *  form and open IMPW for the person to paste into. */
function handOffImpwByClipboard(_finding: ImpwFinding, draft: ImpwDraft): void {
  // Open Mango synchronously — a pop-up opened after an awaited clipboard
  // write has lost the click gesture and gets blocked.
  window.open(MANGO_IMPW_URL, '_blank', 'noopener');
  // Copying creates no Mango record and must not mark this finding as raised.
  void copyImpwText(impwPlainText(draft)).then((ok) =>
    toast(
      ok ? 'IMPW copied — paste it into Mango' : 'Mango opened — copy the details manually',
      ok ? 'ok' : 'warn',
    ),
  );
  closeModal();
  render();
}

function setKpiHash(view: KpiPageView): void {
  const hash = view === 'metrics' ? '#/kpi' : `#/kpi/${view}`;
  window.history.replaceState(null, '', hash);
}

/** Wire the four same-level KPI buttons. Period tabs compute signed-off
 *  metrics; Live Status and Job Search mount their operational panels. */
function wireKpiNavigation(app: HTMLElement): void {
  app.querySelectorAll<HTMLButtonElement>('[data-period]').forEach((b) =>
    b.addEventListener('click', () => {
      computeVersion++; // cancel a previous range computation, if any
      unmountTracePanel();
      S!.view = 'metrics';
      S!.period = b.dataset.period as PeriodKey;
      S!.loading = true;
      setKpiHash('metrics');
      render();
      void compute();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-kpi-view]').forEach((b) =>
    b.addEventListener('click', () => {
      const view = b.dataset.kpiView as TracePanelView;
      if (S!.view === view) return;
      computeVersion++; // a slow KPI read must not remount over this panel
      unmountTracePanel();
      S!.view = view;
      setKpiHash(view);
      render();
    }),
  );
}

/**
 * The attributes that identify a control well enough to find it again.
 *
 * Every re-render throws the DOM away, so "the button that was pressed" has to
 * be named rather than held: these are the data attributes the KPI page's own
 * toggles carry, and each of them is unique on the page.
 */
const FOCUS_KEYS = [
  'data-toggle',
  'data-orders',
  'data-jobs',
  'data-toggle-all-shifts',
  'data-toggle-all-orders',
  'data-shift-filter',
  'data-collapse-month',
  'data-period',
  'data-kpi-view',
] as const;

interface ViewAnchor {
  /** Selector for the control that had focus, when it was one of ours. */
  focus: string | null;
  page: number;
  table: { top: number; left: number } | null;
}

/**
 * Where the reader is looking, so a re-render can put them back.
 *
 * The table lives in its own scroll box (`.kpi-table-wrap`, 70vh tall) and the
 * whole page scrolls behind it, and `app.innerHTML = …` resets both to zero
 * and drops focus on the floor. Pressing − on the ninth machine therefore
 * expanded that machine and threw the page back to the top, so the thing you
 * had just opened was off screen and you had to find it again — every time.
 *
 * Nothing here re-lays out the page: the row expands where it is, under the
 * pointer, because the two scrollers and the pressed button go back exactly
 * as they were.
 */
function anchorView(app: HTMLElement): ViewAnchor {
  const active = document.activeElement as HTMLElement | null;
  const wrap = app.querySelector<HTMLElement>('.kpi-table-wrap');
  return {
    focus: active && app.contains(active) ? focusSelector(active) : null,
    page: window.scrollY,
    table: wrap ? { top: wrap.scrollTop, left: wrap.scrollLeft } : null,
  };
}

function focusSelector(el: HTMLElement): string | null {
  for (const attr of FOCUS_KEYS) {
    const value = el.getAttribute(attr);
    if (value === null) continue;
    // A valueless attribute (`data-toggle-all-shifts`) identifies itself.
    return value === '' ? `[${attr}]` : `[${attr}="${value.replace(/["\\]/g, '\\$&')}"]`;
  }
  return null;
}

function restoreView(app: HTMLElement, anchor: ViewAnchor): void {
  const wrap = app.querySelector<HTMLElement>('.kpi-table-wrap');
  if (wrap && anchor.table) {
    wrap.scrollTop = anchor.table.top;
    wrap.scrollLeft = anchor.table.left;
  }
  if (anchor.page) window.scrollTo(0, anchor.page);
  // `preventScroll` is the point of this: focusing a control the browser
  // thinks is off screen would scroll the page to it and undo the two lines
  // above.
  if (anchor.focus) {
    app.querySelector<HTMLElement>(anchor.focus)?.focus({ preventScroll: true });
  }
}

function render(): void {
  if (!window.location.hash.startsWith('#/kpi') || window.location.hash.startsWith('#/kpi/assembly')) return;
  const app = document.getElementById('app')!;
  const anchor = anchorView(app);
  const dataErrors = [...S!.catalogErrors, ...S!.errors];
  const errorBanner = dataErrors.length
    ? `<div class="data-error-banner" role="alert"><b>⚠ Partial data only.</b> ${dataErrors
        .map((e) => escapeHtml(e))
        .join(' · ')}</div>`
    : '';
  // Department first: which half of the factory this is decides what every
  // control after it means.
  const tabs = departmentTabs('pmd') + PERIODS.map(
    (p) =>
      `<button class="shift-btn${S!.view === 'metrics' && p.key === S!.period ? ' a' : ''}" data-period="${p.key}">${escapeHtml(
        p.label,
      )}</button>`,
  ).join('') +
    `<button class="shift-btn${S!.view === 'live' ? ' a' : ''}" data-kpi-view="live">📡 Live Status</button>` +
    `<button class="shift-btn${S!.view === 'search' ? ' a' : ''}" data-kpi-view="search">🔍 Job Search</button>`;

  // Live and Search share the KPI toolbar but own their content/data.
  // They do not need the KPI period range, threshold editor or charts.
  if (S!.view !== 'metrics') {
    const panelView = S!.view;
    app.innerHTML = `<div class="kpi">
      <div class="kpi-head"><div class="shift-tabs">${tabs}</div></div>
      <div class="kpi-trace-host"></div>
    </div>`;
    wireKpiNavigation(app);
    const host = app.querySelector<HTMLElement>('.kpi-trace-host');
    if (host) void mountTracePanel(dalRef, host, panelView);
    // Only the pressed tab is put back, not the scroll: this is a different
    // panel, and it opens at its own top.
    if (anchor.focus) app.querySelector<HTMLElement>(anchor.focus)?.focus({ preventScroll: true });
    return;
  }
  // Global toggles live in the Machine column header — one click flips
  // every machine instead of N clicks per row.
  //  • "+" mirrors the per-row + / – (shift breakdown)
  //  • ">" mirrors the per-row › / ⌄ (per-order rollup)
  // Machines with no jobs in the selected period have no shift breakdown
  // and no order rollup, so they're excluded from the "any collapsed?"
  // tally and from the toggle-all targets below. Without this filter the
  // global "–" glyph stuck on "+" because the empty machines are never
  // tracked in S!.collapsed, and the "expand all" click tried to drill
  // into rows that have nothing to expand.
  const machinesWithData = S!.rows.filter((r) => r.byJobTotal.length > 0);
  const anyShiftsCollapsed = machinesWithData.some((r) => S!.collapsed.has(r.machineCode));
  const anyOrdersHidden = S!.ordersExpanded.size < machinesWithData.length;
  const allShiftsGlyph = anyShiftsCollapsed ? '+' : '–';
  const allOrdersGlyph = anyOrdersHidden ? '›' : '⌄';

  const tot = sumAggs(S!.rows.map((r) => r.total));
  const totPieces = tot.output + tot.reject;
  const totYield = totPieces > 0 ? yieldPctOf(tot.goodKg, tot.rejectKg).toFixed(1) : null;
  // The headline Efficiency — the same ingredients as the per-row figure and
  // the chart overlay, summed and divided once.
  const totOee = efficiencyOf(tot);
  // The table's own total: the tiles above always read the whole period
  // (`tot`); the table follows its shift filter.
  const only = S!.shiftFilter;
  const tableTot = only ? sumAggs(S!.rows.map((r) => r.byShift[only])) : tot;
  const tableOee = efficiencyOf(tableTot);
  const onShift = (x: { shiftId: string }): boolean => !only || parseShiftId(x.shiftId)?.code === only;

  let body: string;
  if (S!.loading) {
    body = `<tr><td colspan="15" class="muted">Loading…</td></tr>`;
  } else {
    body = S!.rows
      .map((r) => {
        // A press planned and never run has no orders made, but its shifts
        // still carry the plan it missed.
        // Under the shift filter the press row IS that shift: its figures,
        // its crew, its orders, its handovers.
        const rowAgg = only ? r.byShift[only] : r.total;
        const rowJobs = only ? r.jobsByShift[only] : r.byJobTotal;
        const hasData = rowJobs.length > 0 || rowAgg.comparisonTotal > 0;
        const isCollapsed = S!.collapsed.has(r.machineCode) || !hasData;
        const ordersOpen = S!.ordersExpanded.has(r.machineCode);
        // A machine with no jobs in the period has no shift breakdown
        // to show either (Day / Afternoon / Night would all be empty),
        // so suppress the + chevron entirely — same rule as the >-orders
        // toggle below. Operator gets a clean read-only row.
        const toggle = hasData
          ? `<button type="button" class="kpi-toggle" data-toggle="${escapeHtml(
              r.machineCode,
            )}" aria-label="${isCollapsed ? 'Show shift breakdown' : 'Hide shift breakdown'} for ${escapeHtml(r.machineCode)}" title="Toggle Day / Afternoon / Night breakdown">${
              isCollapsed ? '+' : '–'
            }</button>`
          : '';
        const ordersToggle = hasData
          ? `<button type="button" class="kpi-toggle kpi-orders-toggle" data-orders="${escapeHtml(
              r.machineCode,
            )}" aria-label="${ordersOpen ? 'Hide' : 'Show'} per-order rollup for ${escapeHtml(r.machineCode)}" title="Toggle per-Job# rollup ${only ? 'for the ' + only + ' shifts' : 'across all shifts'} in this period">${
              ordersOpen ? '⌄' : '›'
            }</button>`
          : '';
        const headRow = `<tr class="kpi-machine">
          <th>${toggle}${ordersToggle}<span class="kpi-mc-name">${escapeHtml(r.machineCode)}</span>${unsignedTag(rowAgg, unsignedOn(r.unsigned, only))}</th>
          ${operatorCell(only ? r.operatorsByShift[only] : r.operators)}
          ${colorCell()}
          ${
            // The Reject / Down drill-downs break the whole period down, so
            // they are offered only where the number is the whole period's.
            only ? aggCells(rowAgg) : aggCells(rowAgg, null, true, r.machineCode, r.machineCode)
          }
          ${formatHandoverCell(r.machineCode, r.handovers.filter(onShift))}
        </tr>`;
        const orderRows = ordersOpen
          ? rowJobs
              .map((j) => {
                const fullDesc = `${j.jobNumber}${
                  j.partDescShort ? ' — ' + j.partDescShort : ''
                } (${only ? only + ' total' : 'period total'}) · ${finishedLabel(j.lastRunAt)}`;
                return `<tr class="kpi-job kpi-order-total">
                  ${jobNameTh(j.jobNumber, j.partDescShort, fullDesc)}
                  ${operatorCell(j.operators)}${colorCell(j.color)}
                  ${aggCells(j.agg, null, false)}
                  ${emptyHandoverCell()}
                </tr>`;
              })
              .join('')
          : '';
        if (isCollapsed) return headRow + orderRows;
        const shiftRows = (only ? [only] : SHIFT_ORDER).map((code) => {
          const a = r.byShift[code];
          const jobs = r.jobsByShift[code];
          const expandKey = `${r.machineCode}|${code}`;
          const jobsOpen = S!.jobsExpanded.has(expandKey);
          // ▸ when collapsed, ▾ when open. Hide the chevron entirely if the
          // shift has no per-job split (no records logged), to avoid an
          // un-actionable click target.
          const chev = jobs.length
            ? `<button type="button" class="kpi-job-toggle" data-jobs="${escapeHtml(expandKey)}" aria-label="${
                jobsOpen ? 'Hide' : 'Show'
              } jobs for ${escapeHtml(code)}">${jobsOpen ? '▾' : '▸'}</button>`
            : '<span class="kpi-job-toggle ph"></span>';
          const shiftRow = `<tr class="kpi-shift">
            <th class="kpi-shift-name">${chev}${escapeHtml(code)}${unsignedTag(a, unsignedOn(r.unsigned, code))}</th>
            ${operatorCell(r.operatorsByShift[code])}
            ${colorCell()}
            ${aggCells(a, null, false)}
            ${emptyHandoverCell()}
          </tr>`;
          if (!jobsOpen) return shiftRow;
          const jobRows = jobs
            .map((j) => {
              const fullDesc = `${j.jobNumber}${
                j.partDescShort ? ' — ' + j.partDescShort : ''
              } · ${finishedLabel(j.lastRunAt)}`;
              return `<tr class="kpi-job">
                ${jobNameTh(j.jobNumber, j.partDescShort, fullDesc)}
                ${operatorCell(j.operators)}${colorCell(j.color)}
                ${aggCells(j.agg, null, false)}
                ${emptyHandoverCell()}
              </tr>`;
            })
            .join('');
          return shiftRow + jobRows;
        }).join('');
        return headRow + orderRows + shiftRows;
      })
      .join('');
    // Category subtotals close the body, directly above the sticky
    // grand-TOTAL footer. One row per PMD_ProductDieColor.Category that
    // saw production this period; "Other" collects uncategorised parts.
    body += (only ? S!.catTotalsByShift[only] : S!.catTotals)
      .map(
        (c, i) => `<tr class="kpi-cat-total${i === 0 ? ' kpi-cat-first' : ''}">
          <th>${escapeHtml(c.category)}</th>
          ${operatorCell()}
          ${colorCell()}
          ${aggCells(c.agg, null, false)}
          ${emptyHandoverCell()}
        </tr>`,
      )
      .join('');
    // Each shift across every press, between the categories and the TOTAL
    // they add up to. Schedule Adherence is the same Σ standard hours
    // earned ÷ Σ planned as every other row.
    // Under the shift filter the TOTAL below is that one shift already.
    body += (only ? [] : SHIFT_ORDER)
      .map((code, i) => {
        const sum = sumAggs(S!.rows.map((r) => r.byShift[code]));
        const agg: ShiftAgg = { ...sum, yieldPct: yieldPctOf(sum.goodKg, sum.rejectKg) };
        return `<tr class="kpi-cat-total kpi-shift-total${i === 0 ? ' kpi-cat-first' : ''}">
          <th>${code}</th>
          ${crewCell(S!.staffByShift[code])}
          ${colorCell()}
          ${aggCells(agg)}
          ${emptyHandoverCell()}
        </tr>`;
      })
      .join('');
  }

  // Charts: one bucket per date with shift segments. Output (stacked by
  // shift) + Reject line; Run/Down/Setup (stacked) + OEE line. Each chart
  // sums every machine in the period — total floor view.
  //
  // Over a range that crosses a month boundary the days are rolled up to
  // months (see core/chartrollup.ts) — 90 daily bars in a card this wide
  // is a smear, not a trend — leaving the newest month on daily bars and
  // letting any earlier month be opened to its days by clicking it.
  // Under the chart filter (presses / dies picked over the Output chart) the
  // days are summed from the per-order cells instead; every day stays on the
  // axis, so a filtered chart lines up with the unfiltered one.
  const chartDays = chartBucketsInView();
  const rolled = spansMonths(chartDays);
  const displayBuckets: DisplayBucket[] = rolled
    ? rollUpByMonth(chartDays, S!.expandedMonths)
    : chartDays.map((b) => ({ ...b, month: monthOf(b.key), isMonth: false, days: 1 }));
  const multiYear = new Set(chartDays.map((b) => b.key.slice(0, 4))).size > 1;
  // Only bars that actually toggle something are clickable: a month bar
  // opens, a day of an OPENED month closes it again. Days of the newest
  // month have nothing to toggle and stay inert rather than offering a
  // click that would do nothing.
  const chartMeta = displayBuckets.map((b) => {
    if (b.isMonth) {
      return {
        clickKey: b.month,
        title: `${monthLabel(b.month, multiYear)} — ${b.days} day${
          b.days === 1 ? '' : 's'
        } summed. Click to open the daily bars.`,
      };
    }
    if (S!.expandedMonths.has(b.month)) {
      return {
        clickKey: b.month,
        title: `${b.key} · part of ${monthLabel(
          b.month,
          multiYear,
        )}, opened. Click to roll the month back up.`,
      };
    }
    return { clickKey: undefined, title: undefined };
  });
  const outChartData = displayBuckets.map((b, i) => ({
    ...chartMeta[i],
    label: b.label,
    day: b.byShift.Day.good,
    afternoon: b.byShift.Afternoon.good,
    night: b.byShift.Night.good,
    reject: b.byShift.Day.reject + b.byShift.Afternoon.reject + b.byShift.Night.reject,
  }));
  const hoursChartData = displayBuckets.map((b, i) => {
    const run = b.byShift.Day.runHrs + b.byShift.Afternoon.runHrs + b.byShift.Night.runHrs;
    const down = b.byShift.Day.downHrs + b.byShift.Afternoon.downHrs + b.byShift.Night.downHrs;
    const setup = b.byShift.Day.setupHrs + b.byShift.Afternoon.setupHrs + b.byShift.Night.setupHrs;
    // Ratio of the sums on a month bar too, so a month with one busy week
    // and three quiet ones reads as the month it was.
    const efficiency = efficiencyOf({
      unratedRunHrs: b.byShift.Day.unratedRunHrs + b.byShift.Afternoon.unratedRunHrs + b.byShift.Night.unratedRunHrs,
      stdHours: b.byShift.Day.stdHours + b.byShift.Afternoon.stdHours + b.byShift.Night.stdHours,
      runHrs: run,
      ratedJobs:
        b.byShift.Day.ratedJobs + b.byShift.Afternoon.ratedJobs + b.byShift.Night.ratedJobs,
    });
    return { ...chartMeta[i], label: b.label, run, down, setup, oee: efficiency };
  });
  // Reject Pareto counts + shift/status splits come from PMD_Rejects; its
  // legend resolves RejectCode through PMD_RejectCategories and displays
  // RejectCategory separately as MachineStatus context. Downtime Pareto
  // comes from PMD_BreakDownlog (BDCode bars + cause legend). Either chart
  // independently hides when its source list returns nothing.
  // Stack the floor Reject Pareto by shift when PMD_Rejects carried the
  // Shift split (SharePoint backend); fall back to the single-colour bar
  // when no slice has a byShift breakdown (memory DAL / older data).
  // Under the chart filter both Paretos are built here from their entries;
  // otherwise they are the server's floor totals, as before.
  const filter = chartFilter();
  const narrowed = chartFilterOn(filter);
  // Built from the entries whenever they were read — filtered or not — so
  // each code's bar can be split by the die its rejects came off.
  const rejectFromEntries = S!.rejectEvents != null;
  const rejectNarrowed = narrowed && rejectFromEntries;
  const downtimeNarrowed = narrowed && S!.downtimeEvents != null;
  const rejectSlices = rejectFromEntries
    ? applyRejectDescriptions(rejectParetoOf(S!.rejectEvents!, filter, S!.dieByJob, (c) => c), S!.rejectDescByCode)
    : S!.rejectPareto.floor;
  const downtimeSlices = downtimeNarrowed
    ? downtimeParetoOf(S!.downtimeEvents!, filter, S!.dieByJob, (c) => bdLabelFor(c) || c)
    : S!.downtimePareto.floor;
  const notNarrowed = (narrowedHere: boolean): string =>
    narrowed && !narrowedHere ? ' <span class="kpi-h4-note">· whole floor (its entries could not be read)</span>' : '';
  const rejectByDie = rejectSlices.some((s) => s.byDie);
  const rejectHasShiftSplit = !rejectByDie && rejectSlices.some((s) => s.byShift);
  const rejectBody = rejectSlices.length
    ? `${
        rejectByDie
          ? renderRejectByDie(rejectSlices)
          : rejectHasShiftSplit
            ? renderParetoByShiftChart(toParetoShiftBuckets(rejectSlices))
            : renderParetoChart(toParetoBuckets(rejectSlices))
      }
          ${rejectByDie ? '' : renderParetoLegend(rejectSlices)}`
    : `<div class="empty">No rejects on the picked machines / dies.</div>`;
  const rejectChart = rejectNarrowed || rejectSlices.length || S!.rejectPareto.floor.length
    ? `<div class="kpi-chart">
          <h4>Reject Pareto — ${
            rejectByDie ? 'Die#, split by defect (RejectCode)' : `RejectCode${rejectHasShiftSplit ? ' by shift' : ''}`
          } · ${
            rejectByDie
              ? 'click a bar for its defects by MachineStatus'
              : 'MachineStatus context below (click a Reject number to drill)'
          }${notNarrowed(rejectNarrowed)}</h4>
          ${rejectBody}
        </div>`
    : '';
  const downtimeChart = downtimeNarrowed || S!.downtimePareto.floor.length
    ? `<div class="kpi-chart">
          <h4>Downtime Pareto — BDCode (click a Down h number in the table to drill)${notNarrowed(downtimeNarrowed)}</h4>
          ${
            downtimeSlices.length
              ? `${renderParetoChart(toParetoBuckets(downtimeSlices, 'h'), 'Down hours')}
          ${reliabilityLine()}
          ${renderParetoLegend(downtimeSlices, 'h')}`
              : '<div class="empty">No breakdowns on the picked machines / dies.</div>'
          }
        </div>`
    : '';
  // Distribution of how long each kind of stoppage actually takes.
  // Supervisor-only: it is a "why are we slow" chart, and it names the
  // press and order behind every outlier — the conversation an operator
  // should be having with their supervisor, not reading off a board.
  // The hot-stamping press draws on its own chart below, so its events
  // come out of the floor-wide one: a hot-stamp tool change is not a die
  // change and was widening those boxes with work of a different kind.
  const floorEvents = S!.changeoverEvents.filter((e) => !S!.hstampCodes.has(e.machineCode));
  const stoppageChart = isSupervisor() && floorEvents.length
    ? `<div class="kpi-chart kpi-chart-box">
          <h4>Changeover &amp; breakdown duration spread 🔒 — box = middle half, line = median, dots = outliers (hover names the press and order)</h4>
          ${renderBoxPlotChart(changeoverBoxSeries(floorEvents))}
          ${foldNote('pmd.changeoverSpread', 'How changeovers are counted', `
            One D / C / I per order counts as a single changeover however
            many pieces the sheet recorded it in; each unbroken run of B is
            one breakdown. Dashed “std” = the floor allowance (die 4 h ·
            colour 0.5 h · insert 0.5 h); breakdowns have none.
            ${
              S!.hstampCodes.size
                ? 'Hot-stamp stoppages are excluded — they have their own chart.'
                : ''
            }
          `, 'kpi-chart-note')}
          ${
            dalRef.updateDieMaster
              ? `<button type="button" class="btn kpi-median-import" data-import-die-medians
                   title="Write each die's median CHANGEOVER hours to PMD_DieMaster.ChangeOverMedian — preview first">
                   ⤓ Import die medians → PMD_DieMaster
                 </button>`
              : ''
          }
        </div>`
    : '';
  // Hot stamp on its own, split by shift. Two crews run this press and
  // the question is whether one of them takes longer to set up than the
  // other — which the floor-wide chart could never show, because there
  // the press's setups were scattered across three boxes by the code the
  // operator happened to key.
  const hstampBreakdowns = S!.changeoverEvents.filter(
    (e) => S!.hstampCodes.has(e.machineCode) && e.kind === 'down',
  );
  const hstampChart =
    isSupervisor() && (S!.hstampSetupEvents.length || hstampBreakdowns.length)
      ? `<div class="kpi-chart kpi-chart-box">
          <h4>Hstamp setup duration by shift 🔒 — box = middle half, line = median, dots = outliers (hover names the order and codes)</h4>
          ${renderBoxPlotChart(hstampSetupBoxSeries(S!.hstampSetupEvents, hstampBreakdowns))}
          ${foldNote('pmd.hstampSpread', 'How setups are counted', `
            Every setup code counts as one setup here — D, I, S, C and P
            all mean the same job of work on this press, so a setup keyed
            partly as D and partly as S is one setup, not two. One setup
            per order per shift: pieces split by Break/Relief fold back together,
            but each shift's own setup time stays its own. Hot stamp
            normally runs Day and Afternoon only; a Night box appears only
            if something was logged.
          `, 'kpi-chart-note')}
        </div>`
      : '';
  // One line above both trend charts explaining the rollup, plus a chip
  // per opened month so a month can be closed from the text as well as
  // from its bars — after opening two or three, the bars alone stop being
  // an obvious way back. It spans the grid rather than sitting in each
  // card: the two charts share one setting, and printing the same
  // paragraph twice side by side reads as a mistake.
  const openChips = [...S!.expandedMonths]
    .sort()
    .map(
      (m) =>
        `<button type="button" class="kpi-month-chip" data-collapse-month="${escapeHtml(
          m,
        )}" title="Roll ${monthLabel(m, multiYear)} back up to one bar">${escapeHtml(
          monthLabel(m, multiYear),
        )} ✕</button>`,
    )
    .join('');
  const rollupNote = rolled
    ? `<div class="kpi-chart-note kpi-rollup-note">
         📅 Range crosses a month, so earlier months are summed into one bar
         each and <b>${escapeHtml(
           monthLabel(monthOf(chartDays[chartDays.length - 1].key), multiYear),
         )}</b> is shown by day. <b>Click a month</b> to open its days, click
         them again to close — both charts below follow the same setting.
         ${openChips ? `<span class="kpi-month-chips">Open: ${openChips}</span>` : ''}
       </div>`
    : '';
  const charts = S!.loading || S!.chartBuckets.length === 0
    ? ''
    : `<div class="kpi-charts">
        ${renderChartFilter()}
        ${rollupNote}
        <div class="kpi-chart">
          <h4>Output by shift (stacked) vs Reject${rolled ? ' — by month' : ''}${
            axisBreak(outChartData.map((d) => d.day + d.afternoon + d.night), OUTPUT_AXIS_BREAK) != null
              ? ` <span class="kpi-h4-note" title="The left axis is cut so the other bars stay readable: a bar over ${OUTPUT_AXIS_BREAK.toLocaleString('en-AU')} runs to the top with two slashes, its real total printed above it.">· bars over ${OUTPUT_AXIS_BREAK.toLocaleString('en-AU')} cut ⫽</span>`
              : ''
          }</h4>
          ${renderOutputByShiftChart(outChartData)}
        </div>
        <div class="kpi-chart">
          <h4>Run / Down / Setup hours (stacked) vs Efficiency${rolled ? ' — by month' : ''}</h4>
          ${renderHoursOeeChart(hoursChartData)}
        </div>
        ${rejectChart}
        ${downtimeChart}
        ${stoppageChart}
        ${hstampChart}
      </div>`;

  // Headline stat tiles — the numbers a daily production meeting opens
  // with, readable from the back of the room before anyone drills into
  // the per-machine table.
  const asAt = new Date().toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' });
  const stat = (label: string, value: string, cls = '', title = ''): string =>
    `<div class="kpi-stat${cls ? ' ' + cls : ''}"${title ? ` title="${escapeHtml(title)}"` : ''}><span class="kpi-stat-label">${escapeHtml(
      label,
    )}</span><b class="kpi-stat-value">${value}</b></div>`;
  const totPlanPct = comparisonPct(tot);
  const stats = S!.loading
    ? ''
    : `<div class="kpi-stats">
        ${safetyTile()}
        ${stat(
          'Output',
          tot.output ? String(tot.output) : '—',
          tot.output && totPlanPct != null ? 'is-' + planColourClass(totPlanPct, S!.thresholds) : '',
          'Total Good. Coloured like ' + comparisonLabel() + ' beside it.',
        )}
        ${stat(
          comparisonLabel(),
          totPlanPct != null ? totPlanPct + '%' : '—',
          totPlanPct != null ? 'is-' + planColourClass(totPlanPct, S!.thresholds) : '',
          floorAdherenceTitle(tot),
        )}
        ${(() => {
          // Judged like the table's Reject cells: against the per-shift
          // allowance, scaled by the shifts the floor ran.
          if (!tot.reject) return stat('Reject', '—');
          const { cls, verdict } = rejectJudgement(tot.reject, tot.shifts);
          return stat('Reject', String(tot.reject), 'is-' + cls, verdict);
        })()}
        ${stat('Yield', totYield != null ? totYield + '%' : '—', totYield != null ? 'is-' + colourClass(+totYield, S!.thresholds.yieldGreen, S!.thresholds.yieldAmber) : '')}
        ${stat('Run hours', tot.runHrs ? tot.runHrs.toFixed(1) : '—', '', 'No standard to judge against — not coloured.')}
        ${stat('Down hours', tot.downHrs ? tot.downHrs.toFixed(1) : '—', '', 'No standard to judge against — not coloured.')}
        ${(() => {
          // C/O tile judged like the table cells: within the combined
          // die+colour+insert standard is green, a little over amber, worse
          // red (setupJudgement's 'blue' remapped to green — no plan-blue
          // on changeover).
          const coStd = (tot.dieStdHrs ?? 0) + (tot.colorStdHrs ?? 0) + (tot.insertStdHrs ?? 0);
          const coCls = tot.setupHrs ? setupJudgement(tot.setupHrs, coStd).replace('blue', 'green') : '';
          return stat('C/O hours', tot.setupHrs ? tot.setupHrs.toFixed(1) : '—', coCls ? 'is-' + coCls : '');
        })()}
        ${stat('Efficiency*', totOee != null ? totOee + '%' : '—', totOee != null ? 'is-' + colourClass(totOee, S!.thresholds.effGreen, S!.thresholds.effAmber) : '')}
        ${factoryTile(tot, totOee, stat)}
      </div>${unratedNote(totOee)}`;

  // From/To always reflect the active window: for a preset tab they mirror
  // the computed range (read-only intent, but still editable — editing
  // drops to a custom range); under a custom range they show the picked
  // bounds. periodRange returns Date objects, so key them to YYYY-MM-DD.
  const activeRange = periodRange(S!.period, new Date());
  const fromVal = S!.period === 'custom' ? S!.customFrom : dateKey(activeRange.from);
  const toVal = S!.period === 'custom' ? S!.customTo : dateKey(activeRange.to);
  const comparisonHelp = '<div><b>Schedule Adherence</b> = standard hours earned ÷ standard hours planned, for every press in every finished shift.'
    + ' <b>Planned</b>: the pieces the press’s plan of record asked of each order in the shift × the part’s standard hours per piece (JobOper_ProdStandard).'
    + ' <b>Earned</b>: min(signed Good, planned pieces) per order × the same standard — over-producing one order never makes up for another, and output on an order that was not in the shift’s plan earns nothing.'
    + ' Pieces of different parts cannot be added; their standard hours can, so a <b>press-shift</b>, a <b>press</b>, a <b>shift across the floor</b>, a category and the <b>period</b> (TOTAL and the tile above) are all the same sum: Σ earned ÷ Σ planned. A press planned for eight hours weighs four times one planned for two.'
    + ' The Day / Afternoon / Night rows above TOTAL are each shift across every press. A production day is 07:00 to 07:00: Day 07:00–15:00, Afternoon 15:00–23:00, Night 23:00–07:00, dated by the day it starts.</div>'
    + '<div><b>The plan of record</b> is written to PMD_ShiftPlan an hour before the shift starts. While the shift runs, an export of Planning.csv that asks for something else in what is left of it — an order added, taken off or resized — rewrites the plan from that moment on; what the shift was asked for before then is never rewritten, because every export moves the order under way to start at the export and would wipe out the time the shift has lost. It asks each order for its planned run hours in the shift ÷ standard hours per piece, up to the order quantity, only in the shifts its “no of shift” is crewed for. A 4-hour die change in front of an order on a different die is not asked for pieces. The plan starts from where the press stands when the shift begins: the order it was last running runs on for as long as what is left of it takes (order quantity less the good of the shifts before), and the orders behind it wait — a shift is not charged for the time the shift before it lost.'
    + ' The plan is reduced only when the shift booked more standard changeover time (die 4 h, colour or insert 30 min — the standard, not the time taken) and Break/Relief than the plan left room for.</div>'
    + '<div><b>The standby press.</b> Planning loads one press more than a shift has people for, so a crew whose press or material fails has somewhere to go. Where a shift had more presses planned than people to run them, <b>one</b> press — the one that earned least, normally the one never started — is taken as the standby (“standby”): its plan is not counted. What it made still counts, up to what the shift’s other presses fell short by, so a crew that moved over keeps its output and the shift can reach 100% and not pass it. One press a shift at most: a shift two people short is short. The people are the operators named on the shift’s sheets; a supervisor is one of them only when a sheet in their name has run time on it — a die change on the standby is not a press being run — and somebody running a press that had no plan is not free for one that had. A press that runs unattended is outside all of this — it needs nobody, gives nobody a press to their name and is never the standby, so its plan always counts: 125T and 150T always, 320T and 550T on a shift where what they ran carries only a supervisor’s name (as Operator, or on every operator Quality Check).</div>'
    + '<div><b>Always counted:</b> a planned press that did not run scores 0 against its plan (“not run”), unless it is the shift’s standby; a shift not signed off counts its plan and earns nothing until it is signed (“unsigned”). <b>Not judged:</b> a press-shift with nothing planned. “—” means a planned quantity or a rate is not known; hover for the detail.'
    + ' Shifts from before PMD_ShiftPlan held every press, and shifts before the 1st of last month (their rows are deleted), use what Planning.csv still holds (Last 24h) or what their sign-off saved (wider periods). Order rows of a wider period show output only.</div>';
  app.innerHTML = `
    <div class="kpi">
      <div class="kpi-head">
        <div class="shift-tabs">${tabs}</div>
        <div class="kpi-range" title="Signed-off shifts only · as at ${escapeHtml(asAt)}">
          <label>From <input type="date" data-range="from" value="${escapeHtml(fromVal)}"></label>
          <label>To <input type="date" data-range="to" value="${escapeHtml(toVal)}"></label>
        </div>
      </div>
      ${errorBanner}
      ${buildThresholdEditor()}
      ${stats}

      <div class="kpi-table-wrap">
        <table class="summary-table kpi-table kpi-pmd">
          <colgroup>
            <col class="kpi-col-machine">
            <col class="kpi-col-operator">
            <col class="kpi-col-color">
            <col class="kpi-col-output">
            <col span="8" class="kpi-col-metric">
            <col class="kpi-col-pct">
            <col class="kpi-col-adherence">
            <col class="kpi-col-handover">
          </colgroup>
          <thead><tr>
            <th class="kpi-machine-head">Machine
              <button type="button" class="kpi-toggle kpi-toggle-all" data-toggle-all-shifts title="Toggle shift breakdown on every machine">${allShiftsGlyph}</button>
              <button type="button" class="kpi-toggle kpi-toggle-all kpi-orders-toggle" data-toggle-all-orders title="Toggle per-order rollup on every machine">${allOrdersGlyph}</button>
              <select class="kpi-shift-filter${only ? ' is-on' : ''}" data-shift-filter aria-label="Show one shift only" title="Show one shift only: every row of the table — presses, orders, categories, TOTAL — then carries that shift's figures. The tiles above and the charts below stay on the whole period.">
                <option value=""${only ? '' : ' selected'}>All shifts</option>
                ${SHIFT_ORDER.map((code) => `<option value="${code}"${only === code ? ' selected' : ''}>${code}</option>`).join('')}
              </select>
            </th><th class="kpi-op-head" title="Who ran the press (first names — hover for full names): the operator named on the signed sheet, then anybody else who signed one of its operator Quality Checks, e.g. covering a break. Where the named operator signed none of them and somebody else did, only the people who signed are shown. Day / Afternoon / Night count everybody on shift, each person once, the supervisors included: whoever signed the shift's supervisor Quality Checks (the second in charge, when the supervisor is away), and the Supervisor a sheet names if they signed a Quality Check of the shift themselves — a name carried over from another shift, with no signature, is not counted. Nobody is counted as a supervisor without a Quality Check signed in their name that shift; only where a shift has no Quality Check signed at all do the names on its sheets stand. Somebody on overtime — on a shift the People list does not roster them on — counts as half a person there (4 of the shift's 8 hours). Over several days the figure is the average per shift. TOTAL adds the three shifts up.">Operator</th><th class="kpi-color-head">Color</th>
            <th>Output</th><th>Reject</th><th>Yield%</th>
            <th>Run h</th><th>Down h</th>
            <th title="S — Startup / warm-up">Startup h</th>
            <th title="D — Die change">Die h</th>
            <th title="C — Colour change">Colour h</th>
            <th title="I — Insert change">Insert h</th>
            <th title="The output's standard hours at the planned rate ÷ every run hour — (Good ÷ JobOper_ProdStandard) ÷ R hours">Efficiency*</th><th title="${escapeHtml(comparisonTitle(tableTot))}">${comparisonLabel()}</th>
            <th class="kpi-ho-head">Handover</th>
          </tr></thead>
          <tbody>${body}</tbody>
          ${
            S!.loading
              ? ''
              : (() => {
                  const th = (v: number): string => (v ? v.toFixed(1) : '—');
                  const totPct = only ? comparisonPct(tableTot) : totPlanPct;
                  const totCls = planColourClass(totPct, S!.thresholds);
                  const t = tableTot;
                  return `<tfoot><tr class="kpi-total">
                    <th>TOTAL${only ? ' — ' + only : ''}${((u) => (u.length ? unsignedTag(t, u, true) : ''))(unsignedOn(S!.rows.flatMap((r) => r.unsigned), only))}</th>
                    ${only ? crewCell(S!.staffByShift[only]) : crewCell(S!.staff, true)}
                    ${colorCell()}
                    ${outputCell(t)}
                    ${rejectCell(t.reject, t.shifts, only ? undefined : 'FLOOR')}
                    ${yieldCell(t)}
                    <td class="num">${th(t.runHrs)}</td>
                    ${downHrsCell(t.downHrs, only ? undefined : 'FLOOR')}
                    <td class="num">${th(t.startupHrs)}</td>
                    ${setupCell(t.dieHrs, t.dieStdHrs, DIE_CHANGE_STD_HRS, 'Die change')}
                    ${setupCell(t.colorHrs, t.colorStdHrs, COLOR_CHANGE_STD_HRS, 'Colour change')}
                    ${setupCell(t.insertHrs, t.insertStdHrs, INSERT_CHANGE_STD_HRS, 'Insert change')}
                    <td class="num ${tableOee != null ? colourClass(tableOee, S!.thresholds.effGreen, S!.thresholds.effAmber) : ''}" title="${escapeHtml(efficiencyTitle(t))}">${tableOee != null ? tableOee + '%' : '—'}</td>
                    <td class="num ${totCls}"${t.comparisonTotal ? ` title="${escapeHtml(floorAdherenceTitle(t))}"` : ''}>${totPct == null ? '—' : totPct + '%'}</td>
                    <td class="kpi-ho-cell muted">—</td>
                  </tr></tfoot>`;
                })()
          }
        </table>
      </div>
      ${buildImpwPanel()}
      ${charts}
      ${renderUtilizationSection()}
      ${correctionsSection()}
      ${isSupervisor() && !S!.loading ? renderOperatorSection({ ...S!.ops, thresholds: S!.thresholds }) : ''}
      ${foldNote('pmd.notes', 'How these figures are worked out', `
        <div>Every metric uses one traffic-light language: <b>🟢 met · 🟡 close · 🔴 short</b>.</div>
        <div><b>Output 🟢🟡🔴</b> shows Total Good; the small “/n” is the saved ShiftTarget total; “/—” means target data is missing. Its colour matches the comparison percentage beside it.</div>
        <div><b>Yield%</b> = Good ÷ (Good + Reject), by weight: each order's pieces × the average weight of one piece (PMD_DieMaster.PartWeight of the part's die), then summed — so a scrapped 4 kg shell counts for more than a scrapped clip. A die with no PartWeight is estimated from the press's tonnage: 1600T 4.5 kg, 1300T 3.4 kg, Batt1 / Batt2 (taken as 1,000 T) 2.4 kg, 850T 1.9 kg, 550T 1.0 kg, 320T 0.5 kg, 150T 0.18 kg, 125T 0.14 kg; a press with no tonnage (hot stamp) 0.5 kg. Hover a figure for its kilograms, its yield by pieces, and how much of it is estimated. The operator table's yield stays by pieces.</div>
        <div><b>Reject 🟢🔴</b> = judged per shift: 🟢 up to ${REJECT_PER_SHIFT_MAX} rejects a shift, 🔴 above. Rows covering several shifts (machine, order, TOTAL) scale the allowance by the shifts they roll up, so a machine isn't red for three green shifts.</div>
        <div><b>Startup h</b> = hours in S blocks (warm-up). Counted separately from the D / C / I changeover columns.</div>
        <div><b>Efficiency*</b> = Σ (Good × hours per piece) ÷ Σ R hours. The saved CycleTime is preferred; the matching machine/job planning standard is a fallback. A running job with no finite standard makes the result unavailable (“—”), rather than lowering it. Exception: an Hstamp run with no standard is counted at 2 min a piece (the plant's default); the Efficiency tooltip says how many standard hours came from it. Percentages are calculated from unrounded totals, not averaged. Co-running job rows retain their own output and run time.</div>
        <div><b>Factory eff.</b> = (PMD's standard hours + Assembly's) ÷ (PMD's run hours + Assembly's hours), over the same days — PMD's figures as Efficiency* above; Assembly's as the TOTAL of KPIs · Assembly (Std h of the confirmed completions ÷ people's direct hours from the timesheets, else people × ${ASSEMBLY_DAY_H} h; * when partly that estimate). A ratio of sums, so each side weighs by its hours. PMD's hours are press run hours and Assembly's people hours — different kinds of hour; read it as earned hours over hours used. "—" while PMD's Efficiency* is "—".</div>
        ${comparisonHelp}
        <div><b>Die / Colour / Insert h 🟢🟡🔴</b> = hours in D / C / I blocks vs standard = changeovers × (die 4 h · colour 0.5 h · insert 0.5 h); 🟢 ≤ std, 🟡 ≤ std + 0.5 h, 🔴 above. <b>One changeover per order</b> — a die change the sheet logged in two pieces earns one 4 h allowance, not two.</div>
        <div>Colour thresholds for Output / Yield / Efficiency are editable in the panel above. Shift sub-rows show each shift's contribution to the period total.</div>
      `)}
    </div>`;

  wireKpiNavigation(app);
  app.querySelector('[data-safety-list]')?.addEventListener('click', openSafetyList);
  app.querySelectorAll<HTMLButtonElement>('[data-impw-yes]').forEach((b) =>
    b.addEventListener('click', () => {
      const f = findingByKey(b.dataset.impwYes!);
      if (f) openImpwTicket(f);
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-impw-no]').forEach((b) =>
    b.addEventListener('click', () => {
      recordImpwDecision(b.dataset.impwNo!, 'no');
      render();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-impw-open]').forEach((b) =>
    b.addEventListener('click', () => openImpwStatus(b.dataset.impwOpen!)),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-impw-undo]').forEach((b) =>
    b.addEventListener('click', () => {
      S!.impwDecisions.delete(b.dataset.impwUndo!);
      saveImpwDecisions(S!.impwDecisions);
      render();
    }),
  );
  app.querySelector('[data-impw-toggle]')?.addEventListener('click', () => {
    S!.impwShowDecided = !S!.impwShowDecided;
    render();
  });
  app.querySelector('[data-impw-conn]')?.addEventListener('click', () => openMangoConnection());
  app.querySelectorAll<HTMLButtonElement>('[data-impw-sync]').forEach((b) => b.addEventListener('click', async () => {
    const finding = findingByKey(b.dataset.impwSync!);
    if (!finding) return;
    b.disabled = true;
    await saveImpwHandover(finding);
    render();
  }));
  app.querySelectorAll<HTMLInputElement>('[data-range]').forEach((el) =>
    el.addEventListener('change', () => {
      const v = el.value;
      if (!v) return;
      // Editing either date drops the active preset into a custom range.
      // Seed both bounds from what the inputs currently show so the first
      // edit doesn't reach back to a stale week-ago default.
      if (S!.period !== 'custom') {
        const r = periodRange(S!.period, new Date());
        S!.customFrom = dateKey(r.from);
        S!.customTo = dateKey(r.to);
        S!.period = 'custom';
      }
      if (el.dataset.range === 'from') {
        S!.customFrom = v;
        if (S!.customTo < v) S!.customTo = v; // keep from ≤ to
      } else {
        S!.customTo = v;
        if (v < S!.customFrom) S!.customFrom = v;
      }
      S!.loading = true;
      render();
      void compute();
    }),
  );
  app.querySelectorAll<HTMLInputElement>('[data-th]').forEach((el) =>
    el.addEventListener('change', () => {
      const key = el.dataset.th as keyof KpiThresholds;
      const v = Math.max(0, Math.min(100, Math.round(Number(el.value) || 0)));
      S!.thresholds = { ...S!.thresholds, [key]: v };
      saveKpiThresholds(S!.thresholds);
      // Recolour only — no data refetch needed.
      render();
    }),
  );
  app.querySelector<HTMLButtonElement>('[data-th-reset]')?.addEventListener('click', () => {
    S!.thresholds = { ...DEFAULT_KPI_THRESHOLDS };
    saveKpiThresholds(S!.thresholds);
    render();
  });
  app.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach((b) =>
    b.addEventListener('click', () => {
      const mc = b.dataset.toggle!;
      if (S!.collapsed.has(mc)) S!.collapsed.delete(mc);
      else S!.collapsed.add(mc);
      render();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-job-trace]').forEach((b) =>
    b.addEventListener('click', () => void openJobTrace(b.dataset.jobTrace!)),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-handover-machine]').forEach((b) =>
    b.addEventListener('click', () => {
      const machineCode = b.dataset.handoverMachine!;
      const row = S!.rows.find((r) => r.machineCode === machineCode);
      const only = S!.shiftFilter;
      const shown = (row?.handovers ?? []).filter((h) => !only || parseShiftId(h.shiftId)?.code === only);
      if (shown.length) openHandoverDetail(machineCode, shown);
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-reject-drill]').forEach((b) =>
    b.addEventListener('click', () => openRejectDrill(b.dataset.rejectDrill!)),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-downtime-drill]').forEach((b) =>
    b.addEventListener('click', () => openDowntimeDrill(b.dataset.downtimeDrill!)),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-jobs]').forEach((b) =>
    b.addEventListener('click', () => {
      const key = b.dataset.jobs!;
      if (S!.jobsExpanded.has(key)) S!.jobsExpanded.delete(key);
      else S!.jobsExpanded.add(key);
      render();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-orders]').forEach((b) =>
    b.addEventListener('click', () => {
      const mc = b.dataset.orders!;
      if (S!.ordersExpanded.has(mc)) S!.ordersExpanded.delete(mc);
      else S!.ordersExpanded.add(mc);
      render();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-chart-machine]').forEach((b) =>
    b.addEventListener('click', () => {
      const mc = b.dataset.chartMachine ?? '';
      S!.chartMachines = nextPick(S!.chartMachines, mc, chartMachinesPresent());
      // Keep only the picked dies the presses now picked still ran.
      if (!S!.chartMachines.size) S!.chartDies = new Set();
      else {
        const ran = new Set(chartDiesPresent());
        S!.chartDies = new Set([...S!.chartDies].filter((d) => ran.has(d)));
      }
      render();
      app.querySelector<HTMLElement>(`[data-chart-machine="${CSS.escape(mc)}"]`)?.focus({ preventScroll: true });
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-chart-die]').forEach((b) =>
    b.addEventListener('click', () => {
      const die = b.dataset.chartDie ?? '';
      S!.chartDies = nextPick(S!.chartDies, die, chartDiesPresent());
      render();
      app.querySelector<HTMLElement>(`[data-chart-die="${CSS.escape(die)}"]`)?.focus({ preventScroll: true });
    }),
  );
  app.querySelector<HTMLSelectElement>('[data-shift-filter]')?.addEventListener('change', (e) => {
    const v = (e.currentTarget as HTMLSelectElement).value;
    S!.shiftFilter = SHIFT_ORDER.find((code) => code === v) ?? null;
    render();
  });
  const allShiftsBtn = app.querySelector<HTMLButtonElement>('[data-toggle-all-shifts]');
  if (allShiftsBtn) {
    allShiftsBtn.addEventListener('click', () => {
      // Only flip machines that have data — empties have no + chevron
      // and aren't tracked anyway.
      const targets = S!.rows
        .filter((r) => r.byJobTotal.length > 0)
        .map((r) => r.machineCode);
      if (S!.collapsed.size > 0) S!.collapsed = new Set();
      else S!.collapsed = new Set(targets);
      render();
    });
  }
  const allOrdersBtn = app.querySelector<HTMLButtonElement>('[data-toggle-all-orders]');
  if (allOrdersBtn) {
    allOrdersBtn.addEventListener('click', () => {
      const targets = S!.rows.filter((r) => r.byJobTotal.length > 0).map((r) => r.machineCode);
      if (S!.ordersExpanded.size < targets.length) S!.ordersExpanded = new Set(targets);
      else S!.ordersExpanded = new Set();
      render();
    });
  }
  app
    .querySelector<HTMLButtonElement>('[data-import-die-medians]')
    ?.addEventListener('click', () => void openDieMedianImport());

  // Month rollup: a bar carrying data-bucket toggles its month open or
  // closed. Delegated per chart rather than bound per <rect> — both trend
  // charts emit the same keys, and re-render replaces every node anyway.
  // Keyboard parity comes free: the hit target is a focusable role=button,
  // so Enter/Space reach the same handler.
  const toggleMonth = (m: string): void => {
    if (!m) return;
    if (S!.expandedMonths.has(m)) S!.expandedMonths.delete(m);
    else S!.expandedMonths.add(m);
    render();
  };
  // The operator charts are outside this grid and wire their own bars.
  // A Reject Pareto die bar opens that die's defects by MachineStatus.
  const onBar = (key: string): void => {
    if (key.startsWith(DIE_KEY)) openDieRejectDrill(key);
    else toggleMonth(key);
  };
  app.querySelectorAll<SVGElement>('.kpi-charts .chart-hit[data-bucket]').forEach((hit) => {
    hit.addEventListener('click', () => onBar(hit.dataset.bucket ?? ''));
    hit.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onBar(hit.dataset.bucket ?? '');
    });
  });
  app.querySelectorAll<HTMLElement>('[data-die-drill]').forEach((li) => {
    li.addEventListener('click', () => openDieRejectDrill(li.dataset.dieDrill!));
    li.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      openDieRejectDrill(li.dataset.dieDrill!);
    });
  });
  app
    .querySelectorAll<HTMLButtonElement>('[data-collapse-month]')
    .forEach((b) => b.addEventListener('click', () => toggleMonth(b.dataset.collapseMonth!)));
  if (isSupervisor()) wireOperatorSection(app, S!.ops, render);
  wireUtilization(app);

  restoreView(app, anchor);
}

/**
 * Preview then write the observed die-change medians onto
 * PMD_DieMaster.ChangeOverMedian.
 *
 * A preview rather than a bare confirm: this writes to a list the
 * toolroom reads and edits by hand, so the supervisor gets to see every
 * die, its current value, the new one and how many changeovers it was
 * measured from BEFORE anything leaves the browser. Dies whose value is
 * already correct are listed but not written — there is no reason to
 * touch a row to set it to what it already says.
 */
async function openDieMedianImport(): Promise<void> {
  const medians = dieChangeoverMedians(S!.changeoverEvents, S!.dieByJob);
  const master = dalRef.listDieMaster ? await dalRef.listDieMaster().catch(() => []) : [];
  const byDie = new Map(master.map((m) => [m.dieNumber.trim().toUpperCase(), m]));
  const rows = medians.map((m) => {
    const row = byDie.get(m.dieNumber.trim().toUpperCase());
    return {
      ...m,
      known: !!row,
      current: row?.changeOverMedian ?? null,
      nominal: row?.changeOverIn ?? null,
    };
  });
  // Only dies the register actually has a row for can be written; the
  // rest are shown so a missing tool is visible rather than silently
  // dropped.
  const writable = rows.filter((r) => r.known && r.current !== r.medianHrs);
  const missing = rows.filter((r) => !r.known);
  const mc = openModal(`<div class="bd-modal kpi-median-modal">
    <div class="bd-head">
      <h2 class="bd-title">Import die-change medians → PMD_DieMaster.ChangeOverMedian</h2>
      <button type="button" class="btn" data-median-close>Close</button>
    </div>
    <p class="kpi-median-intro">
      Median hours per die over the selected window, from signed-off
      production only. <b>${writable.length}</b> of ${rows.length} die${
        rows.length === 1 ? '' : 's'
      } would change.
    </p>
    <div class="kpi-median-scroll"><table class="kpi-median-table">
      <thead><tr><th>Die</th><th class="num">Nominal in</th><th class="num">Current</th><th class="num">New median</th><th class="num">Changeovers</th><th></th></tr></thead>
      <tbody>${
        rows.length
          ? rows
              .map(
                (r) => `<tr class="${r.known ? (r.current === r.medianHrs ? 'is-same' : '') : 'is-missing'}">
                  <td>${escapeHtml(r.dieNumber)}</td>
                  <td class="num">${r.nominal == null ? '—' : r.nominal.toFixed(2)}</td>
                  <td class="num">${r.current == null ? '—' : r.current.toFixed(2)}</td>
                  <td class="num"><b>${r.medianHrs.toFixed(2)}</b></td>
                  <td class="num">${r.events}</td>
                  <td>${
                    !r.known
                      ? 'no PMD_DieMaster row'
                      : r.current === r.medianHrs
                        ? 'unchanged'
                        : 'will write'
                  }</td>
                </tr>`,
              )
              .join('')
          : `<tr><td colspan="6">No die change was observed in this window — nothing to import.</td></tr>`
      }</tbody>
    </table></div>
    <div class="kpi-median-actions">
      <span class="kpi-median-status" data-median-status>${
        missing.length ? `${missing.length} die(s) have no PMD_DieMaster row and will be skipped.` : ''
      }</span>
      <button type="button" class="btn primary" data-median-write ${
        writable.length ? '' : 'disabled'
      }>Write ${writable.length} row${writable.length === 1 ? '' : 's'}</button>
    </div>
  </div>`);
  mc.querySelector('[data-median-close]')?.addEventListener('click', () => closeModal());
  const status = mc.querySelector<HTMLElement>('[data-median-status]');
  const write = mc.querySelector<HTMLButtonElement>('[data-median-write]');
  write?.addEventListener('click', async () => {
    if (!dalRef.updateDieMaster) {
      toast('This backend cannot write PMD_DieMaster', 'err');
      return;
    }
    write.disabled = true;
    let done = 0;
    const failed: string[] = [];
    for (const r of writable) {
      if (status) status.textContent = `Writing ${done + 1} of ${writable.length}…`;
      try {
        await dalRef.updateDieMaster(r.dieNumber, { changeOverMedian: r.medianHrs });
        done++;
      } catch (e) {
        // Keep going: one unwritable row shouldn't cost the other 40.
        console.warn('[pmd] ChangeOverMedian write failed for', r.dieNumber, e);
        failed.push(r.dieNumber);
      }
    }
    if (status) {
      status.textContent = failed.length
        ? `Wrote ${done}; failed on ${failed.join(', ')}`
        : `Wrote ${done} row${done === 1 ? '' : 's'}.`;
    }
    toast(
      failed.length ? `ChangeOverMedian: ${done} written, ${failed.length} failed` : `ChangeOverMedian updated on ${done} die${done === 1 ? '' : 's'}`,
      failed.length ? 'warn' : 'ok',
    );
  });
}

/** Compact code → "code label value(%)" legend under a Pareto chart, so
 *  bars (labelled by short code on the x-axis) are readable without a
 *  tooltip. `unit` is appended to the value ('' for counts, 'h' for hours). */
function renderParetoLegend(slices: ParetoSlice[], unit = ''): string {
  if (slices.length === 0) return '';
  const total = slices.reduce((a, s) => a + s.value, 0) || 1;
  const items = slices
    .map(
      (s) =>
        `<li><b>${escapeHtml(s.code)}</b> ${escapeHtml(s.label)} <span class="kpi-rej-qty">${formatValue(
          s.value,
          unit,
        )}</span> <span class="muted">(${((s.value / total) * 100).toFixed(0)}%)</span>${renderRejectStatusBadges(
          s,
        )}</li>`,
    )
    .join('');
  return `<ul class="kpi-reject-legend">${items}</ul>`;
}

/** Replace any legacy/misinterpreted PMD_Rejects.RejectCategory label with
 *  the real RejectCode description. R/B/C/D/I/M/O/P/S stay available in
 *  `byStatus` as valuable occurrence context; they are simply not defect
 *  names. Pure and exported for regression tests. */
export function applyRejectDescriptions(
  slices: ReadonlyArray<ParetoSlice>,
  descriptions: ReadonlyMap<string, string>,
): ParetoSlice[] {
  const isMachineStatus = (label: string): boolean => /^[RBCDIMOPS]$/.test(label.trim());
  return slices.map((s) => {
    const fromMaster = (
      descriptions.get(s.code) ?? descriptions.get(s.code.trim().toUpperCase())
    )?.trim();
    const existing = s.label?.trim() ?? '';
    const label = fromMaster || (!existing || isMachineStatus(existing) ? s.code : existing);
    return { ...s, label };
  });
}

/** A machine status's name, as the Reject Pareto's badges and filter say it. */
const rejectStatusName = (code: StatusCode | 'Unknown'): string =>
  code === 'Unknown' ? 'Unknown machine status' : code === 'S' ? 'Startup / Shutdown' : STATUS_MAP[code]?.label ?? code;

/** The presses that did work in the window, in the floor's order. */
function chartMachinesPresent(): string[] {
  const worked = new Set(S!.chartCells.map((c) => c.machine));
  return S!.machines.map((m) => m.machineCode).filter((mc) => worked.has(mc));
}

/** The dies the picked presses ran in the window (every press's when none is picked). */
function chartDiesPresent(): string[] {
  const picked = S!.chartMachines;
  const dies = new Set<string>();
  for (const c of S!.chartCells) {
    if (picked.size && !picked.has(c.machine)) continue;
    dies.add(dieOfJob(c.job, S!.dieByJob));
  }
  return sortDies(dies);
}

const chartFilter = () => ({ machines: S!.chartMachines, dies: S!.chartDies });

/** The chart days, summed over the presses and dies picked — or as loaded. */
function chartBucketsInView(): ChartBucket[] {
  const f = chartFilter();
  if (!chartFilterOn(f)) return S!.chartBuckets;
  const byDay = new Map<string, ChartBucket>(
    S!.chartBuckets.map((b) => [
      b.key,
      { key: b.key, label: b.label, byShift: { Day: emptyChartShift(), Afternoon: emptyChartShift(), Night: emptyChartShift() } },
    ]),
  );
  for (const c of S!.chartCells) {
    if (!inChartFilter(c.machine, c.job, f, S!.dieByJob)) continue;
    const b = byDay.get(c.day);
    if (!b) continue;
    const cell = b.byShift[c.shift];
    for (const k of Object.keys(cell) as Array<keyof ChartShiftCell>) cell[k] += c.cell[k];
  }
  return [...byDay.values()];
}

/**
 * The Machine chips over the Output chart — several can be picked, as in
 * Operator performance — and, once a press is picked, the Die# chips of the
 * dies it ran. Both narrow Output, Hours, Reject Pareto and Downtime Pareto.
 */
function renderChartFilter(): string {
  const machines = chartMachinesPresent();
  if (machines.length < 2) return '';
  const order = S!.ops.machineOrder;
  const allM = S!.chartMachines.size === 0;
  const chip = (attr: string, key: string, on: boolean, title: string, body: string): string =>
    `<button type="button" class="kpi-ops-chip${on ? ' is-on' : ''}" ${attr}="${escapeHtml(key)}" aria-pressed="${on}" title="${escapeHtml(title)}">${body}</button>`;
  const machineRow = `<div class="kpi-ops-filter${allM ? '' : ' is-narrowed'}" role="group" aria-label="Machines">
      <span class="kpi-ops-filter-label">Machine</span>
      ${chip('data-chart-machine', '', allM, 'Every machine', 'All')}
      ${machines
        .map((mc) => {
          const on = S!.chartMachines.has(mc);
          const title = allM ? `Only ${mc}` : on ? `Leave out ${mc}` : `Add ${mc}`;
          return chip('data-chart-machine', mc, on, title, `<i style="background:${pressColorOf(order, mc)}"></i>${escapeHtml(mc)}`);
        })
        .join('')}
    </div>`;
  let dieRow = '';
  if (!allM) {
    const dies = chartDiesPresent();
    const allD = S!.chartDies.size === 0;
    dieRow = `<div class="kpi-ops-filter kpi-die-filter${allD ? '' : ' is-narrowed'}" role="group" aria-label="Dies">
      <span class="kpi-ops-filter-label">Die#</span>
      ${chip('data-chart-die', '', allD, 'Every die these machines ran', 'All')}
      ${dies
        .map((d) => {
          const on = S!.chartDies.has(d);
          const name = d === NO_DIE ? '' : S!.dieNameByNumber.get(d) ?? '';
          const text = d === NO_DIE ? 'No die on record' : d;
          const title = `${d === NO_DIE ? 'Orders with no die on record' : name ? `${d} · ${name}` : d} — ${allD ? 'only this die' : on ? 'leave it out' : 'add it'}`;
          return chip('data-chart-die', d, on, title, `${escapeHtml(text)}${name ? `<small>${escapeHtml(name)}</small>` : ''}`);
        })
        .join('')}
    </div>`;
  }
  return `<div class="kpi-chart-filter">${machineRow}${dieRow}
    <div class="kpi-chart-filter-note">Narrows the four charts below: Output, Run / Down / Setup hours, Reject Pareto and Downtime Pareto.</div>
  </div>`;
}

const REJECT_STATUS_ORDER: Array<StatusCode | 'Unknown'> = [
  'R',
  'S',
  'B',
  'C',
  'D',
  'I',
  'M',
  'P',
  'O',
  'Unknown',
];

function renderRejectStatusBadges(slice: ParetoSlice): string {
  const badges = REJECT_STATUS_ORDER.flatMap((code) => {
    const qty = slice.byStatus?.[code] ?? 0;
    if (qty <= 0) return [];
    const label = rejectStatusName(code);
    const cls =
      code === 'R'
        ? ' is-running'
        : code === 'S'
          ? ' is-startup'
          : code === 'Unknown'
            ? ' is-unknown'
            : ' is-context';
    return [
      `<span class="kpi-reject-status${cls}" title="${escapeHtml(
        label,
      )}">${escapeHtml(code)} <b>${qty}</b></span>`,
    ];
  }).join('');
  return badges ? `<span class="kpi-reject-statuses">${badges}</span>` : '';
}

/** Standard Pareto bar scale: Top 1 fills the track and every other row is
 * proportional to it. Exported so the visual rule has a regression test. */
export function paretoRelativeBarWidth(value: number, topValue: number): number {
  if (!isFinite(value) || !isFinite(topValue) || value <= 0 || topValue <= 0) return 0;
  return Math.max(0, Math.min(100, (value / topValue) * 100));
}

/** Same stacked MachineStatus bar used by the Die detail Pareto. The outer
 * fill is scaled against the Top-1 reject code; inside that fill, segment
 * widths are each MachineStatus quantity's share. */
function renderRejectStatusBar(
  slice: ParetoSlice,
  barWidthPct: number,
  paretoPct: number,
): string {
  const split = Object.entries(slice.byStatus ?? {})
    .map(([status, qty]) => [status, Number(qty) || 0] as const)
    .filter(([, qty]) => qty > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = split.reduce((sum, [, qty]) => sum + qty, 0);
  if (total <= 0) return '';
  const statusTip = split
    .map(([status, qty]) => `${STATUS_MAP[status]?.label ?? status} ×${qty}`)
    .join(' · ');
  const tip = `${statusTip} · ${paretoPct.toFixed(1)}% of rejects`;
  const segments = split
    .map(([status, qty]) => {
      const meta = STATUS_MAP[status];
      const width = (qty / total) * 100;
      const paint = meta
        ? `;background:${meta.color};border-color:${meta.border};color:${meta.text}`
        : '';
      return `<i class="die-bar-seg" style="width:${width}%${paint}">${
        width >= 8 ? escapeHtml(status) : ''
      }</i>`;
    })
    .join('');
  return `<span class="die-bar-track" role="img" aria-label="${escapeHtml(
    tip,
  )}" title="${escapeHtml(tip)}"><span class="die-bar-fill" style="width:${Math.max(
    0,
    Math.min(100, barWidthPct),
  )}%">${segments}</span></span>`;
}

/** Shape slices for renderParetoChart: short code on the x-axis, value
 *  unchanged. Unit is only used at render time, not in the chart input. */
function toParetoBuckets(
  slices: ParetoSlice[],
  _unit = '',
): Array<{ label: string; value: number }> {
  return slices.map((s) => ({ label: s.code, value: s.value }));
}

/** Shape slices for renderParetoByShiftChart: short code on the x-axis,
 *  Day/Afternoon/Night split from the slice's byShift breakdown (0 when
 *  a shift saw no rejects for that code). */
/** Categorical die colours in their validated order; the dies past them,
 *  and the orders with no die on record, are grey. */
const DIE_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const OTHER_DIES = 'Other dies';
const OTHER_DEFECTS = 'Other defects';
const OTHER_DIE_COLOR = '#cbd5e1';

/** Most dies drawn as bars of their own; the rest share one "Other dies" bar. */
const MAX_DIE_BARS = 15;

/**
 * The Reject Pareto by die: one bar per Die#, most rejects first, each split
 * by defect (RejectCode) — the eight defects with most rejects coloured, the
 * rest "Other defects". Under it the dies with their names, ranked — which
 * product had the most rejects this week or month — and the defect key.
 */
/** The dies behind the "Other dies" bar on the last draw. */
let otherDies: string[] = [];
const DIE_KEY = 'die:';
const OTHER_DIES_KEY = `${DIE_KEY}*`;

/** A die's (or a group of dies') Reject Pareto under the page's chart filter,
 *  each defect split by MachineStatus. */
function rejectSlicesForDies(dies: readonly string[]): ParetoSlice[] {
  if (!S!.rejectEvents) return [];
  const f = chartFilter();
  return applyRejectDescriptions(
    rejectParetoOf(S!.rejectEvents, { machines: f.machines, dies: new Set(dies) }, S!.dieByJob, (c) => c),
    S!.rejectDescByCode,
  );
}

/** "R 80 · S 30 · C 18": a defect's rejects by MachineStatus, most first. */
function statusSplitText(s: ParetoSlice): string {
  return REJECT_STATUS_ORDER.map((code) => [code, s.byStatus?.[code] ?? 0] as const)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([code, n]) => `${code} ${+n.toFixed(2)}`)
    .join(' · ');
}

/** Click on a die's bar (or its row): its defects, each with the
 *  MachineStatus the rejects were made in. */
function openDieRejectDrill(key: string): void {
  const dies = key === OTHER_DIES_KEY ? otherDies : [key.slice(DIE_KEY.length)];
  if (!dies.length) return;
  const die = dies[0];
  const scopeLabel =
    key === OTHER_DIES_KEY
      ? `${OTHER_DIES} (${dies.length})`
      : die === NO_DIE
        ? 'No die on record'
        : `Die# ${die} ${S!.dieNameByNumber.get(die) ?? ''}`.trim();
  openParetoDrill({
    title: 'Reject breakdown',
    unit: '',
    valueLabel: 'Reject description',
    source: { floor: rejectSlicesForDies(dies), byMachine: new Map() },
    scopeKey: 'FLOOR',
    scopeLabel,
    showRejectStatus: true,
    showChart: false,
  });
}

function renderRejectByDie(slices: ParetoSlice[]): string {
  const ranked = dieRanking(slices);
  const defects = [...slices].sort((a, b) => b.value - a.value);
  const coloured = defects.slice(0, DIE_COLORS.length);
  const restDefects = defects.slice(DIE_COLORS.length);
  const series = coloured.map((d, i) => ({ label: d.code, color: DIE_COLORS[i] }));
  if (restDefects.length) series.push({ label: OTHER_DEFECTS, color: OTHER_DIE_COLOR });
  const nameOf = (die: string): string => (die === NO_DIE ? 'No die on record' : S!.dieNameByNumber.get(die) ?? '');
  const shown = ranked.length > MAX_DIE_BARS ? ranked.slice(0, MAX_DIE_BARS - 1) : ranked;
  const folded = ranked.slice(shown.length);
  const qtyOf = (die: string, d: ParetoSlice): number => d.byDie?.[die] ?? 0;
  const bar = (label: string, dies: string[], title: string) => {
    const segs = coloured.map((d) => +dies.reduce((a, die) => a + qtyOf(die, d), 0).toFixed(2));
    if (restDefects.length) segs.push(+restDefects.reduce((a, d) => a + dies.reduce((x, die) => x + qtyOf(die, d), 0), 0).toFixed(2));
    // Hover: each defect of the bar with the MachineStatus its rejects were
    // made in — what the floor-wide badges under the chart used to show.
    const byDefect = rejectSlicesForDies(dies).map((d) => {
      const split = statusSplitText(d);
      return `${d.code} ${d.label}: ${d.value}${split ? `  (${split})` : ''}`;
    });
    return {
      label,
      segments: segs,
      title: `${title}\n${byDefect.join('\n')}\nClick for the breakdown`,
    };
  };
  const items: Array<ReturnType<typeof bar> & { clickKey: string; last?: boolean }> = shown.map((r) => ({
    ...bar(r.die === NO_DIE ? 'No die' : r.die, [r.die], `${r.die === NO_DIE ? 'No die on record' : `${r.die} ${nameOf(r.die)}`.trim()} — ${r.qty} rejects`),
    clickKey: DIE_KEY + r.die,
  }));
  otherDies = folded.map((r) => r.die);
  if (folded.length) {
    items.push({
      ...bar(OTHER_DIES, otherDies, `${folded.length} more dies — ${+folded.reduce((a, r) => a + r.qty, 0).toFixed(2)} rejects`),
      clickKey: OTHER_DIES_KEY,
      last: true,
    });
  }
  const total = ranked.reduce((a, r) => a + r.qty, 0) || 1;
  const dieRows = ranked
    .map(
      (r, i) =>
        `<li data-die-drill="${escapeHtml(DIE_KEY + r.die)}" role="button" tabindex="0" title="${escapeHtml(`${r.die === NO_DIE ? 'No die on record' : r.die} ${nameOf(r.die)}: ${r.qty} rejects — click for the breakdown`)}"><small class="kpi-die-rank-no">${i + 1}</small><b>${escapeHtml(r.die === NO_DIE ? 'No die' : r.die)}</b><span>${escapeHtml(nameOf(r.die))}</span><em>${r.qty} <small>${Math.round((r.qty / total) * 100)}%</small></em></li>`,
    )
    .join('');
  const key = series
    .map((x, i) => {
      const d = coloured[i];
      const text = d ? `${d.code} ${d.label}` : `${OTHER_DEFECTS} (${restDefects.length})`;
      return `<span><i style="background:${x.color}"></i>${escapeHtml(text)}</span>`;
    })
    .join('');
  return `${renderParetoStackedChart(items, series)}
    <div class="kpi-defect-key" aria-label="Defects">${key}</div>
    <div class="kpi-die-rank-head">Rejects by Die# — most first</div>
    <ul class="kpi-die-rank">${dieRows}</ul>`;
}

function toParetoShiftBuckets(
  slices: ParetoSlice[],
): Array<{ label: string; day: number; afternoon: number; night: number }> {
  return slices.map((s) => ({
    label: s.code,
    day: s.byShift?.Day ?? 0,
    afternoon: s.byShift?.Afternoon ?? 0,
    night: s.byShift?.Night ?? 0,
  }));
}

function formatValue(v: number, unit: string): string {
  if (unit === 'h') return `${v.toFixed(1)}h`;
  return String(v);
}

/** Drill-down: a Pareto for one scope (a machine, or the whole floor).
 *  Used by both Reject and Downtime drills — same table shape, only the
 *  column headers and value unit change. */
function openParetoDrill(opts: {
  title: string;
  unit: '' | 'h';
  valueLabel: string;
  source: { floor: ParetoSlice[]; byMachine: Map<string, ParetoSlice[]> };
  scopeKey: string;
  /** Heading for the scope, in place of the press / "All machines". */
  scopeLabel?: string;
  showRejectStatus?: boolean;
  showChart?: boolean;
}): void {
  const slices =
    opts.scopeKey === 'FLOOR'
      ? opts.source.floor
      : opts.source.byMachine.get(opts.scopeKey) ?? [];
  const scopeLabel = opts.scopeLabel ?? (opts.scopeKey === 'FLOOR' ? 'All machines' : opts.scopeKey);
  const total = slices.reduce((a, s) => a + s.value, 0);
  if (total === 0) return;
  const topValue = Math.max(...slices.map((s) => s.value));
  let cum = 0;
  const rows = slices
    .map((s, i) => {
      cum += s.value;
      const pctValue = (s.value / total) * 100;
      const pct = pctValue.toFixed(1);
      const cumPct = ((cum / total) * 100).toFixed(1);
      const statusCells = opts.showRejectStatus
        ? `<td>${
            renderRejectStatusBar(s, paretoRelativeBarWidth(s.value, topValue), pctValue) ||
            '<span class="muted">—</span>'
          }${renderRejectStatusBadges(s)}</td>`
        : '';
      return `<tr>
        <td class="num">${i + 1}</td>
        <td><b>${escapeHtml(s.code)}</b></td>
        <td>${escapeHtml(s.label)}</td>
        ${statusCells}
        <td class="num r">${formatValue(s.value, opts.unit)}</td>
        <td class="num">${pct}%</td>
        <td class="num">${cumPct}%</td>
      </tr>`;
    })
    .join('');
  const chart =
    opts.showChart === false
      ? ''
      : `<div class="kpi-drill-chart">${renderParetoChart(toParetoBuckets(slices), opts.valueLabel)}</div>`;
  const totalDisplay = formatValue(+total.toFixed(2), opts.unit);
  const statusHeads = opts.showRejectStatus ? '<th>MachineStatus at defect</th>' : '';
  const contextNote = opts.showRejectStatus
    ? ' · R = during production (review volume/ratio) · S = Startup / Shutdown context'
    : '';
  const totalSpan = opts.showRejectStatus ? 4 : 3;
  const mc = openModal(`<div class="bd-modal kpi-drill-modal${
    opts.showRejectStatus ? ' kpi-reject-drill-modal' : ''
  }">
    <h2 class="bd-title">🔬 ${escapeHtml(opts.title)} — ${escapeHtml(scopeLabel)}</h2>
    <p class="bd-sub">${totalDisplay} across ${slices.length} code${
      slices.length === 1 ? '' : 's'
    } · ${escapeHtml(periodRange(S!.period, new Date()).label)}${contextNote}</p>
    ${chart}
    <table class="summary-table kpi-drill-table">
      <thead><tr><th>#</th><th>Code</th><th>${escapeHtml(
        opts.valueLabel,
      )}</th>${statusHeads}<th>Value</th><th>%</th><th>Cum %</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr class="kpi-total"><th colspan="${totalSpan}">TOTAL</th><td class="num r">${totalDisplay}</td><td class="num">100%</td><td class="num">—</td></tr></tfoot>
    </table>
    <div class="bd-actions"><button class="btn-primary-big" data-drill-close>Close</button></div>
  </div>`);
  mc.querySelector('[data-drill-close]')?.addEventListener('click', closeModal);
}

/** Job-number popup: the same slot-by-slot Trace cards the Trace tab
 *  shows, rendered in a modal so a supervisor can drill from a KPI number
 *  into what actually happened on the floor without leaving the meeting
 *  view. Loads asynchronously (shows a spinner first). */
async function openJobTrace(jobNumber: string): Promise<void> {
  const mc = openModal(`<div class="bd-modal kpi-trace-modal">
    <div class="kpi-trace-head">
      <h2 class="bd-title"><b class="trace-head-job">${escapeHtml(jobNumber)}</b></h2>
      <button type="button" class="btn-primary-big kpi-trace-close" data-drill-close>Close</button>
    </div>
    <div class="trace kpi-trace-body"><div class="trace-empty">Loading…</div></div>
  </div>`);
  mc.querySelector('[data-drill-close]')?.addEventListener('click', closeModal);
  try {
    // Press / part / description only exist once the history is read, so
    // the title starts as the order number and fills in on resolve.
    const view = await renderJobTraceCards(dalRef, jobNumber);
    const body = mc.querySelector('.kpi-trace-body');
    const title = mc.querySelector('.kpi-trace-head .bd-title');
    if (title) title.innerHTML = view.heading;
    if (body) body.innerHTML = view.html;
  } catch (e) {
    console.warn('[pmd] job Trace load failed', e);
    const body = mc.querySelector('.kpi-trace-body');
    if (body) body.innerHTML = `<div class="trace-empty">Couldn't load Trace detail for ${escapeHtml(jobNumber)}.</div>`;
  }
}

function openRejectDrill(scopeKey: string): void {
  openParetoDrill({
    title: 'Reject breakdown',
    unit: '',
    // PMD_Rejects supplies code/qty/shift AND the occurrence status. The
    // code label comes from PMD_RejectCategories; R/S remain visible as a
    // separate context dimension, never mislabelled as the defect itself.
    valueLabel: 'Reject description',
    source: S!.rejectPareto,
    scopeKey,
    showRejectStatus: true,
    showChart: false,
  });
}

function openDowntimeDrill(scopeKey: string): void {
  openParetoDrill({
    title: 'Downtime breakdown',
    unit: 'h',
    valueLabel: 'Cause',
    source: S!.downtimePareto,
    scopeKey,
  });
}

export async function renderKpi(dal: PmdDataLayer, assemblyDal?: AssemblyDataLayer): Promise<void> {
  const mount = ++kpiMount;
  if (window.location.hash.startsWith('#/kpi/assembly') && assemblyDal) {
    document.body.className = 'shift-day';
    await renderAssemblyKpi(assemblyDal);
    return;
  }
  dalRef = dal;
  assemblyRef = assemblyDal;
  document.body.className = 'shift-day';
  // Everything the page needs before its first paint is asked for at once:
  // none of these reads waits on another, and one after the other each cost
  // a round trip to SharePoint before the table could start loading.
  // The People lists say who is rostered on which shift. Without them
  // nobody reads as overtime and everybody counts as one.
  const rosterRead = Promise.all([dal.listOperators(), dal.listSupervisors()])
    .then(([operators, supervisors]) => rosterOf(operators, supervisors))
    .catch((err) => {
      console.warn('[kpi] roster not loaded — overtime is not told apart', err);
      return rosterOf();
    });
  // Coordinator / Email on a Mango improvement ticket come from the
  // signed-in user, so resolve the identity once at mount. A backend
  // without one leaves the fields blank and the ticket dialog asks.
  const whoRead = dal.whoAmI().then(
    (me) => ({ name: me.name, email: me.email }),
    (e) => {
      console.warn('[pmd] whoAmI failed', e);
      return null;
    },
  );
  // Reject code → description (D01 → "ShortShot"), for the Reject drill's
  // Description column. Cheap, changes rarely; load once at mount.
  const rejectDescRead = dal.listRejectCategories().then(
    (cats) => ({ byCode: new Map(cats.map((c) => [c.code.trim().toUpperCase(), c.label])), error: '' }),
    (e) => {
      console.warn('[pmd] reject categories load failed', e);
      return {
        byCode: new Map<string, string>(),
        error: `Reject categories: ${(e as Error).message || 'read failed'}`,
      };
    },
  );
  const machines = (await dal.listMachines()).sort((a, b) => a.sequence - b.sequence);
  const [roster, who, rejectDesc] = await Promise.all([rosterRead, whoRead, rejectDescRead]);
  if (mount !== kpiMount) return;
  // Default custom range: last 7 calendar days, so switching to the
  // Custom tab and pressing nothing still shows a meaningful window.
  const today = new Date();
  const weekAgo = new Date(today);
  weekAgo.setDate(today.getDate() - 6);
  S = {
    view: window.location.hash.startsWith('#/kpi/live')
      ? 'live'
      : window.location.hash.startsWith('#/kpi/search')
        ? 'search'
        : 'metrics',
    period: 'last3',
    customFrom: dateKey(weekAgo),
    customTo: dateKey(today),
    thresholds: loadKpiThresholds(),
    machines,
    loading: true,
    rows: [],
    chartBuckets: [],
    expandedMonths: new Set(),
    collapsed: new Set(),
    jobsExpanded: new Set(),
    ordersExpanded: new Set(),
    catTotals: [],
    catTotalsByShift: { Day: [], Afternoon: [], Night: [] },
    shiftFilter: null,
    rejectPareto: { floor: [], byMachine: new Map() },
    downtimePareto: { floor: [], byMachine: new Map() },
    rejectDescByCode: new Map(),
    changeoverEvents: [],
    stops: [],
    pressRunHrs: new Map(),
    corrections: null,
    hstampCodes: new Set(),
    hstampSetupEvents: [],
    dieByJob: new Map(),
    productByJob: new Map(),
    dieNameByNumber: new Map(),
    rejectEvents: null,
    downtimeEvents: null,
    chartCells: [],
    chartMachines: new Set(),
    chartDies: new Set(),
    impwSlices: [],
    impwFindings: [],
    ops: {
      records: [],
      stopsOn: () => true,
      machines: new Set(),
      perf: [],
      weekly: false,
      machineOrder: [],
      thresholds: DEFAULT_KPI_THRESHOLDS,
      pick: '',
      open: new Set(),
      total: null,
    },
    equalWeight: false,
    roster,
    staff: NO_STAFF,
    staffByShift: { Day: NO_STAFF, Afternoon: NO_STAFF, Night: NO_STAFF },
    impwDecisions: loadImpwDecisions(),
    impwSite: loadImpwSite(),
    impwOptions: null,
    impwShowDecided: false,
    mango: loadMangoConnection(),
    who: { name: '' },
    errors: [],
    catalogErrors: [],
  };
  if (who) S.who = who;
  S.rejectDescByCode = rejectDesc.byCode;
  if (rejectDesc.error) S.catalogErrors = [rejectDesc.error];
  // No supervisor-change subscription needed here: main.ts already
  // re-routes (→ renderKpi) on every supervisor toggle, so the threshold
  // editor appears/disappears on unlock without a page reload.
  render();
  if (S.view === 'metrics') await compute();
}
