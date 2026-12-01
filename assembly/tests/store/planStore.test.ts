import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobId } from '@/domain/ids';
import { usePlanStore, type ProductionEntry } from '@/store/planStore';
import type { CrewAssignment } from '@/domain/assembly';

/** Whole-order allocations — the plain case, with no day windows. */
const crewOf = (
  byJob: Record<string, string[]>,
): Record<string, CrewAssignment[]> =>
  Object.fromEntries(
    Object.entries(byJob).map(([jobId, ids]) => [
      jobId,
      ids.map((workerId) => ({ workerId, fromDay: null, toDayExclusive: null })),
    ]),
  );

const entry = (complete: number): ProductionEntry => ({
  date: '2026-08-31',
  complete,
  reject: 1,
  rework: 2,
  shiftOutput: 3,
  paused: true,
  pauseReason: 'material-shortage',
  jobCompleted: false,
  notes: 'Foam awaiting delivery',
});

describe('ASSY_Production bookings', () => {
  beforeEach(() => {
    usePlanStore.setState({
      production: {},
      progress: {},
      progressBaselines: {},
      workerLines: {},
      orderCrewAssignments: {},
      orderDoubleBooked: {},
      orderActualStarts: {},
    });
  });

  it('saves progress and releases crew atomically only on completion', () => {
    const job = JobId('ASSY-102');
    usePlanStore.setState({
      orderCrewAssignments: {
        [String(job)]: [
          { workerId: 'W01', fromDay: null, toDayExclusive: null },
          {
            workerId: 'W02',
            fromDay: '2026-08-31',
            toDayExclusive: '2026-09-02',
          },
        ],
      },
      orderDoubleBooked: { [String(job)]: ['W02'] },
    });
    usePlanStore.getState().startOrder(job, {
      startedAt: '2026-08-31T00:00:00.000Z',
      overrideReason: null,
      operatorIds: ['W01', 'W02'],
      operatorNames: ['Lee', 'Gate'],
    });

    usePlanStore.getState().saveProductionEntry(
      job,
      {
        ...entry(7),
        paused: false,
        pauseReason: null,
        jobCompleted: true,
        operatorIds: ['W01', 'W02'],
        operatorNames: ['Lee', 'Gate'],
        completedAt: '2026-08-31T05:30:00.000Z',
      },
      { remainingQty: 7, completedQty: 93 },
    );

    const state = usePlanStore.getState();
    expect(state.progress[String(job)]).toEqual([{ date: '2026-08-31', qty: 7 }]);
    expect(state.orderCrewAssignments[String(job)]).toBeUndefined();
    expect(state.orderCrewAssignments[String(job)]).toBeUndefined();
    expect(state.orderDoubleBooked[String(job)]).toBeUndefined();
    expect(state.production[String(job)][0].operatorIds).toEqual(['W01', 'W02']);
  });

  /*
   * What the booking cost, and the row it owns.
   *
   * Both are the store's to decide — the panel only says when Save entry was
   * pressed — so that the figure the KPI page divides by and the key the
   * SharePoint row is written under can never be worked out two different ways
   * in two different places.
   */
  it('times what a booking cost and gives it a row of its own', () => {
    const job = JobId('ASSY-106');
    const at = (hour: number, minute = 0): string =>
      new Date(2026, 7, 31, hour, minute).toISOString();
    usePlanStore.setState({
      orderCrewAssignments: crewOf({ [String(job)]: ['W01', 'W02'] }),
    });
    usePlanStore.getState().startOrder(job, {
      startedAt: at(9, 30),
      overrideReason: null,
      operatorIds: ['W01', 'W02'],
      operatorNames: ['Lee', 'Gate'],
    });

    usePlanStore.getState().saveProductionEntry(
      job,
      { ...entry(5), savedAt: at(15), operatorIds: ['W01', 'W02'] },
      { remainingQty: 20, completedQty: 0 },
    );

    const first = usePlanStore.getState().production[String(job)][0];
    // 09:30 to 15:00 is five and a half hours, less the half hour at lunch:
    // five hours each for the two of them.
    expect(first.bookedHours).toBe(10);
    expect(first.savedAt).toBe(at(15));
    expect(first.recordKey).toBeTruthy();

    // Booking again the same day runs the clock on and keeps the same row: a
    // new key each save would leave the first row behind and open another.
    usePlanStore.getState().saveProductionEntry(
      job,
      { ...entry(9), savedAt: at(15, 15), operatorIds: ['W01', 'W02'] },
      { remainingQty: 20, completedQty: 0 },
    );
    const second = usePlanStore.getState().production[String(job)][0];
    expect(second.bookedHours).toBe(10.5);
    expect(second.recordKey).toBe(first.recordKey);
  });

  it('takes support work at the hours somebody entered, not off a clock', () => {
    const job = JobId('FG-20260831-abc');
    usePlanStore.getState().startOrder(job, {
      startedAt: new Date(2026, 7, 31, 15, 0).toISOString(),
      overrideReason: null,
      operatorIds: ['W07'],
      operatorNames: ['Alex'],
    });
    usePlanStore.getState().saveProductionEntry(
      job,
      {
        ...entry(6),
        laborHours: 6,
        savedAt: new Date(2026, 7, 31, 15, 1).toISOString(),
        operatorIds: ['W07'],
      },
      { remainingQty: 6, completedQty: 0 },
    );
    // A support order is confirmed and booked in the same press, so its clock
    // would read a minute. The hours are the ones the supervisor typed.
    expect(usePlanStore.getState().production[String(job)][0].bookedHours).toBe(6);
  });

  it('takes a completion back off an order closed in error', () => {
    const job = JobId('ASSY-104');
    usePlanStore.setState({ orderCrewAssignments: crewOf({ [String(job)]: ['W01', 'W04'] }) });
    usePlanStore.getState().startOrder(job, {
      startedAt: '2026-08-31T00:00:00.000Z',
      overrideReason: null,
      operatorIds: ['W01', 'W04'],
      operatorNames: ['Lee', 'Sam'],
    });
    usePlanStore.getState().saveProductionEntry(
      job,
      {
        ...entry(7),
        paused: false,
        pauseReason: null,
        jobCompleted: true,
        operatorIds: ['W01', 'W04'],
        operatorNames: ['Lee', 'Sam'],
        completedAt: '2026-08-31T05:30:00.000Z',
      },
      { remainingQty: 7, completedQty: 93 },
    );
    expect(usePlanStore.getState().orderCrewAssignments[String(job)]).toBeUndefined();

    usePlanStore.getState().reopenOrder(job);

    const state = usePlanStore.getState();
    const booking = state.production[String(job)][0];
    expect(booking.jobCompleted).toBe(false);
    expect(booking.completedAt).toBeNull();
    // What the shift booked is left exactly as it was — the correction is made
    // in the entry form afterwards, and the usual figure is right.
    expect(booking.complete).toBe(7);
    expect(state.progress[String(job)]).toEqual([{ date: '2026-08-31', qty: 7 }]);
    // Closing the order released the crew, so reopening it puts them back —
    // as a written allocation, which is the only kind that can be added to.
    expect(
      state.orderCrewAssignments[String(job)].map((a) => a.workerId),
    ).toEqual(['W01', 'W04']);
  });

  it('invents no history for an order that was never closed', () => {
    const job = JobId('ASSY-105');
    usePlanStore.setState({ production: { [String(job)]: [entry(4)] } });
    const before = usePlanStore.getState().production;
    usePlanStore.getState().reopenOrder(job);
    expect(usePlanStore.getState().production).toBe(before);
  });

  it('keeps each person\u2019s own days on the one record of the crew', () => {
    // This used to prove that a bounded allocation stayed out of the
    // window-less mirror the store kept alongside it. There is no mirror now,
    // so what is worth proving is that one record carries both shapes at once.
    const job = JobId('SFM507569');
    usePlanStore.getState().assignWorkerWindow(
      job,
      'Bill',
      '2026-09-02',
      '2026-09-04',
    );
    usePlanStore.getState().assignWorker(job, 'Jones');

    expect(usePlanStore.getState().orderCrewAssignments[String(job)]).toEqual([
      {
        workerId: 'Bill',
        fromDay: '2026-09-02',
        toDayExclusive: '2026-09-04',
      },
      { workerId: 'Jones', fromDay: null, toDayExclusive: null },
    ]);
  });

  it('keeps the crew allocated after a normal save', () => {
    const job = JobId('ASSY-103');
    usePlanStore.setState({
      orderCrewAssignments: crewOf({ [String(job)]: ['W01'] }),
    });
    usePlanStore.getState().startOrder(job, {
      startedAt: '2026-08-31T00:00:00.000Z',
      overrideReason: null,
      operatorIds: ['W01'],
      operatorNames: ['Lee'],
    });
    usePlanStore.getState().saveProductionEntry(
      job,
      entry(2),
      { remainingQty: 10, completedQty: 0 },
    );
    expect(
      usePlanStore.getState().orderCrewAssignments[String(job)],
    ).toEqual(crewOf({ x: ['W01'] }).x);
  });

  it('records the first actual start once and preserves its crew snapshot', () => {
    const job = JobId('ASSY-104');
    const first = {
      startedAt: '2026-08-31T00:00:00.000Z',
      overrideReason: null,
      operatorIds: ['W01'],
      operatorNames: ['Lee'],
    };
    usePlanStore.getState().startOrder(job, first);
    usePlanStore.getState().startOrder(job, { ...first, startedAt: '2026-09-01T00:00:00.000Z' });
    expect(usePlanStore.getState().orderActualStarts[String(job)]).toEqual(first);
  });

  it('upserts one production record per job and day', () => {
    const job = JobId('ASSY-101');
    usePlanStore.getState().recordProduction(job, entry(4));
    usePlanStore.getState().recordProduction(job, entry(7));

    expect(usePlanStore.getState().production[String(job)]).toEqual([entry(7)]);
  });
});

describe('operator production-line placement', () => {
  beforeEach(() => {
    usePlanStore.setState({
      containers: {
        UPL_GLUING: [JobId('UPL-1')],
        ASSY: [JobId('ASSY-1')],
        TABLE: [JobId('TABLE-1')],
      },
      workerLines: {},
      orderCrewAssignments: crewOf({
        'UPL-1': ['Bill'],
        'ASSY-1': ['Bill'],
      }),
      orderActualStarts: {},
      orderDoubleBooked: { 'UPL-1': ['Bill'] },
    });
  });

  it('moves the roster and removes only off-line unstarted allocations', () => {
    usePlanStore.getState().moveWorkerToLine('Bill', 'ASSY');
    const state = usePlanStore.getState();
    expect(state.workerLines.Bill).toBe('ASSY');
    expect(state.orderCrewAssignments['UPL-1']).toEqual([]);
    expect(state.orderCrewAssignments['ASSY-1']).toEqual(crewOf({ x: ['Bill'] }).x);
    expect(state.orderDoubleBooked['UPL-1']).toBeUndefined();
  });

  it('moves a started crew without changing the recorded start snapshot', () => {
    usePlanStore.setState({
      orderActualStarts: {
        'UPL-1': {
          startedAt: '2026-09-03T07:00:00.000Z',
          overrideReason: null,
          operatorIds: ['Bill'],
          operatorNames: ['Bill'],
        },
      },
    });
    usePlanStore.getState().moveWorkerToLine('Bill', 'ASSY');
    expect(usePlanStore.getState().workerLines.Bill).toBe('ASSY');
    expect(usePlanStore.getState().orderActualStarts['UPL-1'].operatorIds).toEqual(['Bill']);
    expect(
      usePlanStore.getState().orderCrewAssignments['UPL-1'],
    ).toEqual([]);
  });
});

/*
 * The seven-ten phone call. Two things have to be true of it: the schedule
 * stops planning hours that will not be worked, and the order the person was
 * half-way through is left exactly where it is.
 */
describe('marking somebody off for the day', () => {
  // Days already past are dropped as leave is written, so the days below are
  // read from a fixed Monday rather than from whenever the suite runs.
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 14, 9, 0));
    usePlanStore.setState({
      workerOnLeave: {},
      orderCrewAssignments: crewOf({ 'ASSY-1': ['Bill', 'Ann'] }),
    });
  });

  it('records the day, and takes it back off again', () => {
    usePlanStore.getState().setWorkerOnLeave('Bill', '2026-09-18', true);
    expect(usePlanStore.getState().workerOnLeave).toEqual({
      Bill: ['2026-09-18'],
    });
    usePlanStore.getState().setWorkerOnLeave('Bill', '2026-09-18', false);
    expect(usePlanStore.getState().workerOnLeave).toEqual({});
  });

  it('never takes them off the order they were building', () => {
    usePlanStore.getState().setWorkerOnLeave('Bill', '2026-09-18', true);
    expect(
      usePlanStore.getState().orderCrewAssignments['ASSY-1'].map(
        (assignment) => assignment.workerId,
      ),
    ).toEqual(['Bill', 'Ann']);
  });

  it('holds several days, and several people, at once', () => {
    const { setWorkerOnLeave } = usePlanStore.getState();
    setWorkerOnLeave('Bill', '2026-09-18', true);
    setWorkerOnLeave('Bill', '2026-09-19', true);
    setWorkerOnLeave('Ann', '2026-09-18', true);
    expect(usePlanStore.getState().workerOnLeave).toEqual({
      Bill: ['2026-09-18', '2026-09-19'],
      Ann: ['2026-09-18'],
    });
  });
});

describe('weekend overtime approvals', () => {
  const job = JobId('ASSY-202');

  beforeEach(() => {
    usePlanStore.setState({ orderOvertime: {} });
  });

  it('is off until the supervisor approves it, and clears again', () => {
    const state = () => usePlanStore.getState();
    expect(state().orderOvertime[String(job)]).toBeUndefined();

    state().setOvertime(job, true);
    expect(state().orderOvertime[String(job)]).toBe(true);

    // Withdrawn approval leaves no trace, so nothing can read as "explicitly
    // not allowed" and be mistaken for an approval later.
    state().setOvertime(job, false);
    expect(String(job) in state().orderOvertime).toBe(false);
  });
});

/**
 * `Planning1.csv` is re-exported twice a day. Orders leave it when they finish
 * — and, from time to time, when they should not have: the BAQ was still
 * running, a filter changed, a row lost its part number on the way out.
 * Reconciling has to tell those apart, and it can only do so over time.
 */
describe('surviving a twice-daily export', () => {
  const centres = [
    { id: 'TBP', name: 'TBP', sortIndex: 1 },
    { id: 'ASSY', name: 'Assembly', sortIndex: 2 },
  ] as unknown as Parameters<
    ReturnType<typeof usePlanStore.getState>['reconcile']
  >[0];

  const job = (id: string, line: string) =>
    ({
      id: JobId(id),
      department: 'assembly',
      line,
      preferredMachine: null,
      assignedWorkers: [],
    }) as unknown as Parameters<
      ReturnType<typeof usePlanStore.getState>['reconcile']
    >[1][number];

  const planned = [job('A', 'TBP'), job('B', 'TBP'), job('C', 'ASSY')];
  const day = (iso: string) => new Date(`${iso}T09:00:00`);

  beforeEach(() => {
    usePlanStore.setState({
      containers: {},
      orderCrewAssignments: {},
      orderStarts: {},
      orderActualStarts: {},
      orderOvertime: {},
      orderDoubleBooked: {},
      progress: {},
      progressBaselines: {},
      production: {},
      lastSeen: {},
    });
    usePlanStore.getState().reconcile(centres, planned, day('2026-09-08'));
    usePlanStore.setState({
      orderCrewAssignments: crewOf({ B: ['W01', 'W02'] }),
      orderStarts: { B: '2026-09-14' },
      orderOvertime: { B: true },
    });
  });

  it('holds an absent order’s crew, start and place in the line', () => {
    const state = () => usePlanStore.getState();
    // B is missing from the next export — a partial file, not a finished job.
    state().reconcile(
      centres,
      [planned[0], planned[2]],
      day('2026-09-08'),
    );
    expect(state().orderCrewAssignments.B).toHaveLength(2);
    expect(state().orderStarts.B).toBe('2026-09-14');
    expect(state().orderOvertime.B).toBe(true);
    // And in its own place on its own line, so the row does not come back at
    // the bottom of the pool when the export is fixed.
    expect(state().containers.TBP.map(String)).toEqual(['A', 'B']);

    // The export is fixed that afternoon and nothing was lost.
    state().reconcile(centres, planned, day('2026-09-08'));
    expect(state().containers.TBP.map(String)).toEqual(['A', 'B']);
    expect(state().orderStarts.B).toBe('2026-09-14');
  });

  it('Reset plan lets go of every placement, start, crew and approval, and keeps the floor and its records', () => {
    const state = () => usePlanStore.getState();
    // B moved by hand to Assembly, and C to the pool; Tom on Table's lane; a booking.
    usePlanStore.setState({
      containers: { TBP: ['A'], ASSY: ['B'], __pool__: ['C'] } as never,
      pooledByHand: ['C'],
      orderDoubleBooked: { B: ['W02'] },
      workerLines: { W09: 'TABLE' },
      workerOnLeave: { W09: ['2026-09-09'] },
      production: { A: [entry(5)] },
    });
    state().resetPlan();
    state().reconcile(centres, planned, day('2026-09-08'));
    expect(state().containers.TBP.map(String)).toEqual(['A', 'B']);
    expect(state().containers.ASSY.map(String)).toEqual(['C']);
    expect(state().orderStarts).toEqual({});
    expect(state().orderCrewAssignments).toEqual({});
    expect(state().orderOvertime).toEqual({});
    expect(state().orderDoubleBooked).toEqual({});
    expect(state().pooledByHand).toEqual([]);
    expect(state().workerLines).toEqual({ W09: 'TABLE' });
    expect(state().workerOnLeave).toEqual({ W09: ['2026-09-09'] });
    expect(state().production.A).toHaveLength(1);
  });

  it('lets go of an order once it has been gone a fortnight', () => {
    const state = () => usePlanStore.getState();
    const without = [planned[0], planned[2]];
    state().reconcile(centres, without, day('2026-09-21'));
    expect(state().orderStarts.B).toBe('2026-09-14');
    expect(state().containers.TBP.map(String)).toEqual(['A', 'B']);

    // Fifteen days after it was last exported.
    state().reconcile(centres, without, day('2026-09-23'));
    expect('B' in state().orderStarts).toBe(false);
    expect('B' in state().orderCrewAssignments).toBe(false);
    expect(state().containers.TBP.map(String)).toEqual(['A']);
    expect('B' in state().lastSeen).toBe(false);
  });

  it('files a genuinely new order onto its own line and keeps the rest', () => {
    const state = () => usePlanStore.getState();
    state().reconcile(
      centres,
      [...planned, job('D', 'TBP')],
      day('2026-09-08'),
    );
    expect(state().containers.TBP.map(String)).toEqual(['A', 'B', 'D']);
    expect(state().orderStarts.B).toBe('2026-09-14');
  });

  it('gives a plan saved before absences were recorded the same fortnight', () => {
    const state = () => usePlanStore.getState();
    usePlanStore.setState({ lastSeen: {} });
    state().reconcile(centres, [planned[0]], day('2026-09-08'));
    expect(state().orderStarts.B).toBe('2026-09-14');
    expect(state().lastSeen.B).toBe('2026-09-08');
  });
});

/**
 * The pool is for orders a person took off the schedule. One that only sat
 * there because no line was known when it arrived goes onto its line as soon
 * as the export gives it one.
 */
describe('what stays in the pool', () => {
  const centres = [
    { id: 'TBP', name: 'TBP', sortIndex: 1 },
    { id: 'ASSY', name: 'Assembly', sortIndex: 2 },
  ] as unknown as Parameters<ReturnType<typeof usePlanStore.getState>['reconcile']>[0];
  const job = (id: string, line: string | null) =>
    ({ id: JobId(id), department: 'assembly', line, preferredMachine: null, assignedWorkers: [] }) as unknown as Parameters<
      ReturnType<typeof usePlanStore.getState>['reconcile']
    >[1][number];
  const day = new Date('2026-10-14T09:00:00');
  const state = () => usePlanStore.getState();

  beforeEach(() => {
    usePlanStore.setState({ containers: {}, lastSeen: {}, pooledByHand: [], orderStarts: {}, lineLayoutVersion: 0 });
  });

  it('files an order the pool held for want of a line onto the line it now has', () => {
    // A plan saved when SUNF0000000207 had no line: it went to the pool.
    state().reconcile(centres, [job('SUNF0000000207', null), job('A', 'TBP')], day);
    expect(state().containers.__pool__.map(String)).toEqual(['SUNF0000000207']);
    // The next export (or the order type) gives it one.
    state().reconcile(centres, [job('SUNF0000000207', 'ASSY'), job('A', 'TBP')], day);
    expect(state().containers.__pool__).toEqual([]);
    expect(state().containers.ASSY.map(String)).toEqual(['SUNF0000000207']);
  });

  it('keeps an order a person dropped in the pool there, and lets it go again when moved out', () => {
    state().reconcile(centres, [job('A', 'TBP'), job('B', 'TBP')], day);
    state().moveJob(JobId('B'), '__pool__');
    state().reconcile(centres, [job('A', 'TBP'), job('B', 'TBP')], day);
    expect(state().containers.__pool__.map(String)).toEqual(['B']);
    expect(state().pooledByHand).toEqual(['B']);

    state().moveJob(JobId('B'), 'TBP');
    expect(state().pooledByHand).toEqual([]);
    state().reconcile(centres, [job('A', 'TBP'), job('B', 'TBP')], day);
    expect(state().containers.TBP.map(String)).toEqual(['A', 'B']);
  });

  it('does not take a card picked up in the pool and put down there again for one taken off a line', () => {
    state().reconcile(centres, [job('SUNF1', null)], day);
    state().moveJob(JobId('SUNF1'), '__pool__');
    expect(state().pooledByHand).toEqual([]);
    // So the day it has a line, it goes onto it.
    state().reconcile(centres, [job('SUNF1', 'ASSY')], day);
    expect(state().containers.ASSY.map(String)).toEqual(['SUNF1']);
  });

  it('drops the by-hand flags of a plan saved before they could be trusted, once', () => {
    // As stored by the build before: both orders flagged, though only a card
    // let go in the strip had done it.
    usePlanStore.setState({
      containers: { __pool__: [JobId('A'), JobId('B')] },
      pooledByHand: ['A', 'B'],
      lineLayoutVersion: 1,
    });
    state().reconcile(centres, [job('A', 'TBP'), job('B', 'ASSY')], day);
    expect(state().containers.__pool__).toEqual([]);
    expect(state().containers.TBP.map(String)).toEqual(['A']);
    expect(state().containers.ASSY.map(String)).toEqual(['B']);
    // From here a person's decision holds.
    state().moveJob(JobId('B'), '__pool__');
    state().reconcile(centres, [job('A', 'TBP'), job('B', 'ASSY')], day);
    expect(state().containers.__pool__.map(String)).toEqual(['B']);
  });

  it('keeps the plan layout version when the shift-records half of a plan is read in', () => {
    state().reconcile(centres, [job('B', 'TBP')], day);
    state().moveJob(JobId('B'), '__pool__');
    // The planning half carries the version; the records half does not.
    state().setAssemblyPlan({ lineLayoutVersion: state().lineLayoutVersion, pooledByHand: ['B'] });
    state().setAssemblyPlan({ lastSeen: state().lastSeen });
    state().reconcile(centres, [job('B', 'TBP')], day);
    expect(state().containers.__pool__.map(String)).toEqual(['B']);
  });

  it('remembers who pooled an order across a save and a reload', () => {
    state().reconcile(centres, [job('B', 'TBP')], day);
    state().moveJob(JobId('B'), '__pool__');
    const saved = state().pooledByHand;
    usePlanStore.setState({ pooledByHand: [] });
    state().setAssemblyPlan({ pooledByHand: saved });
    state().reconcile(centres, [job('B', 'TBP')], day);
    expect(state().containers.__pool__.map(String)).toEqual(['B']);
  });
});

describe('setOrderStarts', () => {
  beforeEach(() => {
    usePlanStore.setState({ orderStarts: { KEEP: '2026-09-14T07:00:00.000Z', GONE: '2026-09-15T07:00:00.000Z' } });
  });

  it('pins and releases several orders in one write, leaving the rest alone', () => {
    let writes = 0;
    const off = usePlanStore.subscribe(() => { writes++; });
    usePlanStore.getState().setOrderStarts({ NEW: '2026-09-16T07:00:00.000Z', GONE: null });
    off();
    expect(writes).toBe(1);
    expect(usePlanStore.getState().orderStarts).toEqual({
      KEEP: '2026-09-14T07:00:00.000Z',
      NEW: '2026-09-16T07:00:00.000Z',
    });
  });
});
