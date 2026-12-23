import type { ProductionRecord } from '../types';
import { collectChangeoverEvents, type ChangeoverKind } from './changeover';
import { SLOT_MINUTES } from './shifts';
import { STATUS_MAP } from './status';
import type { PieceWeight } from './part-weight';
import { defaultRecordHoursPerPiece } from './standards';

const SLOT_HOURS = SLOT_MINUTES / 60; // 0.5h per slot

export interface Kpi {
  /**
   * Efficiency %: the standard hours the shift's output was worth, over every
   * hour the press spent running — `(good ÷ JobOper_ProdStandard) ÷ R hours`.
   *
   * It used to be run slots ÷ all filled slots, which is a *utilisation*
   * figure: it said how much of the shift the press was running and nothing
   * at all about how fast. A press running flat out at half rate scored the
   * same as one making its numbers, and a press that finished its order early
   * and stood idle scored worse than one that never got going.
   */
  efficiency: number | null;
  /** Standard hours the output was worth, at the PLANNED standard:
   *  Σ good ÷ ProdStandard, over the jobs that carry one. */
  stdHours: number;
  /** Jobs in the slice that carried a standard. Zero means there is nothing
   *  to judge and Efficiency reads "—" rather than 0%. */
  ratedJobs: number;
  /** Run hours missing a finite production standard. Suppresses incomplete Efficiency. */
  unratedRunHrs: number;
  /** The part of `stdHours` earned at the hot-stamp default (2 min a piece,
   *  `core/standards`) because neither the record nor the plan gave a standard. */
  defaultStdHours: number;
  output: number; // good qty
  scrap: number; // total reject pieces
  scrapPct: number; // %
  /** Output and scrap in kilograms, each order's pieces × what one weighs,
   *  and how much of the two together rests on a press-tonnage estimate.
   *  0 unless `aggregate` was given the weights. */
  goodKg: number;
  rejectKg: number;
  estimatedKg: number;
  downtimeHrs: number; // B + M
  setupHrs: number; // D + C + I (§4.1)
  /** Slots × 0.5h, broken out so the KPI grid can show the changeover
   *  mix instead of a single Setup H roll-up. Sum of the three equals
   *  setupHrs by construction. */
  dieHrs: number;
  colorHrs: number;
  insertHrs: number;
  /** S slots × 0.5h. Startup is a setup-kind status but deliberately NOT
   *  part of setupHrs (which is the D/C/I changeover trio §4.1) — it is
   *  warm-up on a die that is already in, not a changeover. Reported on
   *  its own so the hours a shift spends coming up to temperature stop
   *  appearing in no hours column at all. */
  startupHrs: number;
  runHrs: number;
  /** Distinct ShiftIds the slice covers. Lets a caller judge a rolled-up
   *  figure per shift (e.g. "≤5 rejects a shift") instead of against a
   *  raw total whose size depends on how many shifts got summed. */
  shifts: number;
  dieChanges: number; // D event count
  colorChanges: number; // C event count
  insertChanges: number; // I event count
  filledSlots: number;
}

/**
 * Gross pieces from a tuple's counters, accounting for a multi-cavity
 * die. The press counter ticks once per cycle; a die with N identical
 * cavities yields N pieces per cycle, so actual pieces = cycles × N.
 * cavities defaults to 1 (single cavity) — the overwhelming majority of
 * presses — so legacy rows with no Cavities value are unchanged.
 */
export function cavityGross(
  countStart: number | null,
  countEnd: number | null,
  cavities?: number | null,
): number {
  if (countStart == null || countEnd == null) return 0;
  const c = cavities && cavities > 0 ? cavities : 1;
  return Math.max(0, countEnd - countStart) * c;
}

/**
 * Reject pieces on one slot record: its per-code `rejects` map when it has
 * one, else the bare `rejectCount`.
 *
 * The count is the only figure a row carries when its per-code detail is
 * gone — a shift signed before PMD_Rejects existed, or a live row on a
 * tenant without RejectsBySlot. Every Good figure has to read it the same
 * way: Job Left (core/jobgood) used to take the map alone, so on those rows
 * it subtracted no rejects at all while the KPI page and the list's
 * TotalGood both did, and the order looked further along than it was.
 */
export function rejectsOf(r: Pick<ProductionRecord, 'rejects' | 'rejectCount'>): number {
  if (r.rejects && r.rejects !== '{}') {
    try {
      const parsed = JSON.parse(r.rejects) as Record<string, number>;
      return Object.values(parsed).reduce((a, v) => a + (Number(v) || 0), 0);
    } catch {
      /* fall through to rejectCount */
    }
  }
  return Number(r.rejectCount) || 0;
}

/**
 * Roll a flat list of production records into headline KPIs (§4.1).
 *
 * - Efficiency is the output's standard hours ÷ every run hour on the slice.
 * - Output/scrap are read per canonical (job,shift) at SlotIndex 0 where the
 *   per-job counters live (§3.6); rejects summed across that job's records.
 */
export function aggregate(
  records: ProductionRecord[],
  /**
   * Job → the planned standard as hours per piece (the reciprocal the CSV
   * parser takes of JobOper_ProdStandard, pieces/hour), for rows that do not
   * carry their own.
   *
   * `CycleTime` is stamped onto the canonical slot at sign-off — from this
   * same planning field — so a shift still running has none and its Efficiency
   * would read "—" all day. The KPI page builds this from the planning list,
   * which is where the rate came from in the first place.
   */
  ctByJob?: ReadonlyMap<string, number>,
  /** What a piece of an order weighs on its press, for Yield by weight
   *  (core/part-weight). Without it goodKg / rejectKg stay 0. */
  weigh?: (machineCode: string, jobNumber: string) => PieceWeight,
): Kpi {
  let filled = 0;
  let run = 0;
  let downSlots = 0;
  let setupSlots = 0;
  let dieSlots = 0;
  let colorSlots = 0;
  let insertSlots = 0;
  let startupSlots = 0;
  const shiftIds = new Set<string>();

  for (const r of records) {
    if (r.shiftId) shiftIds.add(r.shiftId);
    if (!r.statusCode) continue;
    filled++;
    const def = STATUS_MAP[r.statusCode];
    if (!def) continue;
    if (def.kind === 'production') run++;
    else if (def.kind === 'downtime') downSlots++;
    if (r.statusCode === 'S') startupSlots++;
    if (r.statusCode === 'D') {
      setupSlots++;
      dieSlots++;
    } else if (r.statusCode === 'C') {
      setupSlots++;
      colorSlots++;
    } else if (r.statusCode === 'I') {
      setupSlots++;
      insertSlots++;
    }
  }

  // Output / scrap grouped by machine, shift and job.
  const groups = new Map<string, ProductionRecord[]>();
  for (const r of records) {
    const key = `${r.machineCode.trim().toUpperCase()}|${r.shiftId}|${r.jobNumber.trim().toUpperCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  let gross = 0;
  let scrap = 0;
  let output = 0;
  let stdHours = 0;
  let ratedJobs = 0;
  let unratedRunHrs = 0;
  let defaultStdHours = 0;
  let goodKg = 0;
  let rejectKg = 0;
  let estimatedKg = 0;
  for (const grp of groups.values()) {
    const canonical = grp.find((r) => r.slotIndex === 0) ?? grp[0];
    const g = canonical
      ? cavityGross(canonical.countStart, canonical.countEnd, canonical.cavities)
      : 0;
    const rej = grp.reduce((a, r) => a + rejectsOf(r), 0);
    const good = Math.max(0, g - rej);
    gross += g;
    scrap += rej;
    output += good;
    if (weigh && canonical) {
      const w = weigh(canonical.machineCode, canonical.jobNumber);
      goodKg += good * w.kg;
      rejectKg += rej * w.kg;
      if (w.estimated) estimatedKg += (good + rej) * w.kg;
    }

    /*
     * Efficiency's numerator, per job: what those pieces were worth in standard
     * hours at the PLANNED rate — good ÷ JobOper_ProdStandard, which in the
     * app's internal hours-per-piece is good × ct.
     *
     * The stamped `CycleTime` is preferred over the planning fallback because
     * it is that same planned standard frozen at sign-off: it is the rate the
     * shift was signed against, and reading today's planning row instead would
     * move last month's KPI every time Epicor re-rates a part.
     *
     * Missing standards are data gaps. Keep the run hours in the hours
     * columns, but do not publish a partial numerator over a full denominator.
     */
    const known = grp.find(r => Number.isFinite(r.cycleTime) && (r.cycleTime ?? 0) > 0);
    const jobKey = canonical.jobNumber.trim().toUpperCase();
    const machineKey = canonical.machineCode.trim().toUpperCase();
    const ct = Number.isFinite(canonical.cycleTime) && (canonical.cycleTime ?? 0) > 0
      ? canonical.cycleTime!
      : known?.cycleTime ?? ctByJob?.get(machineKey + '|' + jobKey)
        ?? ctByJob?.get(jobKey) ?? ctByJob?.get(canonical.jobNumber) ?? 0;
    // No standard anywhere: the hot-stamp press's default (2 min a piece),
    // so a blank JobOper_ProdStandard does not blank Efficiency. Moulding
    // presses have no default and stay unrated.
    const fallback = Number.isFinite(ct) && ct > 0 ? 0 : defaultRecordHoursPerPiece(canonical.machineCode);
    if (fallback > 0) {
      stdHours += good * fallback;
      defaultStdHours += good * fallback;
      ratedJobs++;
    } else if (Number.isFinite(ct) && ct > 0) {
      stdHours += good * ct;
      ratedJobs++;
    } else {
      unratedRunHrs += grp.filter(r => r.statusCode === 'R').length * SLOT_HOURS;
    }
  }
  const runHrs = run * SLOT_HOURS;

  return {
    /*
     * Standard hours ÷ every run hour. It was run slots ÷ filled slots, which
     * said how much of the shift the press was running and nothing at all
     * about how fast it ran.
     *
     * The denominator is ALL the R slots, not only the ones on jobs carrying a
     * standard: an hour the press spent running is an hour it used, and a
     * shift's Efficiency has to be over its whole run. "—" when any running
     * job lacks a standard: missing data must not look like low efficiency.
     */
    efficiency: ratedJobs > 0 && runHrs > 0 && unratedRunHrs === 0 ? Math.round((stdHours / runHrs) * 100) : null,
    stdHours,
    ratedJobs,
    unratedRunHrs,
    defaultStdHours,
    output,
    scrap,
    goodKg,
    rejectKg,
    estimatedKg,
    scrapPct: gross > 0 ? +((scrap / gross) * 100).toFixed(1) : 0,
    downtimeHrs: +(downSlots * SLOT_HOURS).toFixed(1),
    setupHrs: +(setupSlots * SLOT_HOURS).toFixed(1),
    dieHrs: +(dieSlots * SLOT_HOURS).toFixed(1),
    colorHrs: +(colorSlots * SLOT_HOURS).toFixed(1),
    insertHrs: +(insertSlots * SLOT_HOURS).toFixed(1),
    startupHrs: +(startupSlots * SLOT_HOURS).toFixed(1),
    runHrs: +runHrs.toFixed(1),
    shifts: shiftIds.size,
    ...countSetupEvents(records),
    filledSlots: filled,
  };
}

/**
 * How many D/C/I *changeovers* the slice contains — one per order, not
 * one per contiguous run of slots.
 *
 * A changeover belongs to the order it sets the press up for. The sheet
 * may record it in pieces (three D slots before smoko, two after), and
 * counting runs would call that two die changes: it doubles the standard
 * allowance (2 × 4 h) and lets an 8-hour changeover pass as "within
 * standard". collectChangeoverEvents owns the rule, so the KPI table's
 * Die / Colour / Insert judgement and the supervisor's duration box plot
 * can never disagree about what a changeover is.
 */
export function countSetupEvents(records: ProductionRecord[]): {
  dieChanges: number;
  colorChanges: number;
  insertChanges: number;
} {
  const events = collectChangeoverEvents(records);
  const of = (kind: ChangeoverKind): number => events.filter((e) => e.kind === kind).length;
  return { dieChanges: of('die'), colorChanges: of('color'), insertChanges: of('insert') };
}
