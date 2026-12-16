import { describe, expect, it } from 'vitest';
import { NO_CHART_FILTER, NO_DIE, dieRanking, downtimeParetoOf, inChartFilter, nextPick, rejectParetoOf, sortDies } from '../src/core/reject-pareto';
import { axisBreak } from '../src/ui/charts';
import type { DowntimeEvent, RejectEvent } from '../src/types';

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
const f = (machines: string[], dies: string[] = []) => ({ machines: new Set(machines), dies: new Set(dies) });

describe('the Paretos under the chart filter', () => {
  it('unfiltered, the Reject Pareto is every entry by code, with its shift and status splits', () => {
    const out = rejectParetoOf(events, NO_CHART_FILTER, dieByJob, (c) => c.toLowerCase());
    expect(out.map((s) => [s.code, s.value])).toEqual([['SHORT', 13], ['FLASH', 4], ['BURN', 2]]);
    expect(out[0]).toMatchObject({ label: 'short', byShift: { Day: 10, Afternoon: 3, Night: 0 }, byStatus: { R: 13 } });
  });

  it('narrows to several presses and several dies', () => {
    expect(rejectParetoOf(events, f(['850t']), dieByJob, (c) => c).map((s) => s.code)).toEqual(['SHORT', 'BURN']);
    expect(rejectParetoOf(events, f(['550T', '850T'], ['D-100', 'D-200']), dieByJob, (c) => c).map((s) => [s.code, s.value])).toEqual([['SHORT', 13], ['FLASH', 4]]);
    expect(rejectParetoOf(events, f([], [NO_DIE]), dieByJob, (c) => c).map((s) => s.code)).toEqual(['BURN']);
    expect(rejectParetoOf(events, f(['850T'], ['D-100']), dieByJob, (c) => c)).toEqual([]);
  });

  it('splits each code by the die its rejects came off, and ranks the dies', () => {
    const out = rejectParetoOf(events, NO_CHART_FILTER, dieByJob, (c) => c);
    expect(out[0]).toMatchObject({ code: 'SHORT', byDie: { 'D-100': 10, 'D-200': 3 } });
    expect(out.find((s) => s.code === 'BURN')!.byDie).toEqual({ [NO_DIE]: 2 });
    expect(dieRanking(out)).toEqual([{ die: 'D-100', qty: 14 }, { die: 'D-200', qty: 3 }, { die: NO_DIE, qty: 2 }]);
  });

  it('the Downtime Pareto the same way, in hours per BDCode', () => {
    const bd = (machineCode: string, jobNumber: string, code: string, hours: number): DowntimeEvent => ({ machineCode, day: '2026-12-15', jobNumber, code, hours });
    const rows = [bd('550T', 'J1', 'MEC-11', 1.5), bd('850T', 'J2', 'MEC-11', 2), bd('850T', 'J2', 'ELE-02', 0.5)];
    expect(downtimeParetoOf(rows, NO_CHART_FILTER, dieByJob, (c) => c).map((s) => [s.code, s.value])).toEqual([['MEC-11', 3.5], ['ELE-02', 0.5]]);
    expect(downtimeParetoOf(rows, f([], ['D-100']), dieByJob, (c) => c).map((s) => [s.code, s.value])).toEqual([['MEC-11', 1.5]]);
  });
});

describe('picking chips', () => {
  it('from All, a chip narrows to it; then each adds or takes itself away; all of them is All again', () => {
    const present = ['550T', '850T', '1600T'];
    let p = nextPick(new Set(), '850T', present);
    expect([...p]).toEqual(['850T']);
    p = nextPick(p, '550T', present);
    expect([...p].sort()).toEqual(['550T', '850T']);
    expect(nextPick(p, '1600T', present).size).toBe(0);
    expect(nextPick(new Set(['850T']), '850T', present).size).toBe(0);
    expect(nextPick(p, '', present).size).toBe(0);
  });
  it('a press and order are inside the filter by press and die', () => {
    expect(inChartFilter('550t', 'J1', f(['550T'], ['D-100']), dieByJob)).toBe(true);
    expect(inChartFilter('550T', 'J9', f(['550T'], ['D-100']), dieByJob)).toBe(false);
    expect(sortDies(['D-20', NO_DIE, 'D-3'])).toEqual(['D-3', 'D-20', NO_DIE]);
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
