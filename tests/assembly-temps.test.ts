import { describe, it, expect } from 'vitest';
import { completionSummary, completionsByPerson, type CompletedOrderDay } from '../src/core/assembly-completions';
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
    // 2 × 7.5 h + 11.25 h.
    expect(sum.hours).toBe(26.25);
    expect(sum.efficiency).toBe(Math.round((30 / 26.25) * 100));
    // Without them the same work reads 200%.
    expect(completionSummary([done()]).efficiency).toBe(200);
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
