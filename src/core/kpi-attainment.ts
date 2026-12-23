import type { PlanningOrder, ProductionRecord } from '../types';
import { aggregate, countSetupEvents } from './metrics';
import {
  crewedWindowHoursBefore,
  lastPartBefore,
  plannedOrdersForShift,
  plannedRuntimeForShift,
  pressPlanFromShiftStart,
  shiftPlanBar,
  type StandingAtShiftStart,
  type PlanBarItem,
  type ScheduleContext,
} from './schedule';

/** What the KPI side can tell the plan: which die each part runs on, and —
 *  when the caller knows better than the records it passes — what each press
 *  was running before an order's window opened. */
export type PlanContext = Pick<ScheduleContext, 'dieOf' | 'partBefore'> & {
  /** What a press last ran before a moment, over the days before
   *  (`lastRunFromTimelines`) — asked when the records at hand do not say. */
  lastRun?: (machineCode: string, at: number) => string | undefined;
};

/** The plan's context for one press: the die mapping, and what the press was
 *  last running before an order's window opened, from its own records. */
function pressContext(
  records: ReadonlyArray<ProductionRecord>,
  machineCode: string,
  ctx: PlanContext,
): ScheduleContext {
  const mine = machineCode.trim().toUpperCase();
  const fromRecords = lastPartBefore(records.filter((r) => r.machineCode.trim().toUpperCase() === mine));
  return {
    dieOf: ctx.dieOf,
    partBefore: ctx.partBefore ?? ((at) => fromRecords(at) ?? ctx.lastRun?.(machineCode, at)),
  };
}

/**
 * The plan's context for a shift's plan of record: the press's history
 * before the shift only. What it ran once the shift began is not what was
 * on it when the plan was made — an order started early would read as
 * "already on its die" and lose the change that put the die on.
 */
function contextBeforeShift(
  history: ReadonlyArray<ProductionRecord>,
  machineCode: string,
  shiftId: string,
  ctx: PlanContext,
): ScheduleContext {
  const opens = shiftBounds(shiftId)?.start.getTime() ?? Infinity;
  const lastRun = ctx.lastRun;
  return pressContext(history.filter((r) => r.shiftId !== shiftId), machineCode, {
    ...ctx,
    lastRun: lastRun ? (code, at) => lastRun(code, Math.min(at, opens)) : undefined,
  });
}
import { SLOT_MINUTES, shiftBounds } from './shifts';
import { setupStandardHours } from './standards';
import { wholePieces } from './targets';

const SLOT_HOURS = SLOT_MINUTES / 60;

export interface KpiAttainment {
  /** Good pieces allowed into the comparison numerator. */
  actual: number;
  /** Scheduled/target pieces in the comparison denominator. */
  expected: number;
  pct: number | null;
  /** Tuples with a usable comparison value. */
  covered: number;
  /** Tuples that should have had a comparison value. */
  total: number;
  /** Standard hours asked for and earned (pieces × standard hours per
   *  piece) — what `pct` is the ratio of once the lines carry them
   *  (`withStandardHours`). Absent when no line does: `pct` is then the
   *  ratio of the pieces. */
  plannedHrs?: number;
  creditedHrs?: number;
}

/**
 * Where a period's Schedule Adherence comes from. Last 24h plans live from
 * Planning.csv; a wider period reads the plan each shift saved when it was
 * signed off (`savedScheduleTuples`), because Planning.csv is overwritten on
 * every export and no longer holds last week's plan.
 */
export type KpiComparisonMode = 'schedule' | 'saved';

export function kpiComparisonMode(period: string): KpiComparisonMode {
  return period === 'last3' ? 'schedule' : 'saved';
}

export function kpiComparisonLabel(_mode: KpiComparisonMode): 'Schedule Adherence' {
  return 'Schedule Adherence';
}

function result(
  actual: number,
  expected: number,
  covered: number,
  total: number,
  hours: { planned: number; credited: number } | null = null,
): KpiAttainment {
  const num = hours ? hours.credited : actual;
  const den = hours ? hours.planned : expected;
  return {
    actual,
    expected,
    pct: den > 0 ? Math.round((num / den) * 100) : null,
    covered,
    total,
    ...(hours ? { plannedHrs: hours.planned, creditedHrs: hours.credited } : {}),
  };
}


// Legacy VSPLAN sign-off snapshot. The KPI page plans through scheduleTuplesForShift.
/**
 * Hours of one shift the plan was never going to be running in.
 *
 *   - Each changeover the shift recorded earns its STANDARD allowance — a die
 *     change 4 h, a colour or insert change 30 min — not the time it actually
 *     took. Standard, so a die change that dragged to six hours shows up as
 *     missed output instead of quietly lowering the bar it is judged against.
 *   - Break/Relief (M) is deducted at its actual length. It is a scheduled break, there is
 *     no site standard for it in the data, and a shift cannot be asked to
 *     produce through one.
 *
 * Capped at the hours the press spent NOT running: it cannot have lost more
 * than that, whatever the allowance adds up to. That cap is also what keeps a
 * pair of co-running orders — one die change written on both their rows, which
 * counts as two changeovers — from deducting eight hours from an eight-hour
 * shift.
 *
 * Everything here is counted in DISTINCT SLOTS. Co-running orders (one die
 * making two or three parts at once) mirror the same statuses onto the same
 * half-hours, and a half-hour the press spent changing over is one half-hour
 * however many order rows say so.
 */
function unavailableHoursForShift(records: ReadonlyArray<ProductionRecord>): number {
  const flat = [...records];
  const std = setupStandardHours(countSetupEvents(flat));
  const stdSetupHrs = std.dieStdHrs + std.colorStdHrs + std.insertStdHrs;
  const smoko = new Set<number>();
  const filled = new Set<number>();
  const running = new Set<number>();
  for (const r of flat) {
    if (!r.statusCode) continue;
    filled.add(r.slotIndex);
    if (r.statusCode === 'M') smoko.add(r.slotIndex);
    if (r.statusCode === 'R') running.add(r.slotIndex);
  }
  const notRunning = Math.max(0, filled.size - running.size) * SLOT_HOURS;
  return Math.min(stdSetupHrs + smoko.size * SLOT_HOURS, notRunning);
}

/**
 * True schedule adherence for one machine-shift.
 *
 * The bar is the floor's own formula — **Shift Planned Runtime ×
 * JobOper_ProdStandard** — worked out by `plannedRuntimeForShift` from the
 * hours this shift actually had to run in: elapsed, less the standard
 * changeover allowance and smoko, and shared out between the planned orders so
 * the plan can never ask one press for more hours than the shift holds.
 *
 * It used to be each order's whole Start–Due overlap with the shift at rate,
 * with no deduction at all. On a press carrying three overlapping planned
 * windows and a die change that was a bar two or three times what anybody could
 * have made, and the page read single-digit adherence on shifts that had run
 * their plan.
 *
 * Each scheduled order is still judged independently and capped at 100%, so
 * over-producing Job A cannot compensate for missing Job B. Unscheduled output
 * never enters the numerator.
 */
export function scheduleAdherenceForShift(
  records: ReadonlyArray<ProductionRecord>,
  orders: ReadonlyArray<PlanningOrder>,
  machineCode: string,
  shiftId: string,
  asOf: Date = new Date(),
  ctx: PlanContext = {},
): KpiAttainment {
  const onShift = records.filter((record) => record.shiftId === shiftId);
  const planned = plannedRuntimeForShift(
    shiftId,
    orders,
    machineCode,
    asOf,
    unavailableHoursForShift(onShift),
    pressContext(records, machineCode, ctx),
  );
  const expectedByJob = new Map<string, number>();
  for (const run of planned.runs) {
    if (run.pieces <= 0) continue;
    const job = run.order.jobNumber.trim().toUpperCase();
    if (!job) continue;
    expectedByJob.set(job, (expectedByJob.get(job) ?? 0) + run.pieces);
  }

  let actual = 0;
  let expected = 0;
  let covered = 0;
  for (const [job, want] of expectedByJob) {
    const matching = onShift.filter(
      (record) => record.jobNumber.trim().toUpperCase() === job,
    );
    const good = aggregate([...matching]).output;
    actual += Math.min(good, want);
    expected += want;
    if (matching.length) covered++;
  }
  return result(actual, expected, covered, expectedByJob.size);
}


/**
 * One Machine + Shift + Job line of a KPI comparison. Every figure the page
 * shows for a plan — the "/plan" beside Output and the percentage — is a sum
 * of these, so a machine, a shift, an order and a category can never be
 * judged by different rules.
 *
 *   - `schedule`     planned in Planning.csv for this press and shift.
 *   - `shiftTarget`  run, but its order has left Planning.csv (Epicor drops a
 *                    finished job), so the ShiftTarget saved when it ran is
 *                    the only record of what it was asked for.
 *   - `unscheduled`  run, while Planning.csv has the order somewhere else —
 *                    another press or another shift. Not part of the plan,
 *                    so it is neither credited nor asked for.
 *   - `saved`        a whole machine-shift, from the plan its sign-off saved
 *                    (ScheduleAttain / SchedulePlan). `jobNumber` is blank:
 *                    the plan is the press's, not one order's.
 */
export type AttainmentSource = 'schedule' | 'shiftTarget' | 'unscheduled' | 'saved';

export interface AttainmentTuple {
  machineCode: string;
  shiftId: string;
  jobNumber: string;
  /** Pieces asked for. null = this line should carry a plan and none is known
   *  (no ShiftTarget saved, no rate in Planning.csv). */
  planned: number | null;
  /** Good made (signed-off records only — the caller's filter). */
  good: number;
  /** Good allowed into the numerator: capped at the plan when adherence is
   *  capped, 0 when there is no plan to credit it against. */
  credited: number;
  source: AttainmentSource;
  /** `saved` lines only: the order that made most of the shift's Good. A
   *  shift's plan cannot be split between its orders after the fact, so this
   *  is the order whose part category the whole line is counted under. */
  leadJob?: string;
  /** The press booked something in the shift and nobody has signed it off.
   *  Its plan counts and nothing is credited until it is signed: only signed
   *  output counts on the KPI page, and a shift left unsigned must not take
   *  its plan out of the comparison with it. */
  unsigned?: boolean;
  /** Wider periods: a machine-shift with no signed production at all, one
   *  line for the press (`idleShiftTuples`). */
  idle?: boolean;
  /** Standard hours the plan asked for: planned × standard hours per piece
   *  (`withStandardHours`). Pieces of different parts cannot be added —
   *  2,000 clips and 60 chair shells are not 2,060 of anything — and their
   *  standard hours can, so this is what a press, a shift, a day and the
   *  floor are added up in. null = the part's rate is not known; absent =
   *  never worked out (the line is then compared in pieces). */
  plannedHrs?: number | null;
  /** Standard hours earned: plannedHrs × credited ÷ planned. */
  creditedHrs?: number;
  /** The press was the shift's standby (`withStandbyPress`): more presses
   *  were planned than there were operators to run them. Its plan is outside
   *  the comparison; what it made still counts, up to what the shift's other
   *  presses fell short by — `credited` / `creditedHrs` hold that share. */
  standby?: boolean;
}

/**
 * The comparison over a set of lines: Σ earned standard hours ÷ Σ planned
 * standard hours, once the lines carry hours (`withStandardHours`); Σ credited
 * ÷ Σ planned pieces for lines that never had them worked out. Unscheduled
 * lines are outside it on both sides; a line with no known plan — or, in
 * hours, no known rate — counts against coverage, not against the percentage.
 */
export function attainmentOfTuples(tuples: ReadonlyArray<AttainmentTuple>): KpiAttainment {
  const inHours = tuples.some((tuple) => tuple.source !== 'unscheduled' && tuple.plannedHrs !== undefined);
  let actual = 0;
  let expected = 0;
  let covered = 0;
  let total = 0;
  let plannedHrs = 0;
  let creditedHrs = 0;
  for (const tuple of tuples) {
    if (tuple.source === 'unscheduled') continue;
    if (tuple.standby) {
      // Not judged: no plan to hold it to. What it earned in place of a
      // press that fell short is in the numerator all the same.
      actual += tuple.credited;
      creditedHrs += tuple.creditedHrs ?? 0;
      continue;
    }
    total++;
    if (tuple.planned == null) continue;
    if (inHours && tuple.plannedHrs == null) continue;
    covered++;
    actual += tuple.credited;
    expected += tuple.planned;
    plannedHrs += tuple.plannedHrs ?? 0;
    creditedHrs += tuple.creditedHrs ?? 0;
  }
  return result(actual, expected, covered, total, inHours ? { planned: plannedHrs, credited: creditedHrs } : null);
}

/**
 * The lines with their standard hours: planned × the part's standard hours
 * per piece (JobOper_ProdStandard), earned in the proportion the pieces were
 * credited. `hoursPerPiece` answers for a line's order on its press — null
 * when nobody knows the rate, and the line then counts against coverage.
 *
 * A line for a whole press-shift (no order of its own: a plan saved at
 * sign-off) is priced at the order that made most of it and can never ask
 * for more hours than the shift has. `shares`: the lines are equal shares of
 * 100, not pieces (see `savedScheduleTuples`), and stay as they are.
 */
export function withStandardHours(
  lines: ReadonlyArray<AttainmentTuple>,
  hoursPerPiece: (line: AttainmentTuple) => number | null | undefined,
  shares = false,
): AttainmentTuple[] {
  return lines.map((line) => {
    if (line.source === 'unscheduled' || line.plannedHrs !== undefined) return line;
    if (line.planned == null) return { ...line, plannedHrs: null, creditedHrs: 0 };
    if (shares) return { ...line, plannedHrs: line.planned, creditedHrs: line.credited };
    if (line.planned === 0) return { ...line, plannedHrs: 0, creditedHrs: 0 };
    const rate = hoursPerPiece(line);
    if (!(rate != null && Number.isFinite(rate) && rate > 0)) return { ...line, plannedHrs: null, creditedHrs: 0 };
    let hours = line.planned * rate;
    if (!line.jobNumber) {
      const bounds = shiftBounds(line.shiftId);
      if (bounds) hours = Math.min(hours, (bounds.end.getTime() - bounds.start.getTime()) / 3_600_000);
    }
    return { ...line, plannedHrs: hours, creditedHrs: (hours * line.credited) / line.planned };
  });
}

/**
 * The standby press of each shift, taken out of the plan.
 *
 * Planning loads one press more than the shift has people for, so that a
 * crew whose press or material fails has somewhere to go. That press is
 * contingency, not commitment: a shift of four operators cannot run five
 * presses, and holding it to five caps a perfect shift at 80 %.
 *
 * Per shift (a date and a shift, the whole floor): when more presses carry
 * a plan than the shift had people to run them, ONE press is the standby —
 * never more: planning loads one, and a shift two people short is short.
 * `operatorsOn` says how many people that is, given the presses the shift
 * had a plan for: somebody on a press with no plan is not free for one that
 * has (core/crew `pressCrewsByShift`). Each press still awaiting
 * sign-off adds one, its operator not being on record yet. Nobody marks
 * which press is the standby, so it is the one that earned least: normally
 * the one never started; where a crew moved over mid-shift, the one it left
 * or the one it went to, whichever made less.
 *
 * A press that runs unattended (`unattendedOn`: the small presses, and the
 * ones a supervisor alone had running that shift) needs nobody: it is not
 * one of the presses set against the people, and never the standby. Its
 * plan always counts.
 *
 * The standby's plan leaves the comparison. What it made stays earned, up
 * to what the other presses of the shift fell short by — the output that
 * replaced theirs — so the shift can reach 100 % and never pass it. A shift
 * nobody has signed yet (no operator on record) is left as it is.
 */
export function withStandbyPress(
  lines: ReadonlyArray<AttainmentTuple>,
  operatorsOn: (shiftId: string, plannedPresses: ReadonlySet<string>) => number,
  unattendedOn: (shiftId: string) => ReadonlySet<string> = () => new Set(),
): AttainmentTuple[] {
  const inHours = lines.some((line) => line.source !== 'unscheduled' && line.plannedHrs !== undefined);
  const plan = (line: AttainmentTuple): number => (inHours ? line.plannedHrs ?? 0 : line.planned ?? 0);
  const earned = (line: AttainmentTuple): number => (inHours ? line.creditedHrs ?? 0 : line.credited);
  const pressKey = (line: AttainmentTuple): string => line.machineCode.trim().toUpperCase();

  interface Press {
    key: string; planned: boolean; plan: number; earned: number; good: number; unsigned: boolean;
    /** Every line of it is unsigned: nothing of it is signed, so nobody on it is in the crews. */
    allUnsigned: boolean;
    /** A line of it has no known plan or rate: what it earned is not known. */
    unknown: boolean;
  }
  const byShift = new Map<string, Map<string, Press>>();
  for (const line of lines) {
    if (line.source === 'unscheduled') continue;
    let presses = byShift.get(line.shiftId);
    if (!presses) byShift.set(line.shiftId, (presses = new Map()));
    const key = pressKey(line);
    let press = presses.get(key);
    if (!press) presses.set(key, (press = { key, planned: false, plan: 0, earned: 0, good: 0, unsigned: false, allUnsigned: true, unknown: false }));
    // A plan whose rate nobody knows is a plan all the same.
    if ((line.planned ?? 0) > 0 || line.planned == null) press.planned = true;
    press.plan += plan(line);
    press.earned += earned(line);
    press.good += line.good;
    if (line.unsigned) press.unsigned = true;
    else press.allUnsigned = false;
    if (line.planned == null || (inHours && line.plannedHrs == null)) press.unknown = true;
  }

  /** Shift → its standby press and the share of that press's earnings kept. */
  const standby = new Map<string, { key: string; share: number }>();
  for (const [shiftId, presses] of byShift) {
    const planned = [...presses.values()].filter((press) => press.planned);
    const nobodyAt = unattendedOn(shiftId);
    const attended = planned.filter((press) => !nobodyAt.has(press.key));
    const operators = operatorsOn(shiftId, new Set(attended.map((press) => press.key)));
    if (operators < 1) continue;
    // A press with nothing signed was run by somebody the signed sheets do
    // not name. One with a signed order beside an unsigned one has its
    // operator in `operators` already.
    const crewed = operators + attended.filter((press) => press.allUnsigned).length;
    if (attended.length <= crewed) continue;
    const [spare] = attended
      // Not a press that ran on a plan nobody can price: its place in the
      // order is not known.
      .filter((press) => !press.unsigned && !(press.unknown && press.good > 0))
      .sort((a, b) => a.earned - b.earned || a.good - b.good || a.plan - b.plan || a.key.localeCompare(b.key));
    if (!spare) continue;
    const shortfall = planned.reduce((sum, press) => (press === spare ? sum : sum + Math.max(0, press.plan - press.earned)), 0);
    standby.set(shiftId, { key: spare.key, share: spare.earned > 0 ? Math.min(1, shortfall / spare.earned) : 0 });
  }
  if (!standby.size) return [...lines];

  return lines.map((line) => {
    const spare = standby.get(line.shiftId);
    if (!spare || line.source === 'unscheduled' || pressKey(line) !== spare.key) return line;
    return {
      ...line,
      standby: true,
      credited: Math.round(line.credited * spare.share),
      ...(line.creditedHrs !== undefined ? { creditedHrs: line.creditedHrs * spare.share } : {}),
    };
  });
}

const jobKey = (job: string): string => job.trim().toUpperCase();

/**
 * ShiftTarget lines: one per Machine + Shift + Job in the records.
 *
 * ShiftTarget is a tuple-level snapshot but may be present on more than
 * one slot in legacy data. Group by Machine + Shift + Job, prefer slot 0,
 * and count both the target and Good exactly once. A line without a valid
 * target carries planned: null and is reported through coverage. Zero is
 * an explicit target, not a missing value. `capPerJob` caps each line at its
 * target; without it over-production is kept.
 */
export function targetTuplesForRecords(
  records: ReadonlyArray<ProductionRecord>,
  capPerJob = false,
): AttainmentTuple[] {
  const groups = new Map<string, ProductionRecord[]>();
  for (const record of records) {
    const machine = record.machineCode.trim().toUpperCase();
    const job = jobKey(record.jobNumber);
    if (!machine || !record.shiftId || !job || job.startsWith('DC_')) continue;
    const key = `${machine}|${record.shiftId}|${job}`;
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }

  const out: AttainmentTuple[] = [];
  for (const group of groups.values()) {
    const canonical = group.find((record) => record.slotIndex === 0);
    const targetRecord =
      canonical && Number.isFinite(canonical.shiftTarget) && (canonical.shiftTarget ?? -1) >= 0
        ? canonical
        : group.find(
            (record) =>
              Number.isFinite(record.shiftTarget) && (record.shiftTarget ?? -1) >= 0,
          );
    const good = aggregate(group).output;
    const target = targetRecord ? targetRecord.shiftTarget! : null;
    out.push({
      machineCode: group[0].machineCode.trim(),
      shiftId: group[0].shiftId,
      jobNumber: group[0].jobNumber.trim(),
      planned: target,
      good,
      credited: target == null ? 0 : capPerJob ? Math.min(good, target) : good,
      source: 'shiftTarget',
    });
  }
  return out;
}

/** Vs Target over a set of records: Σ Good ÷ Σ ShiftTarget, capped per line
 *  when `capPerJob`. */
export function targetAttainmentForRecords(
  records: ReadonlyArray<ProductionRecord>,
  capPerJob = false,
): KpiAttainment {
  return attainmentOfTuples(targetTuplesForRecords(records, capPerJob));
}

/**
 * Schedule Adherence lines for one machine-shift, planned from Planning.csv.
 *
 * The plan is what Planning.csv put on this press in this shift — whether or
 * not anybody came to run it. That is the whole point: a press planned for
 * the afternoon that stood idle for want of a crew has no production records
 * and so no ShiftTarget, and a plan read off the records left it out of the
 * denominator altogether. The floor read 96% on a day an entire press's
 * schedule was missed.
 *
 *   planned  = the order's share of the shift's planned runtime ×
 *              JobOper_ProdStandard (`plannedRuntimeForShift`), only in the
 *              shifts its "no of shift" says the press is crewed for, and never
 *              more than is left of the order's quantity after the shifts
 *              before this one were asked for theirs — Epicor's Start–Due
 *              window carries the setup time as well, so hours × rate alone
 *              asks for more pieces than the order holds.
 *   credited = min(Good, planned) per order, so over-producing one order
 *              cannot hide missing another.
 *
 * Output of an order Planning.csv still holds but not here is `unscheduled`;
 * output of an order it no longer holds at all falls back to that line's saved
 * ShiftTarget (see AttainmentSource). `unsigned` marks every line of a shift
 * the caller knows has unsigned records and no signed ones: still planned,
 * nothing credited, and labelled so a press waiting for its supervisor does
 * not read as one that never ran.
 *
 * Records are this machine's signed-off records; lines for other shifts are
 * ignored.
 */
export function scheduleTuplesForShift(
  records: ReadonlyArray<ProductionRecord>,
  orders: ReadonlyArray<PlanningOrder>,
  machineCode: string,
  shiftId: string,
  asOf: Date = new Date(),
  unsigned = false,
  ctx: PlanContext = {},
): AttainmentTuple[] {
  const bounds = shiftBounds(shiftId);
  if (!bounds || asOf <= bounds.start) return [];
  const onShift = records.filter((record) => record.shiftId === shiftId);
  const press = pressContext(records, machineCode, ctx);
  const planned = plannedRuntimeForShift(
    shiftId,
    orders,
    machineCode,
    asOf,
    unavailableHoursForShift(onShift),
    press,
  );

  const plan = new Map<string, { jobNumber: string; pieces: number | null }>();
  for (const run of planned.runs) {
    const key = jobKey(run.order.jobNumber);
    if (!key) continue;
    // What is left of the order once the shifts before this one have had
    // their share at the same rate: an order is never asked for more pieces
    // than it holds, however its window is spread across shifts.
    const quantity = run.order.orderQty > 0
      ? run.order.orderQty
      : run.order.jobRequired > 0 ? run.order.jobRequired : Infinity;
    // run.order is the order as it runs, after the press's die changes.
    const askedBefore = wholePieces(crewedWindowHoursBefore(run.order, bounds.start) / run.order.qtyPerHr);
    const pieces = Math.min(run.pieces, Math.max(0, quantity - askedBefore));
    const prior = plan.get(key);
    plan.set(key, {
      jobNumber: prior?.jobNumber ?? run.order.jobNumber.trim(),
      pieces: (prior?.pieces ?? 0) + pieces,
    });
  }
  // Planned here with no rate: still planned, but nobody can say for how
  // many pieces — a gap in coverage, not a zero.
  for (const order of plannedOrdersForShift(orders, machineCode, shiftId)) {
    const key = jobKey(order.jobNumber);
    if (key && !(order.qtyPerHr > 0) && !plan.has(key)) {
      plan.set(key, { jobNumber: order.jobNumber.trim(), pieces: null });
    }
  }

  const machine = machineCode.trim();

  const ran = new Map<string, ProductionRecord[]>();
  for (const record of onShift) {
    const key = jobKey(record.jobNumber);
    if (!key || key.startsWith('DC_')) continue;
    const group = ran.get(key) ?? [];
    group.push(record);
    ran.set(key, group);
  }
  const known = new Set(orders.filter((order) => !order.isDieChange).map((order) => jobKey(order.jobNumber)));

  const out: AttainmentTuple[] = [];
  for (const [key, { jobNumber, pieces }] of plan) {
    const good = aggregate(ran.get(key) ?? []).output;
    // A planned line nobody got to is a planned line with nothing made — the
    // miss this comparison exists to show. Only a line that asked for nothing
    // and made nothing says nothing, and is left out.
    if (pieces === 0 && good === 0) continue;
    out.push({
      machineCode: machine,
      shiftId,
      jobNumber,
      planned: pieces,
      good,
      credited: pieces == null ? 0 : Math.min(good, pieces),
      source: 'schedule',
    });
  }
  for (const [key, group] of ran) {
    if (plan.has(key)) continue;
    if (known.has(key)) {
      out.push({
        machineCode: machine,
        shiftId,
        jobNumber: group[0].jobNumber.trim(),
        planned: 0,
        good: aggregate(group).output,
        credited: 0,
        source: 'unscheduled',
      });
    } else {
      out.push(...targetTuplesForRecords(group, true));
    }
  }
  return unsigned ? out.map((line) => ({ ...line, unsigned: true })) : out;
}

/**
 * The machine-shift's Schedule Adherence as its sign-off saves it to
 * PMD_Production.ScheduleAttain (%) and SchedulePlan (pieces).
 *
 * Planning.csv is overwritten on every export, so last week's plan is gone by
 * the time anybody asks for last week's adherence. Sign-off is the last moment
 * the plan for the shift is still on hand: this is the Last 24h figure for the
 * press and shift — the same `scheduleTuplesForShift` lines — frozen then.
 *
 * Both numbers are kept because a percentage alone cannot be added up: a 95%
 * shift asked for 20 pieces and a 60% shift asked for 5,000 are not 77.5%
 * together. Credited = ScheduleAttain × SchedulePlan, and a period is
 * Σ credited ÷ Σ plan — the Last 24h formula over more shifts.
 *
 *   - `records` are the shift's signed rows as sign-off will leave them; only
 *     signed output is credited, as on the KPI page.
 *   - The shift is judged whole, up to its end, even when it is signed before
 *     the end: a press that stops early has stopped against the full plan.
 *   - `plan` 0 with `pct` null: nothing was planned on the press in the shift.
 *     There is nothing to adhere to, which is not the same as 0%.
 *   - `fromPlanning` false when Planning.csv no longer has the shift at all
 *     (every order dropped by Epicor). Whatever was saved before is the
 *     better record then, and `snapshotToSave` keeps it.
 *   - `complete` false when a planned order has no rate, or a run order no
 *     saved ShiftTarget, so a quantity is unknown — the KPI page shows "—"
 *     for such a shift, and a guess saved now would outlive the gap.
 */
export interface ScheduleSnapshot {
  /** % to two decimals, so Σ credited rebuilt from it is within 0.005% of a
   *  piece per piece planned. */
  pct: number | null;
  plan: number;
  fromPlanning: boolean;
  complete: boolean;
}

export function scheduleSnapshotForShift(
  records: ReadonlyArray<ProductionRecord>,
  orders: ReadonlyArray<PlanningOrder>,
  machineCode: string,
  shiftId: string,
  asOf: Date = new Date(),
  ctx: PlanContext = {},
): ScheduleSnapshot | null {
  const bounds = shiftBounds(shiftId);
  if (!bounds) return null;
  const judgedAt = new Date(Math.max(asOf.getTime(), bounds.end.getTime()));
  const lines = scheduleTuplesForShift(records, orders, machineCode, shiftId, judgedAt, false, ctx);
  const a = attainmentOfTuples(lines);
  return {
    pct: a.expected > 0 ? Math.round((a.actual / a.expected) * 10_000) / 100 : null,
    plan: a.expected,
    fromPlanning: lines.some((line) => line.source === 'schedule'),
    complete: a.covered === a.total,
  };
}

/**
 * What a sign-off writes: the snapshot just worked out, unless Planning.csv
 * has forgotten the shift and an earlier sign-off saved its plan — then that
 * one again. null writes nothing.
 */
export function snapshotToSave(
  snap: ScheduleSnapshot | null,
  prior: SavedSnapshot | null,
): { pct: number | null; plan: number } | null {
  if (!snap) return null;
  if (!snap.fromPlanning && prior?.plan != null) return { pct: prior.pct, plan: prior.plan };
  return snap.complete ? { pct: snap.pct, plan: snap.plan } : null;
}

export interface SavedSnapshot {
  pct: number | null;
  /** null on a tenant without the SchedulePlan column. */
  plan: number | null;
}

/**
 * The snapshot a machine-shift carries. Each sign-off writes the whole
 * shift's figure onto the orders it signs, so a shift whose orders were
 * signed at different times holds several; the last one saw the most of the
 * shift signed and is the answer. Signed together (or no Signoff time to
 * tell them apart), the one crediting most is the later picture.
 */
export function savedScheduleSnapshot(records: ReadonlyArray<ProductionRecord>): SavedSnapshot | null {
  let best: SavedSnapshot | null = null;
  let bestAt = -Infinity;
  let bestCredit = -Infinity;
  for (const r of records) {
    if (r.slotIndex !== 0) continue;
    const pct = r.scheduleAttain != null && r.scheduleAttain >= 0 ? r.scheduleAttain : null;
    const plan = r.schedulePlan != null && r.schedulePlan >= 0 ? r.schedulePlan : null;
    if (pct == null && plan == null) continue;
    const parsed = Date.parse(r.lockedAt);
    const at = Number.isFinite(parsed) ? parsed : 0;
    const credit = (pct ?? 0) * (plan ?? 1);
    if (at > bestAt || (at === bestAt && credit > bestCredit)) {
      best = { pct, plan };
      bestAt = at;
      bestCredit = credit;
    }
  }
  return best;
}

/** True when some shift in the records saved its % but not its plan — the
 *  SchedulePlan column was not there yet when it was signed. */
export function savedPlanMissing(records: ReadonlyArray<ProductionRecord>): boolean {
  for (const group of machineShifts(records).values()) {
    const snap = savedScheduleSnapshot(group);
    if (snap && snap.plan == null && snap.pct != null) return true;
  }
  return false;
}

function machineShifts(records: ReadonlyArray<ProductionRecord>): Map<string, ProductionRecord[]> {
  const out = new Map<string, ProductionRecord[]>();
  for (const r of records) {
    const machine = r.machineCode.trim().toUpperCase();
    if (!machine || !r.shiftId) continue;
    const key = `${machine}|${r.shiftId}`;
    const group = out.get(key) ?? [];
    group.push(r);
    out.set(key, group);
  }
  return out;
}

/** The order that made most of the shift's Good; the first order when none
 *  made any. */
function leadJobOf(group: ReadonlyArray<ProductionRecord>): string {
  const byJob = new Map<string, ProductionRecord[]>();
  for (const r of group) {
    const job = r.jobNumber.trim();
    if (!job || jobKey(job).startsWith('DC_')) continue;
    const arr = byJob.get(job) ?? [];
    arr.push(r);
    byJob.set(job, arr);
  }
  let lead = '';
  let most = -1;
  for (const [job, recs] of byJob) {
    const good = aggregate(recs).output;
    if (good > most) {
      lead = job;
      most = good;
    }
  }
  return lead;
}

/**
 * Schedule Adherence lines for a period wider than the last 24 h, one per
 * machine-shift, from the plans sign-off saved (`scheduleSnapshotForShift`).
 *
 * A shift with no snapshot — signed before the columns existed, or with an
 * order Planning.csv could not price — falls back to the rule Last 24h uses
 * for an order Epicor has dropped: the ShiftTarget saved when it ran, capped
 * per order.
 *
 * `equalWeight` is for the time before SchedulePlan exists: with only a
 * percentage per shift there is nothing to weight by, so every machine-shift
 * becomes one line of 100 asked and its % credited — Σ credited ÷ Σ asked is
 * then the plain mean of the shifts. It has to be all or nothing over
 * everything summed together (`savedPlanMissing`), or pieces and shares
 * would be added to each other.
 *
 * Shifts that ran nothing are not here: they have no row to have saved a plan
 * on. A press planned for a shift and left idle shows in Last 24h, and drops
 * out of a wider period.
 */
export function savedScheduleTuples(
  records: ReadonlyArray<ProductionRecord>,
  equalWeight = false,
): AttainmentTuple[] {
  const out: AttainmentTuple[] = [];
  for (const group of machineShifts(records).values()) {
    const machineCode = group[0].machineCode.trim();
    const shiftId = group[0].shiftId;
    const good = aggregate(group.filter((r) => !jobKey(r.jobNumber).startsWith('DC_'))).output;
    const line = (planned: number | null, credited: number, source: AttainmentSource = 'saved'): AttainmentTuple => ({
      machineCode, shiftId, jobNumber: '', planned, good, credited, source, leadJob: leadJobOf(group),
    });
    const snap = savedScheduleSnapshot(group);
    if (snap && snap.plan != null) {
      if (snap.plan === 0) {
        if (good > 0) out.push(line(0, 0, 'unscheduled'));
        continue;
      }
      if (snap.pct == null) out.push(line(null, 0));
      else if (equalWeight) out.push(line(100, snap.pct));
      else out.push(line(snap.plan, Math.round((snap.pct * snap.plan) / 100)));
      continue;
    }
    if (snap && snap.pct != null) {
      // % without its plan: only meaningful as an equal share.
      out.push(equalWeight ? line(100, snap.pct) : line(null, 0));
      continue;
    }
    const fallback = targetTuplesForRecords(group, true);
    if (!equalWeight) {
      out.push(...fallback);
      continue;
    }
    const a = attainmentOfTuples(fallback);
    if (a.total === 0) continue;
    if (a.covered < a.total) out.push(line(null, 0, 'shiftTarget'));
    else if (a.expected > 0) out.push(line(100, (a.actual / a.expected) * 100, 'shiftTarget'));
  }
  return out;
}

/**
 * The orders behind one signed machine-shift with no kept plan, for a list of
 * what was planned: each order's ShiftTarget as saved when it ran, and what
 * the shift's saved plan (SchedulePlan) asked for on top of them — orders
 * planned and never run left no row to name them.
 */
export function savedPlanLines(records: ReadonlyArray<ProductionRecord>): AttainmentTuple[] {
  if (savedScheduleSnapshot(records)?.plan === 0) return [];
  const whole = savedScheduleTuples(records).filter((l) => l.source !== 'unscheduled');
  const orders = targetTuplesForRecords(records, true).filter((l) => (l.planned ?? 0) > 0);
  if (!orders.length) return whole;
  const total = whole.length && whole.every((l) => l.source === 'saved') ? whole[0] : null;
  const rest = (total?.planned ?? 0) - orders.reduce((sum, l) => sum + (l.planned ?? 0), 0);
  return total && rest > 0 ? [...orders, { ...total, leadJob: '', planned: rest }] : orders;
}

/**
 * PMD_ShiftPlan: the plan of record of one press in one shift — what the
 * shift is judged by.
 *
 * Planning.csv is the plan as Epicor sees it at the export, and every export
 * redraws the past: an order under way is put to start at the export's
 * "now", a finished one is dropped. Judged by the file as it stands later, a
 * shift that ran its plan reads as unplanned — 1600T's SFM507844 lost all
 * three shifts of 26 Oct when the 27 Oct export moved it to 07:00 that
 * morning. So the plan of every press, run or not, is kept while it is still
 * the plan: an hour before the shift starts (`keepShiftPlans`, from any
 * device that writes) and, failing that, at the shift's first sign-off.
 * While the shift runs, an export that asks for something else in what is
 * left of it rewrites the row from then on (`shiftPlanRevisions`); what the
 * shift was asked for before then never changes. Schedule Adherence reads it,
 * for Last 24h and wider periods alike; Planning.csv only for a press-shift
 * nobody kept.
 *
 * The plan is kept with the press's die changes given their time
 * (`pressRunsAfterDieChanges`, the Assembly board's rule), so the hours that
 * put a die on are not asked for pieces.
 */
export interface SavedShiftPlan {
  machineCode: string;
  shiftId: string;
  /** Pieces asked for over the whole shift. 0 = kept, and nothing was
   *  planned on the press — output there is outside the plan. */
  plan: number;
  /** The planned orders, most pieces first — the first is the order whose
   *  part category an idle press's line is counted under. `hours`: the hours
   *  of the shift the order was planned to run (absent on rows kept before
   *  it was recorded). */
  jobs: Array<{ jobNumber: string; partNumber: string; pieces: number; hours?: number }>;
  /** The plan across the shift — orders as they run and the die changes in
   *  front of them — for the Live Status schedule bar (absent on rows kept
   *  before it was recorded). */
  bar?: PlanBarItem[];
}

/**
 * `shiftPlanBar` with the press's own history for its first order's die
 * change, as `shiftPlanFor` keeps it: the bar of a shift not kept yet.
 */
export function shiftPlanBarFor(
  orders: ReadonlyArray<PlanningOrder>,
  machineCode: string,
  shiftId: string,
  ctx: PlanContext = {},
  history: ReadonlyArray<ProductionRecord> = [],
): PlanBarItem[] {
  const press = contextBeforeShift(history, machineCode, shiftId, ctx);
  return shiftPlanBar(orders, machineCode, shiftId, press);
}

/**
 * The plan Planning.csv asks of a press in a shift, judged to the end of the
 * shift, as PMD_ShiftPlan keeps it. `history` is the press's records before
 * the shift (any presses: filtered here), for what it was last running when
 * its first order opens. null when an order planned there has no rate — its
 * quantity unknown, so nothing is kept and the shift falls back to
 * Planning.csv.
 *
 * `standing` — which order each press was last running and what is left of
 * each order when the shift starts — makes it the plan as it stood at that
 * moment (`pressPlanFromShiftStart`): the order the press is on runs for as
 * long as what is left of it takes, and the orders behind it wait. Without
 * it the plan is Planning.csv's windows as they are.
 */
export function shiftPlanFor(
  planning: ReadonlyArray<PlanningOrder>,
  machineCode: string,
  shiftId: string,
  asOf: Date = new Date(),
  ctx: PlanContext = {},
  history: ReadonlyArray<ProductionRecord> = [],
  standing?: StandingAtShiftStart,
): SavedShiftPlan | null {
  const bounds = shiftBounds(shiftId);
  if (!bounds) return null;
  const orders = standing ? pressPlanFromShiftStart(planning, machineCode, shiftId, standing) : planning;
  const judgedAt = new Date(Math.max(asOf.getTime(), bounds.end.getTime()));
  const press = contextBeforeShift(history, machineCode, shiftId, ctx);
  const lines = scheduleTuplesForShift([], orders, machineCode, shiftId, judgedAt, false, press);
  if (lines.some((line) => line.planned == null)) return null;
  const hoursByJob = new Map<string, number>();
  for (const run of plannedRuntimeForShift(shiftId, orders, machineCode, judgedAt, 0, press).runs) {
    const key = jobKey(run.order.jobNumber);
    hoursByJob.set(key, (hoursByJob.get(key) ?? 0) + run.hours);
  }
  const partOf = (job: string): string =>
    orders.find((o) => jobKey(o.jobNumber) === jobKey(job))?.partNumber.trim() ?? '';
  const jobs = lines
    .filter((line) => (line.planned ?? 0) > 0)
    .map((line) => ({
      jobNumber: line.jobNumber,
      partNumber: partOf(line.jobNumber),
      pieces: line.planned ?? 0,
      hours: Math.round((hoursByJob.get(jobKey(line.jobNumber)) ?? 0) * 100) / 100,
    }))
    .sort((a, b) => b.pieces - a.pieces);
  return {
    machineCode: machineCode.trim(),
    shiftId,
    plan: jobs.reduce((sum, job) => sum + job.pieces, 0),
    jobs,
    bar: shiftPlanBar(orders, machineCode, shiftId, press),
  };
}

/**
 * What keeping the plans of `shiftId` adds to PMD_ShiftPlan and takes out of
 * it, given the rows already kept for the shift.
 *
 *   - Every press without a row gets one — run or not, planned or not
 *     (plan 0) — unless an order planned on it has no rate.
 *   - A kept row is left as it is (replanning what is left of the shift is
 *     shiftPlanRevisions).
 *   - Two devices keeping at once can each write a row for the same press;
 *     the next keep removes the later one.
 *
 * `history` is the presses' production before the shift, and `standing`
 * where the presses stand when it starts (see shiftPlanFor).
 */
export function shiftPlanChanges<Row extends SavedShiftPlan>(
  machineCodes: ReadonlyArray<string>,
  saved: ReadonlyArray<Row>,
  orders: ReadonlyArray<PlanningOrder>,
  shiftId: string,
  asOf: Date = new Date(),
  ctx: PlanContext = {},
  history: ReadonlyArray<ProductionRecord> = [],
  standing?: StandingAtShiftStart,
): { save: SavedShiftPlan[]; remove: Row[] } {
  const key = (code: string): string => code.trim().toUpperCase();
  const savedKeys = new Set<string>();
  const remove: Row[] = [];
  for (const row of saved) {
    if (savedKeys.has(key(row.machineCode))) remove.push(row);
    savedKeys.add(key(row.machineCode));
  }
  const save: SavedShiftPlan[] = [];
  for (const code of machineCodes) {
    if (savedKeys.has(key(code))) continue;
    const plan = shiftPlanFor(orders, code, shiftId, asOf, ctx, history, standing);
    if (plan) save.push(plan);
  }
  return { save, remove };
}

/**
 * How far a kept plan's remainder may drift from Planning.csv before the row
 * is rewritten: 2% of an order's pieces (and at least one piece). Every
 * 15-minute export moves the order under way to start at the export, so the
 * remainder never matches the file to the piece; drift inside this is that,
 * not a change of plan.
 */
export const REPLAN_TOLERANCE = 0.02;

/** Hours from `a` to `b` (ms), never negative. */
const spanHours = (a: number, b: number): number => Math.max(0, b - a) / 3_600_000;

/**
 * The share of an order's planned pieces in a plan that falls in [from, to):
 * by the order's runs on the plan's bar, or — a row kept without a bar, or an
 * order the bar does not draw — by the share of the shift.
 */
function shareBetween(plan: SavedShiftPlan, jobNumber: string, from: number, to: number): number {
  const bounds = shiftBounds(plan.shiftId);
  if (!bounds) return 0;
  const start = bounds.start.getTime();
  const end = bounds.end.getTime();
  const runs = (plan.bar ?? []).filter((b) => b.kind === 'run' && jobKey(b.jobNumber) === jobKey(jobNumber));
  let total = 0;
  let inside = 0;
  for (const run of runs) {
    const a = Math.max(start, new Date(run.start).getTime());
    const b = Math.min(end, new Date(run.end).getTime());
    total += spanHours(a, b);
    inside += spanHours(Math.max(a, from), Math.min(b, to));
  }
  if (total > 0) return inside / total;
  return spanHours(Math.max(start, from), Math.min(end, to)) / spanHours(start, end);
}

/** A plan's orders cut to [from, to): pieces and hours by job. */
function jobsBetween(
  plan: SavedShiftPlan,
  from: number,
  to: number,
): Map<string, { jobNumber: string; partNumber: string; pieces: number; hours?: number }> {
  const out = new Map<string, { jobNumber: string; partNumber: string; pieces: number; hours?: number }>();
  for (const job of plan.jobs) {
    const share = shareBetween(plan, job.jobNumber, from, to);
    const pieces = job.pieces * share;
    const hours = job.hours != null ? job.hours * share : undefined;
    const prev = out.get(jobKey(job.jobNumber));
    out.set(jobKey(job.jobNumber), {
      jobNumber: job.jobNumber,
      partNumber: job.partNumber,
      pieces: (prev?.pieces ?? 0) + pieces,
      ...(hours != null || prev?.hours != null ? { hours: (prev?.hours ?? 0) + (hours ?? 0) } : {}),
    });
  }
  return out;
}

/** Where a replan of `shiftId` at `at` cuts the shift: nothing before the
 *  shift's start, all of it after its end. */
function replanCut(shiftId: string, at: Date): { start: number; cut: number; end: number } | null {
  const bounds = shiftBounds(shiftId);
  if (!bounds) return null;
  const start = bounds.start.getTime();
  const end = bounds.end.getTime();
  return { start, cut: Math.min(end, Math.max(start, at.getTime())), end };
}

/**
 * Whether Planning.csv now asks for something else in what is left of a
 * kept shift — from `at` to its end (all of it, before the shift starts): an
 * order added or taken off the press, or an order's pieces moved by more
 * than REPLAN_TOLERANCE. What the shift was asked for before `at` is not
 * looked at: it is never rewritten.
 */
export function remainderChanged(kept: SavedShiftPlan, fresh: SavedShiftPlan, at: Date): boolean {
  const cut = replanCut(kept.shiftId, at);
  if (!cut || cut.cut >= cut.end) return false;
  const before = jobsBetween(kept, cut.cut, cut.end);
  const after = jobsBetween(fresh, cut.cut, cut.end);
  const asked = (jobs: typeof before): Map<string, number> =>
    new Map([...jobs].filter(([, j]) => j.pieces >= 0.5).map(([key, j]) => [key, j.pieces]));
  const a = asked(before);
  const b = asked(after);
  if (a.size !== b.size || [...a.keys()].some((key) => !b.has(key))) return true;
  return [...a].some(([key, pieces]) => {
    const other = b.get(key) ?? 0;
    return Math.abs(pieces - other) > Math.max(1, REPLAN_TOLERANCE * Math.max(pieces, other));
  });
}

/**
 * A kept plan replanned at `at`: what it asked for before `at` as it was
 * kept, and from `at` to the end of the shift what Planning.csv asks now.
 *
 * Every export redraws the shift — the order under way is put to start at
 * the export, and the orders behind it follow — so the file read mid-shift
 * holds none of the time the shift has already lost. The part of the shift
 * gone is therefore never replanned: a breakdown or a slow run stays
 * charged, and an order added, taken off or resized is asked for from the
 * moment it is known. Before the shift starts the whole of it is replanned.
 */
export function replannedShiftPlan(kept: SavedShiftPlan, fresh: SavedShiftPlan, at: Date): SavedShiftPlan {
  const cut = replanCut(kept.shiftId, at);
  if (!cut || cut.cut >= cut.end) return kept;
  if (cut.cut <= cut.start) return fresh;
  const past = jobsBetween(kept, cut.start, cut.cut);
  const ahead = jobsBetween(fresh, cut.cut, cut.end);
  const merged = new Map(past);
  for (const [key, job] of ahead) {
    const prev = merged.get(key);
    merged.set(key, {
      jobNumber: prev?.jobNumber ?? job.jobNumber,
      partNumber: job.partNumber || prev?.partNumber || '',
      pieces: (prev?.pieces ?? 0) + job.pieces,
      ...(job.hours != null || prev?.hours != null ? { hours: (prev?.hours ?? 0) + (job.hours ?? 0) } : {}),
    });
  }
  const jobs = [...merged.values()]
    .map((job) => ({
      jobNumber: job.jobNumber,
      partNumber: job.partNumber,
      pieces: Math.round(job.pieces),
      ...(job.hours != null ? { hours: Math.round(job.hours * 100) / 100 } : {}),
    }))
    .filter((job) => job.pieces > 0)
    .sort((a, b) => b.pieces - a.pieces);
  const clip = (items: ReadonlyArray<PlanBarItem>, from: number, to: number): PlanBarItem[] =>
    items.flatMap((item) => {
      const a = Math.max(from, new Date(item.start).getTime());
      const b = Math.min(to, new Date(item.end).getTime());
      return b > a ? [{ ...item, start: new Date(a).toISOString(), end: new Date(b).toISOString() }] : [];
    });
  const bar = kept.bar || fresh.bar
    ? [...clip(kept.bar ?? [], cut.start, cut.cut), ...clip(fresh.bar ?? [], cut.cut, cut.end)]
    : undefined;
  return {
    machineCode: kept.machineCode,
    shiftId: kept.shiftId,
    plan: jobs.reduce((sum, job) => sum + job.pieces, 0),
    jobs,
    ...(bar ? { bar } : {}),
  };
}

/**
 * What replanning `shiftId` at `at` does to PMD_ShiftPlan, given the rows
 * already kept for it: a row for every press with none (as shiftPlanChanges),
 * the later of two rows for one press removed, and a kept row rewritten
 * (`replannedShiftPlan`) where Planning.csv now asks for something else in
 * what is left of the shift (`remainderChanged`). A press whose plan cannot
 * be worked out now (an order with no rate) keeps its row as it is.
 */
export function shiftPlanRevisions<Row extends SavedShiftPlan>(
  machineCodes: ReadonlyArray<string>,
  saved: ReadonlyArray<Row>,
  orders: ReadonlyArray<PlanningOrder>,
  shiftId: string,
  at: Date,
  ctx: PlanContext = {},
  history: ReadonlyArray<ProductionRecord> = [],
  standing?: StandingAtShiftStart,
): { save: SavedShiftPlan[]; rewrite: Array<{ row: Row; plan: SavedShiftPlan }>; remove: Row[] } {
  const { save, remove } = shiftPlanChanges(machineCodes, saved, orders, shiftId, at, ctx, history, standing);
  const rewrite: Array<{ row: Row; plan: SavedShiftPlan }> = [];
  const known = new Set(machineCodes.map((code) => code.trim().toUpperCase()));
  for (const row of saved) {
    if (remove.includes(row) || !known.has(row.machineCode.trim().toUpperCase())) continue;
    const fresh = shiftPlanFor(orders, row.machineCode, shiftId, at, ctx, history, standing);
    if (!fresh || !remainderChanged(row, fresh, at)) continue;
    rewrite.push({ row, plan: replannedShiftPlan(row, fresh, at) });
  }
  return { save, rewrite, remove };
}

/**
 * The share of a kept plan the shift could still be asked for. The plan was
 * kept before the shift ran, over the whole shift; the hours the shift then
 * had to run in are its length less the standard changeover allowance and
 * smoko it booked — the rule Planning.csv's plan is judged by
 * (`plannedRuntimeForShift`). Scaled down only when the plan wants more
 * hours than that; a row kept without hours is taken as it is.
 */
function keptPlanShare(row: SavedShiftPlan, onShift: ReadonlyArray<ProductionRecord>): number {
  const bounds = shiftBounds(row.shiftId);
  if (!bounds || !row.jobs.length || row.jobs.some((job) => !(job.hours != null && job.hours >= 0))) return 1;
  const demand = row.jobs.reduce((sum, job) => sum + (job.hours ?? 0), 0);
  const span = (bounds.end.getTime() - bounds.start.getTime()) / 3_600_000;
  const runtime = Math.max(0, span - Math.min(span, unavailableHoursForShift(onShift)));
  return demand > runtime ? runtime / demand : 1;
}

/**
 * Plan lines of a machine-shift from its kept plan (PMD_ShiftPlan), order by
 * order: what each was asked for, what it made and what is credited —
 * min(Good, plan), as for Planning.csv's plan. Output on an order the kept
 * plan does not have is `unscheduled`: it was not the plan when the shift
 * was kept. `records` are signed records (any presses and shifts: filtered
 * here); none for a press that did not run.
 */
export function keptPlanTuples(
  row: SavedShiftPlan,
  records: ReadonlyArray<ProductionRecord> = [],
  unsigned = false,
): AttainmentTuple[] {
  const machine = row.machineCode.trim();
  const onShift = records.filter(
    (r) => r.shiftId === row.shiftId && r.machineCode.trim().toUpperCase() === machine.toUpperCase(),
  );
  const ran = new Map<string, ProductionRecord[]>();
  for (const r of onShift) {
    const key = jobKey(r.jobNumber);
    if (!key || key.startsWith('DC_')) continue;
    const group = ran.get(key) ?? [];
    group.push(r);
    ran.set(key, group);
  }
  const share = keptPlanShare(row, onShift);
  const out: AttainmentTuple[] = [];
  const line = (jobNumber: string, planned: number, good: number, source: AttainmentSource): AttainmentTuple => ({
    machineCode: machine, shiftId: row.shiftId, jobNumber, planned, good,
    credited: source === 'unscheduled' ? 0 : Math.min(good, planned), source,
  });
  if (!row.jobs.length) {
    // A total kept without its orders: the press's output against it as a
    // whole. Nothing planned: each order's output is outside the plan, and
    // is reported against that order.
    if (row.plan > 0) out.push(line('', row.plan, aggregate([...ran.values()].flat()).output, 'saved'));
    else {
      for (const group of ran.values()) {
        const good = aggregate(group).output;
        if (good > 0) out.push(line(group[0].jobNumber.trim(), 0, good, 'unscheduled'));
      }
    }
  } else {
    for (const job of row.jobs) {
      const pieces = share < 1 ? wholePieces(job.pieces * share) : job.pieces;
      const good = aggregate(ran.get(jobKey(job.jobNumber)) ?? []).output;
      if (pieces === 0 && good === 0) continue;
      out.push(line(job.jobNumber, pieces, good, 'saved'));
    }
    const planned = new Set(row.jobs.map((job) => jobKey(job.jobNumber)));
    for (const [key, group] of ran) {
      if (!planned.has(key)) out.push(line(group[0].jobNumber.trim(), 0, aggregate(group).output, 'unscheduled'));
    }
  }
  return unsigned ? out.map((l) => ({ ...l, unsigned: true })) : out;
}

/**
 * What a sign-off saves to PMD_Production.ScheduleAttain / SchedulePlan when
 * the press-shift has a kept plan: that plan, credited from the shift's
 * signed output — the figure the KPI page shows for it.
 */
export function keptPlanSnapshot(
  row: SavedShiftPlan,
  records: ReadonlyArray<ProductionRecord>,
): ScheduleSnapshot {
  const a = attainmentOfTuples(keptPlanTuples(row, records));
  return {
    pct: a.expected > 0 ? Math.round((a.actual / a.expected) * 10_000) / 100 : null,
    plan: a.expected,
    fromPlanning: true,
    complete: a.covered === a.total,
  };
}

/**
 * The lines of a wider period for the machine-shifts with a kept plan — the
 * same lines as Last 24h. `equalWeight` as in `savedScheduleTuples`: each
 * machine-shift becomes one line of 100 asked and its % credited.
 */
export function keptShiftTuples(
  rows: ReadonlyArray<SavedShiftPlan>,
  records: ReadonlyArray<ProductionRecord>,
  unsignedShifts: ReadonlySet<string> = new Set(),
  equalWeight = false,
): AttainmentTuple[] {
  const out: AttainmentTuple[] = [];
  for (const row of rows) {
    const lines = keptPlanTuples(row, records, unsignedShifts.has(row.shiftId));
    const signed = records.some(
      (r) => r.shiftId === row.shiftId && r.machineCode.trim().toUpperCase() === row.machineCode.trim().toUpperCase(),
    );
    if (!equalWeight) {
      out.push(...(signed ? lines : lines.map((l) => ({ ...l, idle: true }))));
      continue;
    }
    const a = attainmentOfTuples(lines);
    if (a.expected <= 0) {
      out.push(...lines.filter((l) => l.source === 'unscheduled'));
      continue;
    }
    out.push({
      machineCode: row.machineCode.trim(), shiftId: row.shiftId, jobNumber: '', planned: 100,
      good: lines.reduce((sum, l) => sum + l.good, 0), credited: (a.actual / a.expected) * 100,
      source: 'saved', leadJob: row.jobs[0]?.jobNumber ?? '',
      ...(signed ? {} : { idle: true }), ...(unsignedShifts.has(row.shiftId) ? { unsigned: true } : {}),
    });
  }
  return out;
}

/**
 * Plan lines of a wider period for the machine-shifts with no signed
 * production and no kept plan — one line per machine-shift, nothing
 * credited, from what Planning.csv still has for it (the Last 24h rule).
 * Planning.csv forgets a finished order and moves a missed one forward, so
 * the further back the shift, the more of its plan this misses; a kept plan
 * (`keptShiftTuples`) is the record wherever there is one.
 *
 * `shiftIds` are the finished shifts with no signed record of the press and
 * no kept plan; `unsignedShifts` the ones among them with unsigned records.
 * `equalWeight` as in `savedScheduleTuples`: each machine-shift becomes 100
 * asked, 0 credited.
 */
export function idleShiftTuples(
  machineCode: string,
  shiftIds: ReadonlyArray<string>,
  orders: ReadonlyArray<PlanningOrder>,
  asOf: Date = new Date(),
  unsignedShifts: ReadonlySet<string> = new Set(),
  equalWeight = false,
  ctx: PlanContext = {},
): AttainmentTuple[] {
  const asked = (planned: number | null): number | null => (equalWeight && planned != null ? 100 : planned);
  const machine = machineCode.trim();
  const out: AttainmentTuple[] = [];
  for (const shiftId of shiftIds) {
    const unsigned = unsignedShifts.has(shiftId) ? { unsigned: true } : {};
    const lines = scheduleTuplesForShift([], orders, machine, shiftId, asOf, false, ctx);
    if (!lines.length) continue;
    const known = lines.every((line) => line.planned != null);
    const lead = [...lines].sort((a, b) => (b.planned ?? 0) - (a.planned ?? 0))[0];
    out.push({
      machineCode: machine, shiftId, jobNumber: '',
      planned: asked(known ? lines.reduce((sum, line) => sum + (line.planned ?? 0), 0) : null),
      good: 0, credited: 0, source: 'schedule', leadJob: lead.jobNumber, idle: true, ...unsigned,
    });
  }
  return out;
}
