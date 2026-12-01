/**
 * Who the Assembly board's plan has on each line over a period — the
 * "planned" of KPIs · Assembly's People column.
 *
 * Read from the board's actual arrangement (its saved plan, `ASSY_Plans`),
 * the way the board draws its lanes (`lineOfWorkerToday`):
 *
 *   1. a person the supervisor dragged onto a lane (`workerLines`) is on it;
 *   2. otherwise they are on the line of the order they are crewed on that
 *      day (`orderCrewAssignments`; the order's line is the one it was placed
 *      on by hand, `containers`, else the line its completions name);
 *   3. otherwise they are on the lane the board first put them on — the first
 *      line their `ASSY_Operator.Skills` name — until the supervisor moves
 *      them or allocates them to an order (the board's initial placement).
 *
 * So the plan reads exactly as the board's lanes look. A lane of General (the
 * board's holding lane), or no lane at all, counts as no line: not on shift. A period of several days puts a person on
 * the line the plan has them on most often (the later one on a tie), so each
 * person counts on one line and the lines add up to the TOTAL.
 *
 * An order is only taken as running on a day it was still open: up to the
 * last day it was in a planning export (`lastSeen`), when that is known.
 */

import type { AssemblyBoardCrew } from '../types/assembly';

export interface PlanLaneInput {
  /**
   * `placed`: the lane the supervisor dragged them to ('' when none).
   * `initial`: the lane the board starts them on, the first line their Skills
   * name ('' when none).
   */
  people: ReadonlyArray<{ id: string; placed: string; initial?: string }>;
  crew: AssemblyBoardCrew;
  /** The working days of the period, `YYYY-MM-DD`, ascending. */
  days: readonly string[];
  /** The lane a line key or name is on (benches fold into their lane); null for one not assessed, General, or unknown. */
  laneOf: (line: string) => string | null;
  /** The line an order not placed by hand is on (from its completions); null when not known. */
  lineOfJob: (job: string) => string | null;
}

const covers = (w: { fromDay: string | null; toDayExclusive: string | null }, day: string): boolean =>
  (w.fromDay === null || day >= w.fromDay) && (w.toDayExclusive === null || day < w.toDayExclusive);

/** Why the plan has somebody on their lane. */
export type PlanSource = 'dragged' | 'order' | 'skills';

export interface PlanPlacement {
  /** Their lane in the period (a layout key), or null: General or no lane. */
  lane: string | null;
  /** What put them there; null with no lane. */
  how: PlanSource | null;
}

/** Person id → the lane the plan has them on in the period, or null (not on shift). */
export function planLanes(input: PlanLaneInput): Map<string, string | null> {
  return new Map([...planPlacements(input)].map(([id, p]) => [id, p.lane]));
}

/** Person id → their lane on the plan in the period and what put them there. */
export function planPlacements(input: PlanLaneInput): Map<string, PlanPlacement> {
  const { crew, days } = input;
  const containerOf = new Map<string, string>();
  for (const [line, jobs] of Object.entries(crew.containers)) for (const job of jobs) if (!containerOf.has(job)) containerOf.set(job, line);
  const jobLane = new Map<string, string | null>();
  const laneOfJob = (job: string): string | null => {
    if (!jobLane.has(job)) {
      const line = containerOf.get(job) ?? input.lineOfJob(job);
      jobLane.set(job, line ? input.laneOf(line) : null);
    }
    return jobLane.get(job)!;
  };
  // Worker → the orders they are crewed on, in the plan's order (the board's
  // "first order of the day wins").
  const byWorker = new Map<string, Array<{ job: string; fromDay: string | null; toDayExclusive: string | null }>>();
  for (const [job, windows] of Object.entries(crew.crew)) {
    for (const w of windows) {
      const list = byWorker.get(w.workerId) ?? [];
      list.push({ job, fromDay: w.fromDay, toDayExclusive: w.toDayExclusive });
      byWorker.set(w.workerId, list);
    }
  }
  const out = new Map<string, PlanPlacement>();
  for (const p of input.people) {
    if (p.placed) {
      const lane = input.laneOf(p.placed);
      out.set(p.id, { lane, how: lane ? 'dragged' : null });
      continue;
    }
    const initial = p.initial ? input.laneOf(p.initial) : null;
    const tally = new Map<string, { n: number; last: string; byOrder: boolean }>();
    for (const day of days) {
      const hit = (byWorker.get(p.id) ?? []).find((w) => {
        if (!covers(w, day)) return false;
        const seen = crew.lastSeen[w.job];
        return !seen || day <= seen;
      });
      const onOrder = hit ? laneOfJob(hit.job) : null;
      const lane = onOrder ?? initial;
      if (!lane) continue;
      const t = tally.get(lane) ?? { n: 0, last: '', byOrder: false };
      t.n++;
      t.last = day;
      t.byOrder ||= onOrder !== null;
      tally.set(lane, t);
    }
    let best: string | null = null;
    let top = { n: 0, last: '', byOrder: false };
    for (const [lane, t] of tally) {
      if (t.n > top.n || (t.n === top.n && t.last > top.last)) {
        best = lane;
        top = t;
      }
    }
    out.set(p.id, { lane: best, how: best ? (top.byOrder ? 'order' : 'skills') : null });
  }
  return out;
}
