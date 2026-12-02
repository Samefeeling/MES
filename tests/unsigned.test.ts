import { describe, expect, it } from 'vitest';
import { markUnsignedLines, shiftsAwaitingSignOff, unsignedLabel, unsignedTuples } from '../src/core/unsigned';
import { rec } from './helpers';

const DAY = '2026-11-24-Day';
const AFT = '2026-11-24-Afternoon';

describe('unsigned order-shifts', () => {
  it('names an order left unsigned beside one of the same shift that was signed', () => {
    const rows = [
      rec({ machineCode: '1600T', shiftId: DAY, jobNumber: 'J1', slotIndex: 0, statusCode: 'R', locked: true }),
      rec({ machineCode: '1600T', shiftId: DAY, jobNumber: 'J2', slotIndex: 8, statusCode: 'R', operator: 'Joe' }),
    ];
    expect(unsignedTuples(rows)).toEqual([{ machineCode: '1600T', shiftId: DAY, jobNumber: 'J2' }]);
    // The shift as a whole is not waiting: one of its orders is signed.
    expect([...shiftsAwaitingSignOff(rows, unsignedTuples(rows))]).toEqual([]);
  });

  it('the order typed without its prefix is the signed order, not unsigned work', () => {
    const rows = [
      rec({ machineCode: '850T', shiftId: DAY, jobNumber: 'SFM508308', slotIndex: 0, statusCode: 'R', locked: true }),
      rec({ machineCode: '850T', shiftId: DAY, jobNumber: '508308', slotIndex: 0, statusCode: 'R', operator: 'Tin' }),
      // Another press, or another shift: not covered by that sign-off.
      rec({ machineCode: '550T', shiftId: DAY, jobNumber: '508308', slotIndex: 0, statusCode: 'R', operator: 'Tin' }),
      rec({ machineCode: '850T', shiftId: AFT, jobNumber: '508308', slotIndex: 0, statusCode: 'R', operator: 'Tin' }),
    ];
    expect(unsignedTuples(rows)).toEqual([
      { machineCode: '850T', shiftId: AFT, jobNumber: '508308' },
      { machineCode: '550T', shiftId: DAY, jobNumber: '508308' },
    ]);
  });

  it('a shift with nothing signed is waiting as a whole', () => {
    const rows = [rec({ machineCode: '1600T', shiftId: AFT, jobNumber: 'J3', slotIndex: 0, statusCode: '', countStart: 5, supervisor: 'Sue' })];
    expect([...shiftsAwaitingSignOff(rows, unsignedTuples(rows))]).toEqual([AFT]);
  });

  it('a sheet with a name and no production is not unsigned work', () => {
    const rows = [rec({ shiftId: DAY, jobNumber: 'J4', slotIndex: 0, statusCode: '', operator: 'Joe' })];
    expect(unsignedTuples(rows)).toEqual([]);
  });

  it('drops a sheet nobody chose an Operator or Supervisor on', () => {
    const rows = [rec({ shiftId: DAY, jobNumber: 'J7', slotIndex: 0, statusCode: 'R', countStart: 3 })];
    expect(unsignedTuples(rows)).toEqual([]);
  });

  it('drops a sheet with no Machine Status 8 h after its shift ended, and keeps one with a status', () => {
    const end = new Date('2026-11-24T15:00:00');
    const shiftEnd = (): Date => end;
    const rows = [
      rec({ shiftId: DAY, jobNumber: 'J8', slotIndex: 0, statusCode: '', countStart: 3, operator: 'Joe' }),
      rec({ shiftId: DAY, jobNumber: 'J9', slotIndex: 0, statusCode: 'R', operator: 'Joe' }),
    ];
    const at = (h: number) => unsignedTuples(rows, () => true, { shiftEnd, now: new Date(end.getTime() + h * 3_600_000) }).map((t) => t.jobNumber);
    expect(at(7.5)).toEqual(['J8', 'J9']);
    expect(at(8.5)).toEqual(['J9']);
  });

  it('keeps only the shifts asked for (the finished ones)', () => {
    const rows = [
      rec({ shiftId: DAY, jobNumber: 'J5', slotIndex: 0, statusCode: 'R', operator: 'Joe' }),
      rec({ shiftId: AFT, jobNumber: 'J6', slotIndex: 0, statusCode: 'R', operator: 'Joe' }),
    ];
    expect(unsignedTuples(rows, (sid) => sid === DAY).map((t) => t.jobNumber)).toEqual(['J5']);
  });

  it('marks the plan line of the unsigned order only', () => {
    const lines = [
      { machineCode: '1600T', shiftId: DAY, jobNumber: 'J1' },
      { machineCode: '1600T', shiftId: DAY, jobNumber: 'j2' },
    ];
    const marked = markUnsignedLines(lines, [{ machineCode: '1600T', shiftId: DAY, jobNumber: 'J2' }]);
    expect(marked.map((l) => !!(l as { unsigned?: boolean }).unsigned)).toEqual([false, true]);
  });

  it('labels a tuple for the tooltip', () => {
    expect(unsignedLabel({ machineCode: '1600T', shiftId: DAY, jobNumber: 'J2' })).toBe('24/11 Day · 1600T · J2');
    expect(unsignedLabel({ machineCode: '1600T', shiftId: DAY, jobNumber: 'J2' }, false)).toBe('24/11 Day · J2');
  });
});
