import { describe, expect, it } from 'vitest';
import { breakdownStops, currentStop, durationText, isSafetyCode, pressRunHours, reliabilityOf } from '../src/core/stops';
import { lastShiftHasNews, lastShiftOf, lastShiftStamp } from '../src/core/shift-handover';
import type { ProductionRecord } from '../src/types';

const slot = (shiftId: string, slotIndex: number, statusCode: string, more: Partial<ProductionRecord> = {}): ProductionRecord =>
  ({ machineCode: '1600T', jobNumber: 'J1', shiftId, slotIndex, statusCode, bdIssue: '', bdCause: '', rejectCount: 0, ...more }) as ProductionRecord;

const DAY = '2026-11-16-Day';
const AFT = '2026-11-16-Afternoon';
const bd = (code: string, more: Partial<ProductionRecord> = {}) => ({ bdIssue: code, ...more });

describe('breakdownStops', () => {
  it('joins half-hours that follow each other, over the shift change and a change of order', () => {
    const stops = breakdownStops([
      slot(AFT, 0, 'B', bd('MEC-11', { jobNumber: 'J2' })),
      slot(DAY, 15, 'B', bd('MEC-11')),
      slot(DAY, 14, 'B', bd('MEC-11')),
    ]);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ hours: 1.5, code: 'MEC-11', shiftId: DAY });
  });

  it('counts a half-hour on two co-running sheets once, and keeps the copy that names a cause', () => {
    const stops = breakdownStops([slot(DAY, 3, 'B', { jobNumber: 'J1' }), slot(DAY, 3, 'B', bd('ELE-03', { jobNumber: 'J2' }))]);
    expect(stops.map((s) => [s.code, s.hours])).toEqual([['ELE-03', 0.5]]);
  });

  it('starts a new stop on a gap, another code or another press', () => {
    const stops = breakdownStops([
      slot(DAY, 0, 'B', bd('MEC-11')),
      slot(DAY, 1, 'B', bd('SAF-03')),
      slot(DAY, 3, 'B', bd('SAF-03')),
      slot(DAY, 1, 'B', { bdIssue: 'SAF-03', machineCode: '850T' }),
    ]);
    expect(stops).toHaveLength(4);
  });
});

describe('reliabilityOf', () => {
  it('is hours a stop and running between stops, with safety stops left out', () => {
    const records = [
      slot(DAY, 0, 'B', bd('MEC-11')),
      slot(DAY, 1, 'B', bd('MEC-11')),
      slot(DAY, 2, 'R'),
      slot(DAY, 2, 'R', { jobNumber: 'J2' }),
      slot(DAY, 3, 'R'),
      slot(DAY, 4, 'B', bd('HYD-02')),
      slot(DAY, 5, 'B', bd('SAF-01')),
    ];
    expect(pressRunHours(records).get('1600T')).toBe(1);
    expect(reliabilityOf(breakdownStops(records), 1)).toEqual({ stops: 2, downHrs: 1.5, mttrHrs: 0.75, mtbfHrs: 0.5 });
    expect(reliabilityOf([], 8)).toEqual({ stops: 0, downHrs: 0, mttrHrs: null, mtbfHrs: null });
  });

  it('knows a safety code from the rest', () => {
    expect([isSafetyCode('SAF-03'), isSafetyCode(' saf-1'), isSafetyCode('SAFE'), isSafetyCode('MEC-11'), isSafetyCode(undefined)]).toEqual([
      true, true, false, false, false,
    ]);
  });
});

describe('currentStop', () => {
  const at = (h: number, m: number) => new Date(2026, 10, 16, h, m);

  it('counts from the half-hour the stop was first recorded in', () => {
    expect(currentStop('RRBBB···········', DAY, at(9, 10))).toMatchObject({ status: 'B', minutes: 70, atLeast: false, stale: false });
  });
  it('says at least when the shift opened on it, and when nothing was recorded lately', () => {
    expect(currentStop('BB··············', DAY, at(9, 10))).toMatchObject({ minutes: 130, atLeast: true, stale: true });
  });
  it('is nothing while the press runs, waits or has recorded nothing, or outside the shift', () => {
    expect(currentStop('BBR·············', DAY, at(8, 10))).toBeNull();
    expect(currentStop('MMM·············', DAY, at(8, 10))).toBeNull();
    expect(currentStop('················', DAY, at(8, 10))).toBeNull();
    expect(currentStop('BBB·············', DAY, at(18, 0))).toBeNull();
  });
  it('writes a duration the way it is said', () => {
    expect([durationText(40), durationText(60), durationText(95)]).toEqual(['40 min', '1 h', '1 h 35 min']);
  });
});

describe('lastShiftOf', () => {
  const note = (o: object) => JSON.stringify({ machine: '', mold: '', material: '', method: '', ...o });

  it('gathers notes once, breakdowns by code with safety first, and how it ended', () => {
    const s = lastShiftOf(
      [
        slot(DAY, 0, 'R', { handoverNote: note({ mold: 'slide sticking' }), operator: 'A' }),
        slot(DAY, 0, 'R', { jobNumber: 'J2', handoverNote: note({ mold: 'slide sticking' }) }),
        slot(DAY, 1, 'B', bd('MEC-11')),
        slot(DAY, 2, 'B', bd('MEC-11')),
        slot(DAY, 5, 'B', bd('SAF-01')),
        slot(DAY, 9, 'D', { jobNumber: 'J3' }),
        slot(AFT, 0, 'R', { handoverNote: note({ mold: 'not this one' }) }),
      ],
      DAY,
    );
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0]).toMatchObject({ operator: 'A', note: { mold: 'slide sticking' } });
    expect(s.breakdowns.map((b) => [b.code, b.hours, b.safety])).toEqual([['SAF-01', 0.5, true], ['MEC-11', 1, false]]);
    expect([s.lastStatus, s.lastJob]).toEqual(['D', 'J3']);
    expect(lastShiftHasNews(s)).toBe(true);
  });

  it('has no news after a clean shift, and a new stamp once something is added', () => {
    const clean = lastShiftOf([slot(DAY, 0, 'R', { handoverNote: '{}' })], DAY);
    expect(lastShiftHasNews(clean)).toBe(false);
    expect(lastShiftHasNews(lastShiftOf([], DAY))).toBe(false);
    const later = lastShiftOf([slot(DAY, 0, 'R', { handoverNote: note({ method: 'hold 2 s longer' }) })], DAY);
    expect(lastShiftStamp(later)).not.toBe(lastShiftStamp(clean));
  });
});
