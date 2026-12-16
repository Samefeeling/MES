import { describe, expect, it } from 'vitest';
import { chartBuckets, efficiencySeries, personEfficiency } from '../src/core/assembly-efficiency';
import { historyGroup, type HistoryRow } from '../src/core/assembly-history';
import type { CompletedOrderDay } from '../src/core/assembly-completions';
import type { AttendanceEntry } from '../src/core/attendance';
import { QUIET_MS, refreshDue, refreshMinutes } from '../src/ui/auto-update';

describe('chartBuckets', () => {
  it('days for a month (31 days) or less, a weekend day only when something happened on it', () => {
    const { grain, buckets } = chartBuckets('2026-11-20', '2026-11-23', (d) => d === '2026-11-21');
    expect(grain).toBe('day');
    expect(buckets.map((b) => b.label)).toEqual(['Fri 20/11', 'Sat 21/11', 'Mon 23/11']);
  });

  it('still days for a whole 31-day month, weeks from 32 days', () => {
    const month = chartBuckets('2026-12-01', '2026-12-31');
    expect(month.grain).toBe('day');
    // The 23 weekdays of December 2026.
    expect(month.buckets).toHaveLength(23);
    expect(chartBuckets('2026-11-30', '2026-12-31').grain).toBe('week');
  });

  it('weeks up to half a year, the part weeks marked', () => {
    const { grain, buckets } = chartBuckets('2026-10-14', '2026-11-16');
    expect(grain).toBe('week');
    expect(buckets.map((b) => [b.key, b.from, b.to, b.partial])).toEqual([
      ['2026-10-12', '2026-10-14', '2026-10-18', true],
      ['2026-10-19', '2026-10-19', '2026-10-25', false],
      ['2026-10-26', '2026-10-26', '2026-11-01', false],
      ['2026-11-02', '2026-11-02', '2026-11-08', false],
      ['2026-11-09', '2026-11-09', '2026-11-15', false],
      ['2026-11-16', '2026-11-16', '2026-11-16', true],
    ]);
  });

  it('months beyond, across the turn of a year', () => {
    const { grain, buckets } = chartBuckets('2026-05-04', '2027-01-10');
    expect(grain).toBe('month');
    expect(buckets.map((b) => b.label)).toEqual(['May 26', 'Jun 26', 'Jul 26', 'Aug 26', 'Sep 26', 'Oct 26', 'Nov 26', 'Dec 26', 'Jan 27']);
    expect(buckets[0]).toMatchObject({ from: '2026-05-04', to: '2026-05-31', partial: true });
    expect(buckets[8]).toMatchObject({ from: '2027-01-01', to: '2027-01-10', partial: true });
    expect(buckets[7].partial).toBe(false);
  });

  it('nothing for a range that is not one', () => {
    expect(chartBuckets('2026-11-22', '2026-11-01').buckets).toEqual([]);
  });
});

/** The full weeks of 2 and 9 November, as the chart buckets a range longer than a month. */
const novWeeks = () => chartBuckets('2026-10-12', '2026-11-15').buckets.filter((b) => b.key >= '2026-11-02');

describe('efficiency: timesheet hours where there are timesheets, people × 8 h where not', () => {
  const csv = (day: string, planner: string, stdHours: number): HistoryRow => ({ day, planner, stdHours, group: historyGroup(planner) });
  const done = (day: string, line: string, people: string[], stdHours = 10): CompletedOrderDay => ({
    job: `J-${day}-${line}`, day, line, partNum: '', description: '', qty: 1, stdHours, due: null, onTime: null, finished: true, people, temps: [], confirmedBy: '',
  });
  const att = (employeeId: string, day: string, hours: number): AttendanceEntry => ({ employeeId, name: employeeId, day, hours, kind: 'direct', workType: 'Ordinary', location: 'x / Assembly Direct' });
  const groups: Record<string, ReturnType<typeof historyGroup>> = { a: 'Assembly', t: 'Table' };
  // Week of 2 Nov has a timesheet; the week of 9 Nov has none.
  const input = {
    rows: [csv('2026-11-03', 'ASSY', 15), csv('2026-11-03', 'TABLE', 6), csv('2026-11-10', 'ASSY', 12), csv('2026-11-10', 'PMD', 99)],
    done: [done('2026-11-03', 'Assembly', ['Ana', 'Bo']), done('2026-11-10', 'Assembly', ['Ana', 'Bo']), done('2026-11-10', 'UPL-Gluing', ['Cy'])],
    attendance: [att('a', '2026-11-03', 7.6), att('a', '2026-11-03', 7.6), att('t', '2026-11-03', 7.6), att('a', '2026-11-10', 99)],
    covered: new Set(['2026-11-02']),
    groupOf: (id: string) => groups[id] ?? null,
  };

  it('by week', () => {
    const buckets = novWeeks();
    const out = efficiencySeries(input, buckets);
    const assy = out.lines.find((l) => l.name === 'Assembly')!.points;
    expect(assy[0]).toEqual({ stdHours: 15, timesheetHours: 15.2, estimatedHours: 0, tempHours: 0, efficiency: 99, basis: 'timesheet' });
    // No timesheet: Ana and Bo confirmed that day → 2 × 8 h; the timesheet line of an uncovered week is ignored.
    expect(assy[1]).toEqual({ stdHours: 12, timesheetHours: 0, estimatedHours: 16, tempHours: 0, efficiency: 75, basis: 'estimate' });
    // UPL: hours (Cy × 8) but no Std h in the export.
    expect(out.lines.find((l) => l.name === 'UPL')!.points[1]).toMatchObject({ stdHours: 0, estimatedHours: 8, efficiency: 0 });
    // The floor: PMD out; 3 people on the 10th.
    expect(out.floor.map((p) => [p.stdHours, p.timesheetHours + p.estimatedHours, p.basis])).toEqual([
      [21, 22.8, 'timesheet'],
      [12, 24, 'estimate'],
    ]);
  });

  describe('a person on two lines in a day: the lines add up to the floor', () => {
    const day = '2026-11-10';
    const [bucket] = chartBuckets(day, day).buckets;
    const run = (rows: CompletedOrderDay[]) => {
      const out = efficiencySeries({ ...input, rows: null, done: rows }, [bucket]);
      const est = (name: string) => out.lines.find((l) => l.name === name)?.points[0].estimatedHours ?? 0;
      return { assy: est('Assembly'), table: est('Table'), floor: out.floor[0].estimatedHours };
    };

    it('alone on one line: that line at 100% first, the rest to the line shared with others', () => {
      // Yen alone on Assembly (3 Std h) → 3 h there, 5 h on Table beside Bo (8 h).
      expect(run([done(day, 'Assembly', ['Yen'], 3), done(day, 'Table', ['Yen', 'Bo'], 18)])).toEqual({ assy: 3, table: 13, floor: 16 });
    });

    it('alone on both and needing more than 8 h between them: split by Std h, both at the same efficiency', () => {
      // 2 + 9 Std h over 8 h → 1.45 h and 6.55 h, both 138%.
      const day2 = run([done(day, 'Assembly', ['Yen'], 2), done(day, 'Table', ['Yen'], 9)]);
      expect(day2).toEqual({ assy: 1.5, table: 6.5, floor: 8 });
      const out = efficiencySeries({ ...input, rows: null, done: [done(day, 'Assembly', ['Yen'], 2), done(day, 'Table', ['Yen'], 9)] }, [bucket]);
      expect(out.lines.map((l) => l.points[0].efficiency)).toEqual([138, 138]);
    });

    it('alone on a line needing more than 8 h, and on a shared one: by their Std h on each', () => {
      // Yen: 9 Std h alone on Assembly, half of 6 on Table → 8 × 9/12 and 8 × 3/12; Bo 8 h on Table.
      expect(run([done(day, 'Assembly', ['Yen'], 9), done(day, 'Table', ['Yen', 'Bo'], 6)])).toEqual({ assy: 6, table: 10, floor: 16 });
    });

    it('alone on both and needing less: each at 100%, the rest spread by orders', () => {
      // 1 + 2 Std h; 5 h left over, one order each → 2.5 h more on each.
      expect(run([done(day, 'Assembly', ['Yen'], 1), done(day, 'Table', ['Yen'], 2)])).toEqual({ assy: 3.5, table: 4.5, floor: 8 });
    });

    it('not alone anywhere: by the orders on each line, not by Std h', () => {
      // Yen: one order on Assembly, two on Table → 2.7 h and 5.3 h; Bo 8 h on Table, Cy on Assembly.
      expect(
        run([done(day, 'Assembly', ['Yen', 'Cy'], 3), done(day, 'Table', ['Yen', 'Bo'], 18), done(day, 'Table', ['Yen', 'Bo'], 4)]),
      ).toEqual({ assy: 10.7, table: 13.3, floor: 24 });
    });

    it('a temp on the line means they were not alone', () => {
      const withTemp = { ...done(day, 'Assembly', ['Yen'], 3), temps: [{ name: 'Sam', hours: 4 }] };
      // By orders: 4 h each for Yen.
      expect(run([withTemp, done(day, 'Table', ['Yen', 'Bo'], 18)])).toEqual({ assy: 4, table: 12, floor: 16 });
    });
  });

  it('a bucket across both kinds of day says it is mixed', () => {
    const month = chartBuckets('2026-05-01', '2026-11-30').buckets.find((b) => b.key === '2026-11-01')!;
    const p = efficiencySeries(input, [month]).floor[0];
    expect(p).toMatchObject({ stdHours: 33, timesheetHours: 22.8, estimatedHours: 24, basis: 'mixed', efficiency: 71 });
  });

  it('without the export, the standard hours of the confirmed completions', () => {
    const buckets = novWeeks();
    const out = efficiencySeries({ ...input, rows: null }, buckets);
    expect(out.floor.map((p) => p.stdHours)).toEqual([10, 20]);
  });

  it("a person: their share over their timesheet hours, else 8 h a day they are named", () => {
    const buckets = novWeeks();
    expect(personEfficiency(input, buckets, 'ana', 'a').map((p) => [p.stdHours, p.timesheetHours, p.estimatedHours, p.basis])).toEqual([
      [5, 15.2, 0, 'timesheet'],
      [5, 0, 8, 'estimate'],
    ]);
    // No payroll id: always the estimate.
    expect(personEfficiency(input, buckets, 'Bo', '').map((p) => p.efficiency)).toEqual([63, 63]);
  });
});

describe('the hourly refresh', () => {
  const H = 60 * 60_000;
  it('reloads an hour after loading, at a quiet moment only', () => {
    expect(refreshDue(H - 1, 0, 0, H, false, false)).toBe(false);
    expect(refreshDue(H, 0, 0, H, false, false)).toBe(true);
    expect(refreshDue(H, 0, H - QUIET_MS + 1, H, false, false)).toBe(false); // touched a moment ago
    expect(refreshDue(H, 0, H - 1000, H, false, true)).toBe(true); // tab hidden: nobody is looking
    expect(refreshDue(2 * H, 0, 0, H, true, true)).toBe(false); // a field or dialog open
    expect(refreshDue(2 * H, 0, 0, 0, false, false)).toBe(false); // turned off
  });
  it('every 60 minutes unless set otherwise', () => {
    expect(refreshMinutes(undefined)).toBe(60);
    expect(refreshMinutes('')).toBe(60);
    expect(refreshMinutes('30')).toBe(30);
    expect(refreshMinutes('0')).toBe(0);
    expect(refreshMinutes('soon')).toBe(60);
  });
});
