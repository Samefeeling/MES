import { describe, it, expect } from 'vitest';
import { completionSummary, completionsByPerson, shareTempDays, type CompletedOrderDay } from '../src/core/assembly-completions';
import { efficiencySeries, personEfficiency } from '../src/core/assembly-efficiency';

const done = (over: Partial<CompletedOrderDay> = {}): CompletedOrderDay => ({
  job: 'J1', day: '2026-12-01', line: 'Assembly', partNum: '', description: '', qty: 10, stdHours: 30,
  due: null, onTime: null, finished: true, people: ['Ana', 'Bo'], temps: [], confirmedBy: '', ...over,
});

describe('temporary help on a completion', () => {
  it('adds their own hours to the hours used, and counts them apart from the roster', () => {
    const sum = completionSummary([done({ temps: [{ name: 'Sam', hours: 7.5 }, { name: 'Kim', hours: 3.75 }] })]);
    expect(sum.people).toBe(2);
    expect(sum.tempNames).toEqual(['Kim', 'Sam']);
    expect(sum.tempHours).toBe(11.25);
    // 2 × 8 h + 11.25 h.
    expect(sum.hours).toBe(27.25);
    expect(sum.efficiency).toBe(Math.round((30 / 27.25) * 100));
    // Without them the same work reads 188% (30 Std h over 2 × 8 h).
    expect(completionSummary([done()]).efficiency).toBe(188);
  });

  it('takes a temp’s head share off the roster people’s Std h', () => {
    const [ana] = completionsByPerson([done({ temps: [{ name: 'Sam', hours: 7.5 }] })]);
    expect(ana.stdHours).toBe(10);
    const [pt] = personEfficiency({ done: [done({ temps: [{ name: 'Sam', hours: 7.5 }] })], attendance: [], covered: new Set() },
      [{ key: '2026-12-01', label: '', from: '2026-12-01', to: '2026-12-01', partial: false }], 'Ana', '');
    expect(pt.stdHours).toBe(10);
  });

  it('puts their hours on the chart, the line’s and the floor’s, timesheet day or not', () => {
    const out = efficiencySeries(
      {
        rows: null,
        done: [done({ temps: [{ name: 'Sam', hours: 5 }] })],
        attendance: [],
        covered: new Set(['2026-11-30']),
        groupOf: () => null,
        lines: [{ key: 'ASSY', name: 'Assembly' }],
        lineOfDone: () => 'ASSY',
        excluded: () => false,
      },
      [{ key: '2026-12-01', label: '', from: '2026-12-01', to: '2026-12-01', partial: false }],
    );
    expect(out.lines[0].points[0]).toMatchObject({ stdHours: 30, timesheetHours: 0, tempHours: 5, efficiency: 600 });
    expect(out.floor[0].tempHours).toBe(5);
  });
});

describe('a temp on several orders in a day', () => {
  const hoursOf = (d: CompletedOrderDay[], name: string): number[] =>
    d.map((x) => x.temps.find((t) => t.name === name)?.hours ?? 0);

  it('is one day, not a day per order', () => {
    // Added to two orders with the dialog's 8 h on each: 16 h before.
    const shared = shareTempDays([
      done({ job: 'J1', temps: [{ name: 'Sam', hours: 8 }] }),
      done({ job: 'J2', temps: [{ name: 'sam', hours: 8 }] }),
    ]);
    expect(hoursOf(shared, 'Sam')[0]).toBe(4);
    expect(shared[1].temps[0].hours).toBe(4);
    expect(completionSummary(shared).tempHours).toBe(8);
  });

  it('keeps hours typed per order that come to a day or less, and a single overtime entry', () => {
    const split = shareTempDays([
      done({ job: 'J1', temps: [{ name: 'Sam', hours: 4 }] }),
      done({ job: 'J2', temps: [{ name: 'Sam', hours: 3.5 }] }),
    ]);
    expect(hoursOf(split, 'Sam')).toEqual([4, 3.5]);
    const overtime = shareTempDays([done({ temps: [{ name: 'Sam', hours: 10 }] })]);
    expect(hoursOf(overtime, 'Sam')).toEqual([10]);
  });

  it('holds a day to the longest single entry when one is overtime', () => {
    // 10 h typed on one order, and the default 7.5 on another: a 10 h day.
    const shared = shareTempDays([
      done({ job: 'J1', temps: [{ name: 'Sam', hours: 10 }] }),
      done({ job: 'J2', temps: [{ name: 'Sam', hours: 7.5 }] }),
    ]);
    expect(completionSummary(shared).tempHours).toBeCloseTo(10, 1);
  });

  it('counts each day of its own, and each temp of their own', () => {
    const shared = shareTempDays([
      done({ job: 'J1', day: '2026-12-01', temps: [{ name: 'Sam', hours: 7.5 }, { name: 'Kim', hours: 7.5 }] }),
      done({ job: 'J2', day: '2026-12-02', temps: [{ name: 'Sam', hours: 7.5 }] }),
    ]);
    expect(completionSummary(shared).tempHours).toBe(22.5);
  });
});
