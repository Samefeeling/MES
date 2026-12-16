import { describe, expect, it } from 'vitest';
import { NO_DIE, NO_REJECT_FILTER, rejectFilterOptions, rejectParetoOf } from '../src/core/reject-pareto';
import { axisBreak } from '../src/ui/charts';
import type { RejectEvent } from '../src/types';

const ev = (machineCode: string, jobNumber: string, code: string, qty: number, status: RejectEvent['status'], shift: RejectEvent['shift'] = 'Day'): RejectEvent => ({
  machineCode, day: '2026-12-15', shift, jobNumber, code, qty, status,
});
const events = [
  ev('550T', 'J1', 'SHORT', 10, 'R'),
  ev('550T', 'J1', 'FLASH', 4, 'S', 'Night'),
  ev('850T', 'J2', 'SHORT', 3, 'R', 'Afternoon'),
  ev('850T', 'J9', 'BURN', 2, 'C'),
];
const dieByJob = new Map([['J1', 'D-100'], ['J2', 'D-200']]);

describe('the Reject Pareto built on the page', () => {
  it('unfiltered, it is every entry by code, with its shift and status splits', () => {
    const out = rejectParetoOf(events, NO_REJECT_FILTER, dieByJob, (c) => c.toLowerCase());
    expect(out.map((s) => [s.code, s.value])).toEqual([['SHORT', 13], ['FLASH', 4], ['BURN', 2]]);
    expect(out[0]).toMatchObject({ label: 'short', byShift: { Day: 10, Afternoon: 3, Night: 0 }, byStatus: { R: 13 } });
  });

  it('narrows by press, die and machine status together', () => {
    expect(rejectParetoOf(events, { ...NO_REJECT_FILTER, machine: '850t' }, dieByJob, (c) => c).map((s) => s.code)).toEqual(['SHORT', 'BURN']);
    expect(rejectParetoOf(events, { ...NO_REJECT_FILTER, die: 'D-100' }, dieByJob, (c) => c).map((s) => s.value)).toEqual([10, 4]);
    expect(rejectParetoOf(events, { ...NO_REJECT_FILTER, die: NO_DIE }, dieByJob, (c) => c).map((s) => s.code)).toEqual(['BURN']);
    expect(rejectParetoOf(events, { machine: '550T', die: 'D-100', status: 'R' }, dieByJob, (c) => c)).toMatchObject([{ code: 'SHORT', value: 10 }]);
    expect(rejectParetoOf(events, { machine: '850T', die: 'D-100', status: '' }, dieByJob, (c) => c)).toEqual([]);
  });

  it('offers in each filter only what the other two leave, and keeps the choice made', () => {
    const opts = rejectFilterOptions(events, { ...NO_REJECT_FILTER, machine: '850T' }, dieByJob, ['850T', '550T']);
    // Machines ignore their own filter, in the floor's order.
    expect(opts.machines).toEqual(['850T', '550T']);
    expect(opts.dies).toEqual(['D-200', NO_DIE]);
    expect(opts.statuses).toEqual(['R', 'C']);
    const stale = rejectFilterOptions(events, { ...NO_REJECT_FILTER, die: 'D-999' }, dieByJob);
    expect(stale.dies).toContain('D-999');
  });
});

describe('the Output chart cuts its axis over 5000', () => {
  it('scales to the tallest bar under the limit when some are over it', () => {
    expect(axisBreak([1200, 2600, 14000], 5000)).toBe(3000);
    expect(axisBreak([4900, 9000], 5000)).toBe(5000);
  });
  it('does nothing when no bar is over, or every bar is', () => {
    expect(axisBreak([1200, 4999], 5000)).toBeNull();
    expect(axisBreak([6000, 9000, 0], 5000)).toBeNull();
    expect(axisBreak([6000], undefined)).toBeNull();
  });
});
