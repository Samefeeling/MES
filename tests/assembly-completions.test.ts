import { describe, expect, it } from 'vitest';
import {
  completedOrderDays,
  orderLedger,
  completionSummary,
  completionsByLine,
  completionsByPerson,
  filterCompletions,
} from '../src/core/assembly-completions';
import { epicorOf } from '../src/dal/sharepoint/assembly';
import type { AssemblyResult, EpicorCompletion } from '../src/types/assembly';

const epicor = (over: Partial<EpicorCompletion> = {}): EpicorCompletion => ({
  qty: 10, hours: 6, partNum: 'P1', at: null, people: ['Ana', 'Bo'], confirmedBy: 'Jeff', confirmedAt: '2026-11-18T07:00:00Z', ...over,
});

const row = (over: Partial<AssemblyResult> = {}): AssemblyResult => ({
  id: '1', job: 'J1', day: '2026-11-17', line: 'Assembly', operators: '', output: 0, complete: 0, reject: 0, rework: 0,
  completed: false, due: '2026-11-20T00:00:00Z', completedAt: null, epicor: null, ...over,
});

describe('Epicor completions on KPIs · Assembly', () => {
  it('reads a row added by hand without Epicor’s columns from its own figures', () => {
    const [d] = completedOrderDays([
      row({ complete: 20, plannedHours: 10, orderQty: 40, operators: 'Ana, Bo', completed: true }),
      row({ id: '2', job: 'J9' }),
    ]);
    expect(d).toMatchObject({ job: 'J1', qty: 20, stdHours: 5, people: ['Ana', 'Bo'], finished: true });
  });

  it('counts person-days once per person per day, and efficiency over them', () => {
    const done = completedOrderDays([
      row({ epicor: epicor({ hours: 6, people: ['Ana', 'Bo'] }) }),
      row({ id: '2', job: 'J2', epicor: epicor({ hours: 9, people: ['ana'] }) }),
      row({ id: '3', job: 'J3', line: 'Table', day: '2026-11-18', epicor: epicor({ hours: 7.5, people: ['Ana'] }) }),
    ]);
    const sum = completionSummary(done);
    // Ana 17th, Bo 17th, Ana 18th: 22.5 h over three 8 h person-days.
    expect(sum).toMatchObject({ personDays: 3, perPersonDay: 7.5, efficiency: 94 });
    const lines = completionsByLine(done, ['Table', 'Assembly']);
    expect(lines.map((l) => [l.line, l.summary.orders, l.summary.personDays])).toEqual([
      ['Table', 1, 1],
      ['Assembly', 2, 2],
    ]);
    expect(lines[1].orders.map((o) => o.job)).toEqual(['J1', 'J2']);
    // Ana's 17th is shared by her two orders that day, so the orders add up
    // to the line: J1 Ana ½ + Bo 1, J2 Ana ½.
    expect(lines[1].orders.map((o) => [o.job, o.summary.personDays, o.summary.hours])).toEqual([
      ['J1', 1.5, 12],
      ['J2', 0.5, 4],
    ]);
  });

  it('somebody alone on one line that day: that order at 100% first, the rest of the day on the other line', () => {
    const done = completedOrderDays([
      row({ job: 'J1', epicor: epicor({ hours: 3, people: ['Yen'] }) }),
      row({ id: '2', job: 'J2', line: 'Table', epicor: epicor({ hours: 18, people: ['Yen', 'Bo'] }) }),
    ]);
    const [assembly, table] = completionsByLine(done, ['Assembly', 'Table']);
    // Yen: 3 h on Assembly (0.375 of a day), 5 h on Table (0.625) beside Bo.
    expect([assembly.orders[0].summary.personDays, assembly.orders[0].summary.efficiency]).toEqual([0.375, 100]);
    expect(table.orders[0].summary.personDays).toBeCloseTo(1.625, 6);
    expect(assembly.summary.personDays + table.summary.personDays).toBeCloseTo(completionSummary(done).personDays, 6);
  });

  it('judges On time per order: the day it was finished in full against its Due Date', () => {
    // Due 20/11. J1 part on the 17th, finished on the 21st: late. J4 finished
    // on the 19th: on time. J5 part on the 18th, not finished: not judged.
    const done = completedOrderDays([
      row({ epicor: epicor() }),
      row({ id: '2', day: '2026-11-21', completed: true, epicor: epicor({ qty: 5, hours: 3 }) }),
      row({ id: '3', job: 'J2', due: null, completed: true, epicor: epicor({ people: ['Cy'] }) }),
      row({ id: '4', job: 'J3' }),
      row({ id: '5', job: 'J4', day: '2026-11-19', completed: true, epicor: epicor() }),
      row({ id: '6', job: 'J5', day: '2026-11-18', remainingQty: 30, orderQty: 40, epicor: epicor() }),
    ]);
    expect(done.map((d) => [d.job, d.day, d.onTime])).toEqual([
      ['J1', '2026-11-21', false],
      ['J4', '2026-11-19', true],
      ['J5', '2026-11-18', null],
      ['J1', '2026-11-17', null],
      ['J2', '2026-11-17', null],
    ]);
    // Judged: J1 (late) and J4 (on time). J2 has no Due Date, J5 is not finished.
    expect(completionSummary(done)).toMatchObject({
      orders: 4,
      datedOrders: 2,
      onTimeOrders: 1,
      lateOrders: [{ job: 'J1', day: '2026-11-21', due: '2026-11-20' }],
    });
  });

  it('counts a part delivered after the Due Date as late before the order is finished', () => {
    const [d] = completedOrderDays([row({ day: '2026-11-23', remainingQty: 30, orderQty: 40, epicor: epicor() })]);
    expect(d.onTime).toBe(false);
    expect(d.left).toEqual({ qty: 30, of: 40 });
    expect(completionSummary([d])).toMatchObject({ datedOrders: 0 });
  });

  it("judges in full by the order's quantity (OrderQty) and the quantity reported to date (the export)", () => {
    // J1: 60 ordered; 20 on the 17th, 40 on the 19th. JobCompleted never set;
    // only the first row was written knowing the quantity.
    const ledger = orderLedger([
      { jobNum: 'J1', day: '2026-11-17', qty: 20 },
      { jobNum: 'J1', day: '2026-11-19', qty: 40 },
      { jobNum: 'J2', day: '2026-11-18', qty: 5 },
    ]);
    const done = completedOrderDays(
      [
        row({ day: '2026-11-17', orderQty: 60, remainingQty: 40, epicor: epicor({ qty: 20 }) }),
        row({ id: '2', day: '2026-11-19', orderQty: 40, epicor: epicor({ qty: 40 }) }),
        // J2: 5 of 10, its last completion — a part all the same, the quantities say so.
        row({ id: '3', job: 'J2', day: '2026-11-18', orderQty: 10, remainingQty: 5, epicor: epicor({ qty: 5 }) }),
      ],
      ledger,
    );
    expect(done.map((d) => [d.job, d.day, d.orderQty, d.doneToDate, d.finished, d.onTime])).toEqual([
      ['J1', '2026-11-19', 60, 60, true, true],
      ['J2', '2026-11-18', 10, 5, false, null],
      ['J1', '2026-11-17', 60, 20, false, null],
    ]);
    expect(done[1].left).toEqual({ qty: 5, of: 10 });
    expect(completionSummary(done)).toMatchObject({ datedOrders: 1, onTimeOrders: 1 });
  });

  it('takes nothing left of the order (RemainingQty 0) as finished in full, JobCompleted or not', () => {
    const [d] = completedOrderDays([row({ day: '2026-11-19', remainingQty: 0, epicor: epicor() })]);
    expect(d).toMatchObject({ finished: true, onTime: true, assumedFull: false });
  });

  it('takes an order confirmed without its quantity as finished in full on its last completion', () => {
    // No RemainingQty: the board did not know the order's quantity. Nothing
    // says it was a part, so its last day finished it; the day before was a part.
    const done = completedOrderDays([
      row({ day: '2026-11-18', epicor: epicor() }),
      row({ id: '2', day: '2026-11-19', epicor: epicor() }),
      row({ id: '3', job: 'J2', day: '2026-11-17', epicor: epicor() }),
    ]);
    expect(done.map((d) => [d.job, d.day, d.finished, d.onTime, d.assumedFull])).toEqual([
      ['J1', '2026-11-19', true, true, true],
      ['J1', '2026-11-18', false, null, false],
      ['J2', '2026-11-17', true, true, true],
    ]);
    expect(completionSummary(done)).toMatchObject({ datedOrders: 2, onTimeOrders: 2, lateOrders: [] });
  });

  it('shares an order’s standard hours among the people who finished it', () => {
    const done = completedOrderDays([
      row({ epicor: epicor({ hours: 6, people: ['Ana', 'Bo'] }) }),
      row({ id: '2', job: 'J2', epicor: epicor({ hours: 4.5, people: ['ana'] }) }),
      row({ id: '3', job: 'J3', day: '2026-11-18', epicor: epicor({ hours: 9, people: ['Ana', 'Bo', 'Cy'] }) }),
    ]);
    expect(completionsByPerson(done)).toEqual([
      { name: 'Ana', orders: 3, stdHours: 10.5, days: 2, perDay: 5.25, efficiency: 66 },
      { name: 'Bo', orders: 2, stdHours: 6, days: 2, perDay: 3, efficiency: 38 },
      { name: 'Cy', orders: 1, stdHours: 3, days: 1, perDay: 3, efficiency: 38 },
    ]);
  });

  it('reads a completion off the list only once it is confirmed', () => {
    const f = { epicorQty: 'EpicorQty', epicorHours: 'EpicorHours', epicorPartNum: 'EpicorPartNum', epicorCompletedAt: 'EpicorCompletedAt', completedBy: 'CompletedBy', confirmedBy: 'CompletionConfirmedBy', confirmedAt: 'CompletionConfirmedAt' };
    expect(epicorOf({ EpicorQty: 12, EpicorHours: 3.5, EpicorPartNum: 'P', CompletedBy: 'Ana, Bo', CompletionConfirmedBy: 'Jeff', CompletionConfirmedAt: '2026-11-18T07:00:00Z' }, f))
      .toMatchObject({ qty: 12, hours: 3.5, people: ['Ana', 'Bo'], confirmedBy: 'Jeff' });
    expect(epicorOf({ EpicorQty: 12 }, f)).toBeNull();
    expect(epicorOf({ CompletionConfirmedAt: 'x' }, f)).toBeNull();
  });
});

describe('the last month, week by week', () => {
  it('takes the week yesterday is in and the four before it', async () => {
    const { trendWeeks, mondayOf } = await import('../src/core/assembly-completions');
    expect(mondayOf('2026-11-22')).toBe('2026-11-16');
    expect(trendWeeks('2026-11-21')).toEqual({
      weeks: ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16'],
      from: '2026-10-19',
      to: '2026-11-21',
    });
  });

  it('gives each line and each person a week’s efficiency, null for a week with nothing', async () => {
    const { weeklyLineEfficiency, weeklyPersonEfficiency, weeklyEfficiency } = await import('../src/core/assembly-completions');
    const done = completedOrderDays([
      row({ day: '2026-11-17', epicor: epicor({ hours: 16, people: ['Ana', 'Bo'] }) }),
      row({ id: '2', job: 'J2', day: '2026-11-10', line: 'Table', epicor: epicor({ hours: 8, people: ['Ana'] }) }),
    ]);
    const weeks = ['2026-11-09', '2026-11-16'];
    expect(weeklyLineEfficiency(done, weeks, ['Table', 'Assembly'])).toEqual([
      { name: 'Table', values: [100, null] },
      { name: 'Assembly', values: [null, 100] },
    ]);
    expect(weeklyPersonEfficiency(done, weeks, 'ana')).toEqual([100, 100]);
    expect(weeklyPersonEfficiency(done, weeks, 'Bo')).toEqual([null, 100]);
    expect(weeklyEfficiency(done, weeks)).toEqual([100, 100]);
  });
});

describe('who, on KPIs · Assembly', () => {
  const done = completedOrderDays([
    row({ epicor: epicor({ hours: 9, people: ['Billy', 'Husham', 'Malcom'] }) }),
    row({ id: '2', job: 'J2', epicor: epicor({ hours: 3, people: ['billy', 'Luis'] }) }),
    row({ id: '3', job: 'J3', line: 'Table', epicor: epicor({ hours: 6, people: ['Yen'] }) }),
  ]);

  it('shares each order equally: every person\'s Std h adds up to the total, never more', () => {
    const people = completionsByPerson(done);
    expect(people.map((p) => [p.name, p.orders, p.stdHours])).toEqual([
      ['Yen', 1, 6],
      ['Billy', 2, 4.5],
      ['Husham', 1, 3],
      ['Malcom', 1, 3],
      ['Luis', 1, 1.5],
    ]);
    const shared = people.reduce((a, p) => a + p.stdHours, 0);
    expect(shared).toBeCloseTo(completionSummary(done).stdHours);
  });

  it('names the people on a line, once each whatever their case', () => {
    const [assembly, table] = completionsByLine(done, ['Assembly', 'Table']);
    expect(assembly.summary.names).toEqual(['Billy', 'Husham', 'Luis', 'Malcom']);
    expect(assembly.orders.find((o) => o.job === 'J2')!.summary.names).toEqual(['billy', 'Luis']);
    expect(table.summary.names).toEqual(['Yen']);
  });

  it('narrows the completions to a person, an order, or both', () => {
    expect(filterCompletions(done, { person: 'BILLY' }).map((d) => d.job)).toEqual(['J1', 'J2']);
    expect(filterCompletions(done, { job: 'J3' }).map((d) => d.job)).toEqual(['J3']);
    expect(filterCompletions(done, { person: 'Billy', job: 'J3' })).toEqual([]);
    expect(filterCompletions(done, {})).toHaveLength(3);
  });
});
