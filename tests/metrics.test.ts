import { describe, it, expect } from 'vitest';
import {
  aggregate,
  cavityGross,
  countSetupEvents,
} from '../src/core/metrics';
import { partsCoRun, ordersCoRun } from '../src/core/corun';
import { rec } from './helpers';

describe('KPI aggregation (§4.1)', () => {
  /*
   * Efficiency = (Good ÷ JobOper_ProdStandard) ÷ every run hour.
   *
   * It used to be run slots ÷ all filled slots, which is utilisation: it said
   * how much of the shift the press was running and nothing at all about how
   * fast. These four slots score 75% on that reading whatever came off the
   * press.
   */
  it('Efficiency = the output’s standard hours ÷ run hours', () => {
    const recs = [
      rec({
        jobNumber: 'J1', slotIndex: 0, statusCode: 'R',
        countStart: 0, countEnd: 200, cycleTime: 0.01,
      }),
      rec({ jobNumber: 'J1', slotIndex: 1, statusCode: 'R' }),
      rec({ jobNumber: 'J1', slotIndex: 2, statusCode: 'R' }),
      rec({ jobNumber: 'J1', slotIndex: 3, statusCode: 'B' }),
    ];
    // 200 pieces at 100/h = 2 standard hours, run in 3 slots = 1.5 h.
    const k = aggregate(recs);
    expect(k.stdHours).toBe(2);
    expect(k.runHrs).toBe(1.5);
    expect(k.efficiency).toBe(133);
    expect(aggregate([]).efficiency).toBeNull();
  });

  it('takes the rate from planning when the row has not been signed off yet', () => {
    // CycleTime is stamped on the canonical slot at SIGN-OFF, so a shift still
    // running carries none — and would read "—" all day without this.
    const recs = [
      rec({ jobNumber: 'J1', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 100 }),
      rec({ jobNumber: 'J1', slotIndex: 1, statusCode: 'R' }),
    ];
    expect(aggregate(recs).efficiency).toBeNull();
    expect(aggregate(recs, new Map([['J1', 0.01]])).efficiency).toBe(100);
  });

  it('does not report a partial standard-hours numerator over all run hours', () => {
    const recs = [
      rec({
        jobNumber: 'J1', slotIndex: 0, statusCode: 'R',
        countStart: 0, countEnd: 100, cycleTime: 0.01,
      }),
      rec({ jobNumber: 'J1', slotIndex: 1, statusCode: 'R' }),
      rec({ jobNumber: 'J2', slotIndex: 2, statusCode: 'R', countStart: 0, countEnd: 100 }),
      rec({ jobNumber: 'J2', slotIndex: 3, statusCode: 'R' }),
    ];
    const k = aggregate(recs);
    expect(k.stdHours).toBe(1);
    expect(k.runHrs).toBe(2);
    expect(k.efficiency).toBeNull();
    expect(k.unratedRunHrs).toBe(1);
  });

  it('reads “—”, not 0%, when nothing in the slice carries a standard', () => {
    // The press ran and made pieces; nobody ever gave the order a rate. A
    // zero there is a measurement — "ran the hours, made nothing" — and this
    // is not that.
    const recs = [
      rec({ jobNumber: 'J9', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 100 }),
      rec({ jobNumber: 'J9', slotIndex: 1, statusCode: 'R' }),
    ];
    const k = aggregate(recs);
    expect(k.ratedJobs).toBe(0);
    expect(k.runHrs).toBe(1);
    expect(k.efficiency).toBeNull();
  });

  it('rates an Hstamp run with no standard at 2 minutes a piece', () => {
    // 60 pieces × 2 min = 2 standard hours, run in 2 slots = 1 h.
    const hs = [
      rec({ machineCode: 'HSTAMP', jobNumber: 'H1', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 60 }),
      rec({ machineCode: 'HSTAMP', jobNumber: 'H1', slotIndex: 1, statusCode: 'R' }),
    ];
    const k = aggregate(hs);
    expect(k.unratedRunHrs).toBe(0);
    expect(k.stdHours).toBeCloseTo(2);
    expect(k.defaultStdHours).toBeCloseTo(2);
    expect(k.efficiency).toBe(200);
    // A real standard wins over the default.
    const rated = aggregate(hs, new Map([['H1', 1 / 120]]));
    expect(rated.stdHours).toBeCloseTo(0.5);
    expect(rated.defaultStdHours).toBe(0);
    // A moulding press — and a register's bare "HS" — gets no default.
    for (const machineCode of ['550T', 'HS']) {
      const m = aggregate(hs.map((r) => ({ ...r, machineCode })));
      expect(m.efficiency).toBeNull();
      expect(m.unratedRunHrs).toBe(1);
    }
  });

  it('downtime = (B+M) × 0.5h; setup = (D+C+I) × 0.5h', () => {
    const recs = [
      rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'B' }),
      rec({ jobNumber: 'J', slotIndex: 1, statusCode: 'M' }),
      rec({ jobNumber: 'J', slotIndex: 2, statusCode: 'D' }),
      rec({ jobNumber: 'J', slotIndex: 3, statusCode: 'C' }),
      rec({ jobNumber: 'J', slotIndex: 4, statusCode: 'I' }),
      rec({ jobNumber: 'J', slotIndex: 5, statusCode: 'O' }), // idle, not counted
    ];
    const k = aggregate(recs);
    expect(k.downtimeHrs).toBe(1); // 2 × 0.5
    expect(k.setupHrs).toBe(1.5); // 3 × 0.5
  });

  it('output = good = countEnd-countStart-rejects; scrap% off gross', () => {
    const recs = [
      rec({
        jobNumber: 'J1',
        slotIndex: 0,
        statusCode: 'R',
        countStart: 0,
        countEnd: 100,
        rejects: JSON.stringify({ P11: 3, P14: 2 }),
      }),
      rec({ jobNumber: 'J1', slotIndex: 1, statusCode: 'R' }),
    ];
    const k = aggregate(recs);
    expect(k.scrap).toBe(5);
    expect(k.output).toBe(95); // 100 - 0 - 5
    expect(k.scrapPct).toBe(5); // 5 / 100 * 100
  });

  it('multi-cavity die doubles gross + good; rejects stay actual parts', () => {
    const recs = [
      rec({
        jobNumber: 'J1',
        slotIndex: 0,
        statusCode: 'R',
        countStart: 0,
        countEnd: 100,
        cavities: 2,
        rejects: JSON.stringify({ P11: 10 }),
      }),
    ];
    const k = aggregate(recs);
    // gross = 100 cycles × 2 = 200; good = 200 − 10 rejects = 190.
    expect(k.output).toBe(190);
    expect(k.scrap).toBe(10);
    expect(k.scrapPct).toBe(5); // 10 / 200
  });

  it('counts one D/C/I changeover per order, not one per run of slots', () => {
    const recs = [
      rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'D' }),
      rec({ jobNumber: 'J', slotIndex: 1, statusCode: 'D' }),
      rec({ jobNumber: 'J', slotIndex: 2, statusCode: 'R' }),
      // Same order, so the same die change — the sheet just recorded it
      // in two pieces. Counting runs would grant 2 × 4 h of standard and
      // let an 8-hour changeover pass as within standard.
      rec({ jobNumber: 'J', slotIndex: 3, statusCode: 'D' }),
    ];
    expect(countSetupEvents(recs).dieChanges).toBe(1);
  });

  it('still counts a second order’s changeover separately', () => {
    const recs = [
      rec({ jobNumber: 'J1', slotIndex: 0, statusCode: 'D' }),
      rec({ jobNumber: 'J2', slotIndex: 1, statusCode: 'D' }),
    ];
    expect(countSetupEvents(recs).dieChanges).toBe(2);
  });

  it('reports Startup (S) hours on their own, outside the D/C/I setup trio', () => {
    const recs = [
      rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'S' }),
      rec({ jobNumber: 'J', slotIndex: 1, statusCode: 'S' }),
      rec({ jobNumber: 'J', slotIndex: 2, statusCode: 'S' }),
      rec({ jobNumber: 'J', slotIndex: 3, statusCode: 'D' }),
      rec({ jobNumber: 'J', slotIndex: 4, statusCode: 'R' }),
    ];
    const k = aggregate(recs);
    expect(k.startupHrs).toBe(1.5); // 3 slots × 0.5h
    // Startup is warm-up, not a changeover: it must not leak into the
    // Die/Colour/Insert columns those hours are judged against.
    expect(k.setupHrs).toBe(0.5);
    expect(k.dieHrs).toBe(0.5);
    // Warm-up is not run time, so it is not in Efficiency's denominator
    // either — and with no rate on the job there is nothing to judge at all.
    expect(k.efficiency).toBeNull();
  });

  it('reports zero Startup hours for a shift that never warmed up', () => {
    expect(aggregate([rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'R' })]).startupHrs).toBe(0);
  });

  it('counts the distinct shifts a slice covers, so totals can be judged per shift', () => {
    const recs = [
      rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'R', shiftId: '2026-07-01-Day' }),
      rec({ jobNumber: 'J', slotIndex: 1, statusCode: 'R', shiftId: '2026-07-01-Day' }),
      rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'R', shiftId: '2026-07-01-Night' }),
      rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'R', shiftId: '2026-07-02-Day' }),
    ];
    expect(aggregate(recs).shifts).toBe(3);
    expect(aggregate([]).shifts).toBe(0);
  });
});

describe('cavityGross', () => {
  it('multiplies cycles by cavities, defaults to 1, clamps negatives, handles nulls', () => {
    expect(cavityGross(0, 100, 1)).toBe(100);
    expect(cavityGross(0, 100, 2)).toBe(200);
    expect(cavityGross(10, 50, 2)).toBe(80); // (50-10)*2
    expect(cavityGross(0, 100, 0)).toBe(100); // 0 → treated as 1
    expect(cavityGross(0, 100, undefined)).toBe(100);
    expect(cavityGross(100, 0, 2)).toBe(0); // negative clamps to 0
    expect(cavityGross(null, 100, 2)).toBe(0);
    expect(cavityGross(0, null, 2)).toBe(0);
  });
});

describe('partsCoRun', () => {
  const yes = (dieNumber: string): { dieNumber: string; coRun: boolean } => ({ dieNumber, coRun: true });
  const no = (dieNumber: string): { dieNumber: string; coRun: boolean } => ({ dieNumber, coRun: false });
  it('co-runs only when both flagged AND same non-empty die', () => {
    expect(partsCoRun(yes('D9'), yes('D9'))).toBe(true);
    expect(partsCoRun(yes('D9'), yes('D8'))).toBe(false); // different die
    expect(partsCoRun(yes('D9'), no('D9'))).toBe(false); // one not flagged
    expect(partsCoRun(no('D9'), no('D9'))).toBe(false); // neither flagged
    expect(partsCoRun(yes(''), yes(''))).toBe(false); // blank die never groups
    expect(partsCoRun(yes('D9'), undefined)).toBe(false);
    expect(partsCoRun(undefined, undefined)).toBe(false);
  });
});

describe('ordersCoRun', () => {
  const part = (
    partNumber: string,
    dieNumber: string,
    colour = '',
    hex = '',
    coRun = true,
  ): { partNumber: string; dieNumber: string; coRun: boolean; colour: string; hex: string } => ({
    partNumber,
    dieNumber,
    coRun,
    colour,
    hex,
  });

  it('links two flagged parts of one die, whatever the two order quantities are', () => {
    // Order Quantity is not asked at all: an uneven pair runs together until
    // the smaller order is made, then that cavity is blocked.
    expect(ordersCoRun(part('SEAT', 'D9', 'Slate', '#334155'), part('BACK', 'D9', 'Slate', '#334155'))).toBe(true);
  });

  it('still needs both flags and the same die', () => {
    expect(ordersCoRun(part('SEAT', 'D9'), part('BACK', 'D9', '', '', false))).toBe(false);
    expect(ordersCoRun(part('SEAT', 'D9'), part('BACK', 'D8'))).toBe(false);
    expect(ordersCoRun(part('SEAT', ''), part('BACK', ''))).toBe(false);
    expect(ordersCoRun(part('SEAT', 'D9'), undefined)).toBe(false);
    expect(ordersCoRun(undefined, undefined)).toBe(false);
  });

  it('keeps the colours of a die apart (the bug the quantity test stood in for)', () => {
    // Slate seat + slate back are made together; the white pair runs after.
    const seatSlate = part('SEAT-S', 'D9', 'Slate', '#334155');
    const backSlate = part('BACK-S', 'D9', 'Slate', '#334155');
    const seatWhite = part('SEAT-W', 'D9', 'White', '#ffffff');
    const backWhite = part('BACK-W', 'D9', 'White', '#ffffff');
    expect(ordersCoRun(seatSlate, backSlate)).toBe(true);
    expect(ordersCoRun(seatWhite, backWhite)).toBe(true);
    expect(ordersCoRun(seatSlate, seatWhite)).toBe(false);
    expect(ordersCoRun(seatSlate, backWhite)).toBe(false);
  });

  it('calls two parts different colours only when the list says so', () => {
    // A name OR a hex that agrees is the same colour.
    expect(ordersCoRun(part('A', 'D9', 'Slate', '#334155'), part('B', 'D9', 'Slate Grey', '#334155'))).toBe(true);
    expect(ordersCoRun(part('A', 'D9', ' slate ', '#334155'), part('B', 'D9', 'Slate', '#33415A'))).toBe(true);
    expect(ordersCoRun(part('A', 'D9', '', '#334155'), part('B', 'D9', '', '#334155'.toUpperCase()))).toBe(true);
    // No colour recorded on a part: nothing to tell apart, the flag decides.
    expect(ordersCoRun(part('A', 'D9', 'Slate', '#334155'), part('B', 'D9'))).toBe(true);
    expect(ordersCoRun(part('A', 'D9', 'Slate'), part('B', 'D9', '', '#ffffff'))).toBe(true);
    // Both differ.
    expect(ordersCoRun(part('A', 'D9', 'Slate', '#334155'), part('B', 'D9', 'White', '#ffffff'))).toBe(false);
    expect(ordersCoRun(part('A', 'D9', 'Slate'), part('B', 'D9', 'White'))).toBe(false);
  });

  it('never links two orders for the same part', () => {
    // Two orders of one part are run one after the other.
    expect(ordersCoRun(part('SEAT', 'D9', 'Slate'), part(' seat ', 'D9', 'Slate'))).toBe(false);
  });
});

describe('complete KPI tuples', () => {
  it('counts the same job on two machines separately', () => {
    const rows = [
      rec({ machineCode: '1600T', jobNumber: 'J', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 50, cycleTime: 0.01 }),
      rec({ machineCode: '1300T', jobNumber: 'J', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 50, cycleTime: 0.01 }),
    ];
    expect(aggregate(rows).output).toBe(100);
    expect(aggregate(rows).efficiency).toBe(100);
  });
  it('uses each machine job standard and keeps fractional standard hours', () => {
    const rows = [rec({ machineCode: '1600T', jobNumber: ' j ', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 1 })];
    const result = aggregate(rows, new Map([['1600T|J', 0.004], ['1300T|J', 1]]));
    expect(result.stdHours).toBe(0.004);
    expect(result.efficiency).toBe(1);
  });
  it('prefers the saved rate and rejects infinite standards', () => {
    const rows = [rec({ jobNumber: 'J', slotIndex: 0, statusCode: 'R', countStart: 0, countEnd: 50, cycleTime: 0.01 })];
    expect(aggregate(rows, new Map([['J', 0.02]])).efficiency).toBe(100);
    expect(aggregate([{ ...rows[0], cycleTime: Infinity }]).efficiency).toBeNull();
  });
});
