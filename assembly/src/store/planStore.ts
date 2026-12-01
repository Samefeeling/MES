/**
 * The planner's working state: which orders sit on which line, who is on them,
 * where their bar starts, and what each shift booked.
 *
 * Placement is modelled as named "containers" of job ids — one per line plus a
 * pool of un-assigned orders — which makes drag-and-drop uniform. The derived
 * schedule (start, Expect Date, colour) is computed in
 * `engine/assembly/board.ts`; this store only owns the inputs.
 */

import { create } from 'zustand';
import { bookedLabourHours } from '@/engine/assembly/shift';
import { fromDayKey, toDayKey } from '@/lib/time';
import { withLeave } from '@/engine/assembly/attendance';
import { manualJob, type ManualOrder } from '@/domain/manualOrder';
import { DEFAULT_CREW_RULES, readCrewRules, type CrewRules } from '@/domain/crewRules';
import { setActiveCrewRules } from '@/engine/assembly/crew';
import type { JobId } from '@/domain/ids';
import type { Job, JobMaterialLink, WorkCenter } from '@/domain/types';
import { expandRouting } from '@/engine/assembly/routing';
import {
  DEFAULT_CREW_POOLS,
  LINES,
  MAX_WORKERS_PER_ORDER,
  arrangeLines,
  isVirtualLine,
  readLineKey,
  setUpholsteryByProcess,
  standsDown,
  stepLinesOf,
  virtualLineDef,
  virtualLineKey,
  type CrewAssignment,
  type CrewPool,
  type LineKey,
  type VirtualLine,
  type VirtualLineKey,
} from '@/domain/assembly';

/** Container id for the un-scheduled job pool. */
export const POOL_ID = '__pool__';

/**
 * The plan layout this build writes. 2: `pooledByHand` holds only orders a
 * person took off a line. Before it, a card picked up in the Unassigned strip
 * and let go there again was recorded as put there by hand, and stayed off
 * its line through every refresh — so the flags of an older plan are not
 * evidence of anything, and are dropped once on the way in.
 */
export const PLAN_LAYOUT_VERSION = 2;

/** The two upholstery lanes and their benches: where a routed order is filed
 *  by its route, and so where everything is re-filed when the route changes. */
const UPHOLSTERY_CONTAINERS: string[] = (['UPL_GLUING', 'UPL_SOFTIE'] as LineKey[]).flatMap(
  (lane) => [lane, ...stepLinesOf(lane).map((line) => line.key)],
);

/**
 * How long an order's plan outlives its last appearance in an export.
 *
 * `Planning1.csv` is re-exported twice a day, and an order missing from one of
 * them is more often a bad export than a finished job: a filter changed
 * upstream, the file was written while the BAQ was still running, a row lost
 * its part number and was skipped. Acting on the first absence made that
 * unrecoverable — the crew, the dragged start, the shift's own bookings and
 * the order's place in its line all went in one pass, and when the row came
 * back it came back bare, at the bottom of the pool.
 *
 * So an absence is recorded rather than acted on, and only a fortnight of them
 * forgets anything. Nothing is drawn in the meantime: the board builds its
 * rows from the export, so an order that is not in one has no row either way.
 * What is being kept is the planning, against the order coming back.
 */
export const PLAN_RETENTION_DAYS = 14;

/** Local `YYYY-MM-DD`, the key both the board and this store count days in. */
const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;

/**
 * The same date `days` earlier. Built from the parts rather than by subtracting
 * milliseconds: a calendar day is not always 86,400,000 ms, and this is asked
 * across the two Sundays a year when it is not.
 */
const daysBefore = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);

export type Containers = Record<string, JobId[]>;

export type PauseReason =
  | 'material-shortage'
  | 'waiting-previous-stage'
  | 'equipment'
  | 'quality'
  | 'labour-reallocated';

/** One daily ASSY_Production booking, shaped for downstream KPI.ts use. */
export interface ProductionEntry {
  laborHours?: number;
  date: string;
  /**
   * A random key the booking was given when first saved.
   *
   * No longer what the row is written under: two boards booking one order on
   * one day held two of these, so the list's unique index on `RecordKey` had
   * nothing to refuse and both opened a row. The row key is now worked out
   * from the order, operation and day (`production.sync` `keyFor`); this is
   * kept so a row written under it is still recognised, once, and re-keyed.
   */
  recordKey?: string;
  /**
   * When Save Entry was pressed. The end of the measurement below, and the
   * audit trail for a figure the KPI page reports as hours worked.
   */
  savedAt?: string;
  /**
   * Labour hours this booking consumed: how long the crew were on the order
   * that day, times how many of them there were.
   *
   * Measured rather than allowed — `crewSize × 7.5` is what the crew *could*
   * have given the order, and this is what it took, which is what Efficiency
   * has to be divided by. See `bookedLabourHours` for where the clock starts
   * on a day that is not the order's first. Support work has no clock: the
   * hours are typed in, and they are this figure.
   */
  bookedHours?: number;
  /** Quantity confirmed complete during the shift. */
  complete: number;
  reject: number;
  rework: number;
  /** Total output reported by the shift, including pieces awaiting disposition. */
  shiftOutput: number;
  paused: boolean;
  pauseReason: PauseReason | null;
  /** Explicit supervisor confirmation that no more work remains on this job. */
  jobCompleted: boolean;
  /** Immutable crew snapshot for this shift. */
  operatorIds?: string[];
  operatorNames?: string[];
  /** Exact completion instant; set only when `jobCompleted` is true. */
  completedAt?: string | null;
  notes: string;
}

export interface ActualStartRecord {
  /** Exact instant the Start production button was confirmed. */
  startedAt: string;
  /** Required whenever the normal release gate was overridden. */
  overrideReason: string | null;
  operatorIds: string[];
  operatorNames: string[];
}

export interface ProgressBaseline {
  /** Source quantities at the first local booking, used to avoid double counting. */
  remainingQty: number;
  completedQty: number;
}

interface PlanState {
  containers: Containers;
  initialized: boolean;
  lineLayoutVersion: number;
  manualOrders: Record<string, ManualOrder>;
  addManualOrder: (order: ManualOrder) => void;

  /** Supervisor-owned current production line for each operator. */
  workerLines: Record<string, LineKey>;
  /**
   * Worker id → the local days they are away, marked on the board.
   *
   * A *record*, not a plan: the seven-ten phone call saying Tom has flu is not
   * an opinion two supervisors can hold different versions of, and it is not
   * something to lose because whoever took the call walked away from the
   * screen without pressing Save. So it is written the moment it is made, the
   * same as a booked shift — see `persistence/planParts`.
   *
   * Dated rather than a flag, so a hospital appointment known on Monday can be
   * put in on Monday. The roster's own `onShift` and `plannedLeave` say the
   * same thing from the other side; `engine/assembly/attendance` is where the
   * three are read as one answer.
   */
  workerOnLeave: Record<string, string[]>;
  /**
   * Lines the supervisor set up on the floor, beyond the eight the plant is
   * built as. Part of the plan, not of this browser: a second bench opened for
   * a rush is a fact about the week, and everyone reading the board has to see
   * the same one.
   */
  virtualLines: VirtualLine[];
  /**
   * What this floor calls each line, where it calls it something else.
   *
   * The eight were named by the plant and the benches under two of them by
   * the process, and neither is what every shift says out loud. A name is a
   * fact about the board rather than about this browser — the whole floor
   * reads the same one — so it travels with the plan and is published by
   * Save like the rest of the planning.
   *
   * Keyed by line key, and only lines that were actually renamed are in here:
   * the built-in name is the default, so clearing a rename restores it.
   */
  lineNames: Record<string, string>;
  /**
   * Upholstery scheduled by process: Smart Soft Seating and Upholstery share
   * one foaming, one sewing and one stapling bench, and the people of both
   * (see `setUpholsteryByProcess` in `domain/assembly`). How the floor is
   * run is the plan's to say, so it is published by Save like the lines.
   */
  uplByProcess: boolean;
  /**
   * Switch between by process and by product. The orders of both lanes are
   * taken off their benches so the next reconcile files each where its route
   * now puts it; allocations and line names are left exactly as they are.
   */
  setUplByProcess: (on: boolean) => void;
  /** Rename a line. An empty name puts the built-in one back. */
  renameLine: (key: LineKey, name: string) => void;
  /** Open a new line. Returns its key, or null when the name is taken/blank. */
  addVirtualLine: (name: string) => VirtualLineKey | null;
  /** Close one, tipping whatever is on it back into the unplaced pool. */
  removeVirtualLine: (key: VirtualLineKey) => void;
  /**
   * The sequence the board draws its lines in — see `arrangeLines`.
   *
   * In the plan rather than in this browser, for the same reason a line opened
   * this morning is: which order the lines run in is a fact about the floor,
   * and a board two supervisors read in two different sequences is two boards.
   * Empty on a plan nobody has arranged, which means the built-in order.
   */
  lineOrder: LineKey[];
  /**
   * The crews and the lines each shares — what a day on the board can deliver.
   * In the plan, like the line order: it is a fact about the floor.
   */
  crewPools: CrewPool[];
  setCrewPools: (pools: CrewPool[]) => void;
  /**
   * What Crew orders works by: which orders it leaves alone, how big a team,
   * who may be on it. In the plan, like the crews: every screen that presses
   * the button has to crew the same way. See `domain/crewRules`.
   */
  crewRules: CrewRules;
  setCrewRules: (rules: CrewRules) => void;
  /**
   * Put one line where another currently is, the way a dragged list item lands:
   * dropped on a line below, it comes to rest under that line; dropped on one
   * above, it takes that line's place and pushes it down.
   */
  moveLine: (key: LineKey, onto: LineKey) => void;
  /**
   * Who is on each order, and between which days.
   *
   * The only record of it. There used to be a second, `orderWorkers`, holding
   * the same people without their windows, and every mutation had to write
   * both — so the two disagreed the moment anyone was given a window, and
   * every reader had to know which of them to believe. Plans stored in the
   * older shape are migrated on the way in; see `setAssemblyPlan`.
   */
  orderCrewAssignments: Record<string, CrewAssignment[]>;
  /** Job id → ISO day the planner dragged the bar to. */
  orderStarts: Record<string, string>;
  orderActualStarts: Record<string, ActualStartRecord>;
  /**
   * Job id → supervisor approval to work this order at the weekend. Absent
   * means no: the schedule steps over Saturday and Sunday by default, and the
   * board asks before writing weekend work.
   */
  orderOvertime: Record<string, boolean>;
  /**
   * Job id → workers the supervisor has explicitly allowed to be on this order
   * while they are on another at the same time. Nobody does two jobs at once,
   * so the board asks before allocating into an overlap; this is the answer.
   * Stored against the order being allocated — the pair is approved either way
   * round.
   */
  orderDoubleBooked: Record<string, string[]>;
  /** Job id → end-of-shift completed-quantity entries. */
  progress: Record<string, { date: string; qty: number }[]>;
  progressBaselines: Record<string, ProgressBaseline>;
  production: Record<string, ProductionEntry[]>;
  /**
   * Job id → the local day it was last in an export. The plan's memory of what
   * the source has shown it, and the only thing that separates an order that
   * has finished from one a bad export left out. See `PLAN_RETENTION_DAYS`.
   */
  lastSeen: Record<string, string>;
  /**
   * Orders a person dropped in the pool to take them off the schedule. The
   * pool keeps these; anything else in it was put there because no line was
   * known at the time, and is filed onto its line as soon as one is.
   */
  pooledByHand: string[];

  /**
   * Merge a refreshed dataset into the current layout: keep every placement the
   * planner made, hold what an absent order had planned for `PLAN_RETENTION_DAYS`
   * in case it comes back, and file genuinely new jobs onto their workbook line
   * (or the pool). Idempotent — safe to call on every load.
   */
  /**
   * Take in a fresh export: file its orders, retire the ones that have gone,
   * and seed anything new with whatever the source already knows about it.
   *
   * `jobLinks` is read only to work out the routes — which bench each order on
   * a benched line has reached — so that the plan is keyed the same way the
   * board is. Leave it out and those orders are filed against their lane, as
   * they were before the lanes had benches.
   */
  reconcile: (
    workCenters: WorkCenter[],
    jobs: Job[],
    now?: Date,
    jobLinks?: JobMaterialLink[],
  ) => void;
  /** Replace the whole layout (e.g. loaded from persistence). */
  setContainers: (containers: Containers) => void;
  /** Put a worker on an order (no-op when full or already on it). */
  assignWorker: (jobId: JobId, workerId: string) => void;
  assignWorkerWindow: (
    jobId: JobId,
    workerId: string,
    fromDay: string | null,
    toDayExclusive: string | null,
  ) => void;
  updateWorkerWindow: (
    jobId: JobId,
    workerId: string,
    fromDay: string | null,
    toDayExclusive: string | null,
  ) => void;
  /** Take a worker off an order. */
  unassignWorker: (jobId: JobId, workerId: string) => void;
  /** Record that the supervisor accepts this person being on two orders. */
  approveDoubleBooking: (jobId: JobId, workerId: string) => void;
  /**
   * Crew several orders at once, for a freshly imported export. Only fills
   * orders that have nobody on them — an allocation already made is the
   * supervisor's and is never overwritten.
   */
  assignCrews: (allocations: Record<string, string[]>) => void;
  /** Move an operator's current roster position without rewriting recorded work. */
  moveWorkerToLine: (workerId: string, line: LineKey) => void;
  /**
   * Mark somebody away for a day, or take the mark off.
   *
   * Deliberately does not touch a single crew allocation. The order they were
   * half-way through is still theirs; what changes is that the schedule stops
   * counting hours nobody is going to work, and the board says on the row who
   * is missing from it.
   */
  setWorkerOnLeave: (workerId: string, day: string, away: boolean) => void;
  /** Pin an order's bar to a start day (null clears the pin). */
  setOrderStart: (jobId: JobId, isoDay: string | null) => void;
  /**
   * Pin, or (null) release, several orders' starts in one write — a level
   * loading run and its undo. One write rather than one per order: every
   * change to the plan is saved and synced, and a run of forty is one edit.
   */
  setOrderStarts: (starts: Record<string, string | null>) => void;
  startOrder: (jobId: JobId, record: ActualStartRecord) => void;
  /** Approve, or withdraw, weekend working on one order. */
  setOvertime: (jobId: JobId, approved: boolean) => void;
  recordProduction: (jobId: JobId, entry: ProductionEntry) => void;
  /** Save the shift and its progress atomically; completion also releases crew. */
  saveProductionEntry: (
    jobId: JobId,
    entry: ProductionEntry,
    source: ProgressBaseline,
  ) => void;
  /**
   * Take the completion back off an order that was closed by mistake.
   *
   * Closing an order is the one booking that cannot be corrected by booking
   * again: it greys the bar, locks the entry form and releases the crew, and
   * the next calendar day takes the order off the board altogether. So the
   * wrong job number, or a shift that ticked the box before the last pack was
   * built, used to need somebody in the SharePoint list.
   *
   * This is the way back. The quantities stay exactly as they were booked —
   * they are usually right, and the shift corrects them in the entry form
   * afterwards — and the crew the closing shift recorded goes back on the
   * order, because releasing them is what closing it did. What it does not do
   * is invent a history: an order that was never closed is left alone.
   */
  reopenOrder: (jobId: JobId) => void;
  /**
   * Reset plan: every order's planning let go, for the board to plan afresh —
   * where orders were placed (each goes back to its own line, or the pool),
   * the days bars were dragged to, the crews allocated (an order the source
   * already crews starts with that crew again, as a new order would),
   * weekend approvals and double-booking approvals.
   *
   * What it keeps: the people on each lane (`workerLines`), the lines and
   * their names, how upholstery is run, the crew pools and rules, manual
   * orders, and every shift record — leave, starts, bookings, last-seen.
   * Those are how the floor is set up and what happened, not the plan.
   *
   * Planning like any other: on this board until Save publishes it.
   */
  resetPlan: () => void;
  /** Replace the assembly plan wholesale (e.g. loaded from persistence). */
  setAssemblyPlan: (plan: {
    /** Only read, never written: the older shape, migrated on the way in. */
    lineLayoutVersion?: number;
    manualOrders?: Record<string, ManualOrder>;
    orderWorkers?: Record<string, string[]>;
    workerLines?: Record<string, LineKey>;
    workerOnLeave?: Record<string, string[]>;
    /**
     * Only read, never written: what `workerOnLeave` was called for the first
     * day it existed. A plan saved in that window still carries it, and a
     * supervisor's morning of phone calls is not worth dropping over a name.
     * Safe to delete once no stored plan is older than `PLAN_RETENTION_DAYS`.
     */
    workerAbsence?: Record<string, string[]>;
    virtualLines?: VirtualLine[];
    lineNames?: Record<string, string>;
    uplByProcess?: boolean;
    lineOrder?: LineKey[];
    crewPools?: CrewPool[];
    /** Read through `readCrewRules`, so a stored plan cannot hand the engine nonsense. */
    crewRules?: unknown;
    orderCrewAssignments?: Record<string, CrewAssignment[]>;
    orderStarts?: Record<string, string>;
    orderActualStarts?: Record<string, ActualStartRecord>;
    orderOvertime?: Record<string, boolean>;
    orderDoubleBooked?: Record<string, string[]>;
    progress?: Record<string, { date: string; qty: number }[]>;
    progressBaselines?: Record<string, ProgressBaseline>;
    production?: Record<string, ProductionEntry[]>;
    lastSeen?: Record<string, string>;
    pooledByHand?: string[];
  }) => void;
  /** Move a job into `toContainer` at `toIndex` (end if omitted). */
  moveJob: (jobId: JobId, toContainer: string, toIndex?: number) => void;
  /** Which container currently holds the job, or null. */
  containerOf: (jobId: JobId) => string | null;
}

function emptyContainers(workCenters: WorkCenter[]): Containers {
  const c: Containers = { [POOL_ID]: [] };
  for (const w of workCenters) c[w.id] = [];
  return c;
}

/**
 * Work centres for the lines the supervisor added.
 *
 * Reconciliation builds its containers from the work centres it is handed, and
 * those come from the export — which has never heard of a line somebody opened
 * this morning. Without these, every order on an added line would be tipped
 * into the pool on the next refresh.
 */
export function virtualWorkCenters(lines: readonly VirtualLine[]): WorkCenter[] {
  return lines.map((line, i) => {
    const def = virtualLineDef(line, i);
    return {
      id: def.id,
      kind: 'area' as const,
      department: 'assembly' as const,
      name: def.name,
      short: def.name,
      sortIndex: def.sortIndex,
    };
  });
}

/**
 * Where a job belongs before the planner touches it: its assembly line, or the
 * moulding line the workbook has it on.
 */
function homeContainer(job: Job, known: Set<string>): string {
  const target = homeLineOf(job);
  return target && known.has(target) ? target : POOL_ID;
}

/**
 * The line an order is filed on by itself, or null when nothing names one.
 * Also what the Unassigned strip shows on an order that was taken off its
 * line by hand, and where its one press puts those back.
 */
export function homeLineOf(job: Job): string | null {
  if (job.manual) return 'FACTORY_GENERAL';
  // The line is already decided — by ERP for TBP/PMD/Table/General, by the
  // routing table or the BOM for the rest (see engine/assembly/lineRouter).
  // Re-deriving it here from the part description is exactly the guess those
  // rules exist to replace, so this only migrates a retired line name.
  const target = job.department === 'assembly'
    ? (readLineKey(String(job.line ?? '')) ?? job.line)
    : job.preferredMachine;
  return target ? String(target) : null;
}

/** Remove a job id from every container (returns a new map). */
function withoutJob(containers: Containers, jobId: JobId): Containers {
  const next: Containers = {};
  for (const [key, ids] of Object.entries(containers)) {
    next[key] = ids.includes(jobId) ? ids.filter((id) => id !== jobId) : ids;
  }
  return next;
}

/**
 * Every order this plan holds something for: allocated, dragged, started,
 * booked against, or simply sitting on a line. What retention is about.
 */
const plannedJobIds = (state: PlanState): Set<string> => {
  const ids = new Set<string>();
  const records: Record<string, unknown>[] = [
    state.orderCrewAssignments,
    state.orderStarts,
    state.orderActualStarts,
    state.orderOvertime,
    state.orderDoubleBooked,
    state.progress,
    state.progressBaselines,
    state.production,
  ];
  for (const record of records) {
    for (const id of Object.keys(record)) ids.add(id);
  }
  for (const jobIds of Object.values(state.containers)) {
    for (const id of jobIds) ids.add(String(id));
  }
  return ids;
};

const MIN_DAY = '0000-00-00';

/**
 * A key for one booking's row, unique and meaningless — which is the point.
 * `crypto.randomUUID` where the browser has it, and a timestamp with enough
 * randomness after it where it does not; the board only ever compares these,
 * never reads them.
 */
const newRecordKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const fullAssignments = (workers: string[]): CrewAssignment[] =>
  workers.slice(0, MAX_WORKERS_PER_ORDER).map((workerId) => ({
    workerId,
    fromDay: null,
    toDayExclusive: null,
  }));

const startsAt = (assignment: CrewAssignment): string =>
  assignment.fromDay ?? MIN_DAY;

const activeAt = (assignment: CrewAssignment, day: string): boolean =>
  startsAt(assignment) <= day &&
  (assignment.toDayExclusive === null || day < assignment.toDayExclusive);

const windowsOverlap = (
  a: CrewAssignment,
  b: CrewAssignment,
): boolean =>
  (a.toDayExclusive === null || startsAt(b) < a.toDayExclusive) &&
  (b.toDayExclusive === null || startsAt(a) < b.toDayExclusive);

/** Maximum people active together, evaluated at every window start. */
const withinCrewLimit = (assignments: CrewAssignment[]): boolean => {
  const starts = new Set(assignments.map(startsAt));
  return [...starts].every(
    (day) =>
      assignments.filter((assignment) => activeAt(assignment, day)).length <=
      MAX_WORKERS_PER_ORDER,
  );
};

export const usePlanStore = create<PlanState>((set, get) => ({
  containers: { [POOL_ID]: [] },
  workerLines: {},
  workerOnLeave: {},
  virtualLines: [],
  lineNames: {},
  uplByProcess: false,
  setUplByProcess(on) {
    set((state) => {
      if (state.uplByProcess === on) return state;
      const containers = { ...state.containers };
      for (const key of UPHOLSTERY_CONTAINERS) {
        if (containers[key]?.length) containers[key] = [];
      }
      return { uplByProcess: on, containers };
    });
  },
  lineOrder: [],
  crewPools: DEFAULT_CREW_POOLS,
  crewRules: DEFAULT_CREW_RULES,
  orderCrewAssignments: {},
  orderStarts: {},
  orderActualStarts: {},
  orderOvertime: {},
  orderDoubleBooked: {},
  progress: {},
  progressBaselines: {},
  production: {},
  lastSeen: {},
  pooledByHand: [],
  initialized: false,
  lineLayoutVersion: 0,
  manualOrders: {},
  addManualOrder(order) {
    if (!order.id.startsWith('FG-') || !order.description.trim() || !order.supportDepartment.trim() || !Number.isFinite(order.plannedHours) || order.plannedHours <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(order.day)) return;
    set(state => state.manualOrders[order.id] ? state : ({ manualOrders: { ...state.manualOrders, [order.id]: order }, containers: { ...state.containers, FACTORY_GENERAL: [...(state.containers.FACTORY_GENERAL ?? []), manualJob(order).id] }, orderStarts: { ...state.orderStarts, [order.id]: order.day + 'T07:00:00' } }));
  },


  reconcile(workCenters, jobs, now = new Date(), jobLinks = []) {
    set((state) => {
      // The routes below are walked by the plan's own way of running
      // upholstery, whatever was last drawn.
      setUpholsteryByProcess(state.uplByProcess);
      /*
       * An order on a benched line is filed at the operation it has reached,
       * not at its lane: the board draws it there, its crew is allocated
       * there, and a plan keyed any other way would be a plan about rows that
       * do not exist. Which operation that is comes from what has been booked,
       * which this store is holding.
       */
      jobs = expandRouting(jobs, jobLinks, {
        done: (rowId) =>
          (state.progress[rowId] ?? []).reduce((sum, e) => sum + e.qty, 0),
        closed: (rowId) =>
          (state.production[rowId] ?? []).some((e) => e.jobCompleted),
      });
      jobs = [...jobs, ...Object.values(state.manualOrders).map(manualJob)];
      // The lines the supervisor added are the plan's own, so it supplies them
      // rather than waiting for an export that will never carry them.
      workCenters = [...workCenters, ...virtualWorkCenters(state.virtualLines)];
      const known = new Set(workCenters.map((w) => String(w.id)));
      const jobsById = new Map(jobs.map(job => [String(job.id), job]));
      const liveJobs = new Set(jobsById.keys());
      const next: Containers = emptyContainers(workCenters);
      const placed = new Set<string>();

      // What the source has shown us, and when. Everything in this export was
      // seen today; everything else keeps the day it was last in one, until
      // that day drops out of the retention window.
      const today = dayKey(now);
      const forgetBefore = dayKey(daysBefore(now, PLAN_RETENTION_DAYS));
      const lastSeen: Record<string, string> = {};
      for (const [id, day] of Object.entries(state.lastSeen)) {
        if (day >= forgetBefore) lastSeen[id] = day;
      }
      // A plan saved before absences were recorded carries none of these days,
      // and it is only ever empty before the first reconcile — every export
      // since stamps each of its orders. Those orders are not evidence of
      // anything either way, so they are taken as seen now and given the
      // ordinary retention from here. Done once, on the way in: applying it on
      // every pass would re-stamp an order the moment it went absent, and
      // nothing would ever be let go of.
      if (Object.keys(state.lastSeen).length === 0) {
        for (const id of plannedJobIds(state)) lastSeen[id] = today;
      }
      for (const id of liveJobs) lastSeen[id] = today;
      const retained = (id: string): boolean => id in lastSeen;
      const byHand = new Set(
        state.lineLayoutVersion < PLAN_LAYOUT_VERSION ? [] : state.pooledByHand.filter(retained),
      );

      // 1. Carry over existing placements — including an order missing from
      //    this export, which keeps its line and its place in it so that a
      //    partial export cannot shuffle the board.
      for (const [key, ids] of Object.entries(state.containers)) {
        // A plan saved against a line that no longer exists is carried over to
        // whichever line took that work, not tipped into the pool: the orders
        // on it were placed by a person, and the line going away is not a
        // reason to un-place them.
        const successor = key === POOL_ID ? null : readLineKey(key);
        const target = key === POOL_ID || known.has(key)
          ? key
          : successor && known.has(successor) ? successor : POOL_ID;
        for (const id of ids) {
          const sid = String(id);
          if (!retained(sid) || placed.has(sid)) continue;
          // In the pool only because no line was known when it arrived: filed
          // below like a new order, onto its line if it now has one. One a
          // person put there stays, and so does one this export left out.
          if (key === POOL_ID && !byHand.has(sid) && liveJobs.has(sid)) continue;
          // On a bench that has stood down (upholstery by process): filed
          // below at the shared bench its route now names.
          if (standsDown(key) && liveJobs.has(sid)) continue;
          next[target].push(id);
          placed.add(sid);
        }
      }

      // 2. File any genuinely new jobs onto their home work centre, else pool.
      for (const job of jobs) {
        if (placed.has(String(job.id))) continue;
        next[homeContainer(job, known)].push(job.id);
        placed.add(String(job.id));
      }

      const keep = <T,>(src: Record<string, T>): Record<string, T> => {
        const out: Record<string, T> = {};
        for (const [k, v] of Object.entries(src)) {
          if (retained(k)) out[k] = v;
        }
        return out;
      };

      // Crew is the supervisor's to set, but a brand-new order starts with
      // whatever allocation the source system already has on it.
      const orderCrewAssignments = keep(state.orderCrewAssignments);
      for (const job of jobs) {
        const key = String(job.id);
        if (!orderCrewAssignments[key] && job.assignedWorkers.length > 0) {
          orderCrewAssignments[key] = fullAssignments(
            job.assignedWorkers.map(String),
          );
        }
      }

      return {
        containers: next,
        orderCrewAssignments,
        orderStarts: keep(state.orderStarts),
        orderActualStarts: keep(state.orderActualStarts),
        orderOvertime: keep(state.orderOvertime),
        orderDoubleBooked: keep(state.orderDoubleBooked),
        progress: keep(state.progress),
        progressBaselines: keep(state.progressBaselines),
        production: keep(state.production),
        lastSeen,
        pooledByHand: [...byHand],
        initialized: true,
        lineLayoutVersion: PLAN_LAYOUT_VERSION,
      };
    });
  },

  setContainers(containers) {
    set({ containers, initialized: true });
  },

  assignWorker(jobId, workerId) {
    get().assignWorkerWindow(jobId, workerId, null, null);
  },

  assignWorkerWindow(jobId, workerId, fromDay, toDayExclusive) {
    set((state) => {
      const key = String(jobId);
      if ((state.production[key] ?? []).some(entry => entry.jobCompleted)) return state;
      if (fromDay && toDayExclusive && fromDay >= toDayExclusive) return state;
      const current = state.orderCrewAssignments[key] ?? [];
      const proposed: CrewAssignment = { workerId, fromDay, toDayExclusive };
      if (
        current.some(
          (assignment) =>
            assignment.workerId === workerId &&
            windowsOverlap(assignment, proposed),
        )
      ) return state;
      const next = [...current, proposed];
      if (!withinCrewLimit(next)) return state;
      return {
        orderCrewAssignments: { ...state.orderCrewAssignments, [key]: next },
      };
    });
  },

  updateWorkerWindow(jobId, workerId, fromDay, toDayExclusive) {
    set((state) => {
      const key = String(jobId);
      if ((state.production[key] ?? []).some(entry => entry.jobCompleted)) return state;
      if (fromDay && toDayExclusive && fromDay >= toDayExclusive) return state;
      const current = state.orderCrewAssignments[key] ?? [];
      const proposed: CrewAssignment = { workerId, fromDay, toDayExclusive };
      const next = [
        ...current.filter((assignment) => assignment.workerId !== workerId),
        proposed,
      ];
      if (!withinCrewLimit(next)) return state;
      return {
        orderCrewAssignments: { ...state.orderCrewAssignments, [key]: next },
      };
    });
  },

  unassignWorker(jobId, workerId) {
    set((state) => {
      const key = String(jobId);
      if ((state.production[key] ?? []).some(entry => entry.jobCompleted)) return state;
      const assignments = state.orderCrewAssignments[key] ?? [];
      // Any approval to double-book them here goes with them: put the same
      // person back later and the overlap is a fresh decision, not an old one.
      const approved = (state.orderDoubleBooked[key] ?? []).filter(
        (w) => w !== workerId,
      );
      const orderDoubleBooked = { ...state.orderDoubleBooked };
      if (approved.length > 0) orderDoubleBooked[key] = approved;
      else delete orderDoubleBooked[key];

      return {
        orderCrewAssignments: {
          ...state.orderCrewAssignments,
          [key]: assignments.filter(
            (assignment) => assignment.workerId !== workerId,
          ),
        },
        orderDoubleBooked,
      };
    });
  },

  approveDoubleBooking(jobId, workerId) {
    set((state) => {
      const key = String(jobId);
      const current = state.orderDoubleBooked[key] ?? [];
      if (current.includes(workerId)) return state;
      return {
        orderDoubleBooked: {
          ...state.orderDoubleBooked,
          [key]: [...current, workerId],
        },
      };
    });
  },

  assignCrews(allocations) {
    set((state) => {
      const orderCrewAssignments = { ...state.orderCrewAssignments };
      let changed = false;
      for (const [jobId, crew] of Object.entries(allocations)) {
        if (state.orderActualStarts[jobId]) continue;
        if ((orderCrewAssignments[jobId] ?? []).length > 0 || crew.length === 0) {
          continue;
        }
        orderCrewAssignments[jobId] = fullAssignments(crew);
        changed = true;
      }
      return changed ? { orderCrewAssignments } : state;
    });
  },

  moveWorkerToLine(workerId, line) {
    set((state) => {
      const assignmentsFor = (jobId: string): CrewAssignment[] =>
        state.orderCrewAssignments[jobId] ?? [];
      const hasWorker = (jobId: string): boolean =>
        assignmentsFor(jobId).some(
          (assignment) => assignment.workerId === workerId,
        );

      // Roster moves change future allocation; recorded shift crews remain immutable.
      const containerByJob = new Map<string, string>();
      for (const [container, jobIds] of Object.entries(state.containers)) {
        for (const jobId of jobIds) containerByJob.set(String(jobId), container);
      }

      // Release off-line current allocations, retaining the recorded shift history.
      const affected = Object.keys(state.orderCrewAssignments).filter(
        (jobId) => hasWorker(jobId) && containerByJob.get(jobId) !== line,
      );
      const orderCrewAssignments = { ...state.orderCrewAssignments };
      const orderDoubleBooked = { ...state.orderDoubleBooked };

      for (const jobId of affected) {
        const next = assignmentsFor(jobId).filter(
          (assignment) => assignment.workerId !== workerId,
        );
        if (next.length > 0) orderCrewAssignments[jobId] = next;
        else orderCrewAssignments[jobId] = [];
      }
      // An approval may be stored against either side of the old overlap.
      // Once a line move removes any assignment, expire every approval for
      // this worker so a future clash always needs a fresh decision.
      if (affected.length > 0) {
        for (const [jobId, workers] of Object.entries(orderDoubleBooked)) {
          const next = workers.filter((id) => id !== workerId);
          if (next.length > 0) orderDoubleBooked[jobId] = next;
          else delete orderDoubleBooked[jobId];
        }
      }

      return {
        workerLines: { ...state.workerLines, [workerId]: line },
        orderCrewAssignments,
        orderDoubleBooked,
      };
    });
  },

  setWorkerOnLeave(workerId, day, away) {
    set((state) => ({
      workerOnLeave: withLeave(
        state.workerOnLeave,
        workerId,
        day,
        away,
        // The same fortnight the rest of the plan keeps. Who was off three
        // weeks ago is a question for the attendance system, not the board.
        toDayKey(
          new Date(Date.now() - PLAN_RETENTION_DAYS * 24 * 60 * 60 * 1000),
        ),
      ),
    }));
  },

  setOrderStart(jobId, isoDay) {
    set((state) => {
      const orderStarts = { ...state.orderStarts };
      if (isoDay === null) delete orderStarts[String(jobId)];
      else orderStarts[String(jobId)] = isoDay;
      return { orderStarts };
    });
  },

  setOrderStarts(starts) {
    set((state) => {
      const orderStarts = { ...state.orderStarts };
      for (const [jobId, isoDay] of Object.entries(starts)) {
        if (isoDay === null) delete orderStarts[jobId];
        else orderStarts[jobId] = isoDay;
      }
      return { orderStarts };
    });
  },

  startOrder(jobId, record) {
    set((state) => {
      const key = String(jobId);
      if (
        state.orderActualStarts[key] ||
        record.operatorIds.length === 0 ||
        Number.isNaN(Date.parse(record.startedAt))
      ) return state;
      return {
        orderActualStarts: { ...state.orderActualStarts, [key]: record },
      };
    });
  },

  setOvertime(jobId, approved) {
    set((state) => {
      const orderOvertime = { ...state.orderOvertime };
      if (approved) orderOvertime[String(jobId)] = true;
      else delete orderOvertime[String(jobId)];
      return { orderOvertime };
    });
  },


  recordProduction(jobId, entry) {
    set((state) => {
      const key = String(jobId);
      const entries = (state.production[key] ?? []).filter(
        (existing) => existing.date !== entry.date,
      );
      return {
        production: {
          ...state.production,
          [key]: [...entries, entry].sort((a, b) => a.date.localeCompare(b.date)),
        },
      };
    });
  },

  saveProductionEntry(jobId, entry, source) {
    set((state) => {
      const key = String(jobId);
      const actualStart = state.orderActualStarts[key];
      const quantities = [
        entry.complete,
        entry.reject,
        entry.rework,
        entry.shiftOutput,
      ];
      if (
        !actualStart ||
        !quantities.every((value) => Number.isFinite(value) && value >= 0) ||
        (entry.jobCompleted && !entry.completedAt)
      ) return state;
      const held = (state.production[key] ?? []).find(
        (existing) => existing.date === entry.date,
      );
      const operatorIds = entry.operatorIds ?? actualStart.operatorIds;
      const savedAt = entry.savedAt ?? new Date().toISOString();
      const savedEntry: ProductionEntry = {
        ...entry,
        operatorIds,
        operatorNames: entry.operatorNames ?? actualStart.operatorNames,
        savedAt,
        /*
         * The row's key: the one this day already has, else a new one. Kept
         * across a re-save so the booking goes on owning the row it opened —
         * a new key every save would leave the old row behind and open
         * another, which is the duplicate this key exists to prevent.
         */
        recordKey: held?.recordKey ?? entry.recordKey ?? newRecordKey(),
        /*
         * Support work is measured in the hours somebody enters, not on a
         * clock: its crew are on and off it through the day and the figure
         * they type is the answer. Everything else is timed.
         */
        bookedHours:
          entry.laborHours ??
          bookedLabourHours(
            fromDayKey(entry.date),
            new Date(actualStart.startedAt),
            new Date(savedAt),
            operatorIds.length,
          ),
      };
      const productionEntries = (state.production[key] ?? []).filter(
        (existing) => existing.date !== savedEntry.date,
      );
      const progressEntries = (state.progress[key] ?? []).filter(
        (existing) => existing.date !== savedEntry.date,
      );
      const orderCrewAssignments = { ...state.orderCrewAssignments };
      const orderDoubleBooked = { ...state.orderDoubleBooked };
      if (savedEntry.jobCompleted) {
        delete orderCrewAssignments[key];
        delete orderDoubleBooked[key];
      }
      return {
        production: {
          ...state.production,
          [key]: [...productionEntries, savedEntry].sort((a, b) =>
            a.date.localeCompare(b.date),
          ),
        },
        progress: {
          ...state.progress,
          [key]: [...progressEntries, { date: savedEntry.date, qty: savedEntry.complete }].sort(
            (a, b) => a.date.localeCompare(b.date),
          ),
        },
        progressBaselines: state.progressBaselines[key]
          ? state.progressBaselines
          : { ...state.progressBaselines, [key]: source },
        orderCrewAssignments,
        orderDoubleBooked,
      };
    });
  },

  resetPlan() {
    set({
      // Empty: the next reconcile files every order as new, on its own line.
      containers: {},
      orderStarts: {},
      orderCrewAssignments: {},
      orderOvertime: {},
      orderDoubleBooked: {},
      pooledByHand: [],
    });
  },

  reopenOrder(jobId) {
    set((state) => {
      const key = String(jobId);
      const entries = state.production[key] ?? [];
      const closed = entries.filter((entry) => entry.jobCompleted);
      if (closed.length === 0) return state;
      const production = {
        ...state.production,
        [key]: entries.map((entry) =>
          entry.jobCompleted
            ? { ...entry, jobCompleted: false, completedAt: null }
            : entry,
        ),
      };
      // Put the closing shift's people back on the order. Derived crew would
      // draw the same names on the board, but only a written allocation can be
      // added to or taken from — the first person the supervisor then dragged
      // on would otherwise arrive as the *only* one on it.
      const recorded =
        [...closed].sort((a, b) => a.date.localeCompare(b.date)).at(-1)
          ?.operatorIds ?? [];
      const orderCrewAssignments =
        state.orderCrewAssignments[key] || recorded.length === 0
          ? state.orderCrewAssignments
          : {
              ...state.orderCrewAssignments,
              [key]: fullAssignments(recorded.map(String)),
            };
      return { production, orderCrewAssignments };
    });
  },

  renameLine(key, name) {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 32);
    set((state) => {
      const { [String(key)]: _dropped, ...rest } = state.lineNames;
      return {
        lineNames: clean ? { ...rest, [String(key)]: clean } : rest,
      };
    });
  },

  addVirtualLine(name) {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!clean) return null;
    const key = virtualLineKey(clean);
    const state = get();
    // Two lines with the same key would share one container, so the second
    // would silently take the first's orders. Refuse instead.
    if (state.virtualLines.some((line) => line.key === key)) return null;
    if (readLineKey(clean) && !isVirtualLine(readLineKey(clean)!)) return null;
    set({
      virtualLines: [...state.virtualLines, { key, name: clean }],
      containers: { ...state.containers, [key]: [] },
    });
    return key;
  },

  moveLine(key, onto) {
    set((state) => {
      /*
       * Arranged first, so the move is made against what the board is actually
       * drawing rather than against a half-written list. A plan nobody has
       * arranged holds no order at all, and the whole sequence is written out
       * here — a list that named only the moved line would leave the other
       * seven to be inferred, and inference is the thing a stored order exists
       * to stop.
       */
      const known: LineKey[] = [
        ...LINES.map((line) => line.key),
        ...state.virtualLines.map((line) => line.key),
      ];
      const order = arrangeLines(
        known.map((lineKey) => ({ key: lineKey })),
        state.lineOrder,
      ).map((line) => line.key as LineKey);
      const from = order.indexOf(key);
      const to = order.indexOf(onto);
      if (from < 0 || to < 0 || from === to) return state;
      const next = [...order];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return { lineOrder: next };
    });
  },

  setCrewPools(pools) {
    set({
      crewPools: pools.map((pool) => ({
        ...pool,
        name: pool.name.slice(0, 32),
        people: Math.max(0, Math.round(Number(pool.people) || 0)),
        lines: [...new Set(pool.lines)],
      })),
    });
  },

  setCrewRules(rules) {
    set({ crewRules: readCrewRules(rules) });
  },

  removeVirtualLine(key) {
    set((state) => {
      if (!state.virtualLines.some((line) => line.key === key)) return state;
      const { [key]: onIt = [], ...rest } = state.containers;
      // Orders go back to the pool rather than to a line nobody chose for
      // them: closing a bench is not a decision about where its work belongs.
      const containers: Containers = {
        ...rest,
        [POOL_ID]: [...(state.containers[POOL_ID] ?? []), ...onIt],
      };
      // Anyone standing on it loses only that placement; their skills and
      // their bookings are untouched.
      const workerLines = Object.fromEntries(
        Object.entries(state.workerLines).filter(([, line]) => line !== key),
      );
      return {
        virtualLines: state.virtualLines.filter((line) => line.key !== key),
        containers,
        workerLines,
        // A closed bench leaves no gap in the arrangement to trip over.
        lineOrder: state.lineOrder.filter((line) => line !== key),
      };
    });
  },

  setAssemblyPlan(plan) {
    set((state) => {
      // A plan stored before crew had windows carries `orderWorkers` and no
      // assignments. Read once, here, and never written back.
      const orderCrewAssignments =
        plan.orderCrewAssignments ??
        (plan.orderWorkers
          ? Object.fromEntries(
              Object.entries(plan.orderWorkers).map(([jobId, workers]) => [
                jobId,
                fullAssignments(workers),
              ]),
            )
          : state.orderCrewAssignments);
      return {
        // Absent on the shift-records half of a plan, which is read in after
        // the planning half: that must not take the version back to none.
        lineLayoutVersion: plan.lineLayoutVersion ?? state.lineLayoutVersion,
        manualOrders: plan.manualOrders ?? state.manualOrders,
        workerLines: plan.workerLines ?? state.workerLines,
        workerOnLeave:
          plan.workerOnLeave ?? plan.workerAbsence ?? state.workerOnLeave,
        virtualLines: plan.virtualLines ?? state.virtualLines,
        lineNames: plan.lineNames ?? state.lineNames,
        uplByProcess: plan.uplByProcess ?? state.uplByProcess,
        // A plan saved before the lines could be arranged carries none, which
        // reads as the built-in order rather than as an empty board.
        lineOrder: plan.lineOrder ?? state.lineOrder,
        crewPools: plan.crewPools ?? state.crewPools,
        crewRules: plan.crewRules !== undefined ? readCrewRules(plan.crewRules) : state.crewRules,
        orderCrewAssignments,
        orderStarts: plan.orderStarts ?? state.orderStarts,
        orderActualStarts: plan.orderActualStarts ?? state.orderActualStarts,
        orderOvertime: plan.orderOvertime ?? state.orderOvertime,
        orderDoubleBooked: plan.orderDoubleBooked ?? state.orderDoubleBooked,
        progress: plan.progress ?? state.progress,
        progressBaselines:
          plan.progressBaselines ?? state.progressBaselines,
        production: plan.production ?? state.production,
        lastSeen: plan.lastSeen ?? state.lastSeen,
        pooledByHand: plan.pooledByHand ?? state.pooledByHand,
      };
    });
  },

  moveJob(jobId, toContainer, toIndex) {
    set((state) => {
      if (state.manualOrders[String(jobId)] && toContainer !== 'FACTORY_GENERAL') return state;
      const cleared = withoutJob(state.containers, jobId);
      const target = [...(cleared[toContainer] ?? [])];
      const at = toIndex === undefined ? target.length : Math.max(0, Math.min(toIndex, target.length));
      target.splice(at, 0, jobId);
      // Taken off a line and dropped in the pool by a person: it stays there
      // through every refresh. One already in the pool that is let go there
      // again has not been taken off anything, and is left as it was — or
      // picking a card up and putting it down would keep it off its line.
      const id = String(jobId);
      const from = Object.entries(state.containers).find(([, ids]) => ids.includes(jobId))?.[0];
      const others = state.pooledByHand.filter((x) => x !== id);
      const offALine = from !== undefined && from !== POOL_ID;
      return {
        containers: { ...cleared, [toContainer]: target },
        pooledByHand:
          toContainer !== POOL_ID ? others : offALine ? [...others, id] : state.pooledByHand,
      };
    });
  },



  containerOf(jobId) {
    for (const [key, ids] of Object.entries(get().containers)) {
      if (ids.includes(jobId)) return key;
    }
    return null;
  },
}));

// The engine draws an unstaffed order's box at the crew the rules give it.
usePlanStore.subscribe((state, previous) => {
  if (state.crewRules !== previous.crewRules) setActiveCrewRules(state.crewRules);
  // And walks an upholstery order's route to the benches the plan runs.
  if (state.uplByProcess !== previous.uplByProcess) setUpholsteryByProcess(state.uplByProcess);
});
