import { describe, it, expect } from 'vitest';
import { compareOrdersByStart, generateDieChanges, mergeManualOrders } from '../src/core/planning';
import { order } from './helpers';

describe('compareOrdersByStart', () => {
  it('sorts by planned start (date + hour) ascending; blank starts last', () => {
    const late = order({ jobNumber: 'C', plannedStart: '2026-07-01T18:40:00' });
    const early = order({ jobNumber: 'A', plannedStart: '2026-07-01T07:00:00' });
    const sameDayLater = order({ jobNumber: 'B', plannedStart: '2026-07-01T09:30:00' });
    const noStart = order({ jobNumber: 'D', plannedStart: '' });
    const sorted = [late, noStart, early, sameDayLater].sort(compareOrdersByStart);
    expect(sorted.map((o) => o.jobNumber)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('breaks ties on job number for a stable order', () => {
    const a = order({ jobNumber: 'SFM2', plannedStart: '2026-07-01T07:00:00' });
    const b = order({ jobNumber: 'SFM1', plannedStart: '2026-07-01T07:00:00' });
    expect([a, b].sort(compareOrdersByStart).map((o) => o.jobNumber)).toEqual(['SFM1', 'SFM2']);
  });
});

describe('auto die-change generation (§5.3)', () => {
  it('inserts a DC between consecutive same-machine orders with different parts', () => {
    const orders = [
      order({
        id: 1,
        jobNumber: 'A',
        partNumber: 'P1',
        plannedStart: '2026-05-15T07:00:00',
        plannedEnd: '2026-05-15T11:00:00',
      }),
      order({
        id: 2,
        jobNumber: 'B',
        partNumber: 'P2',
        plannedStart: '2026-05-15T11:00:00',
        plannedEnd: '2026-05-15T15:00:00',
      }),
    ];
    const out = generateDieChanges(orders);
    const dc = out.filter((o) => o.isDieChange);
    expect(dc).toHaveLength(1);
    expect(dc[0].jobNumber).toBe('DC_A_B');
    expect(dc[0].jobRequired).toBe(0);
    expect(dc[0].duration).toBe(0.5);
    expect(dc[0].source).toBe('Auto-DC');
  });

  it('does not insert a DC when the part number is unchanged', () => {
    const orders = [
      order({ id: 1, jobNumber: 'A', partNumber: 'P1' }),
      order({
        id: 2,
        jobNumber: 'B',
        partNumber: 'P1',
        plannedStart: '2026-05-15T11:00:00',
        plannedEnd: '2026-05-15T15:00:00',
      }),
    ];
    expect(generateDieChanges(orders).filter((o) => o.isDieChange)).toHaveLength(0);
  });
});

describe('mergeManualOrders', () => {
  const erp = [order({ jobNumber: 'SFM1', machineCode: '550T', source: 'ERP' }), order({ jobNumber: 'SFM2', machineCode: '850T', source: 'ERP' })];
  const manual = (jobNumber: string, createdAt: string) =>
    order({ jobNumber, machineCode: '', source: 'Manual', manuallyAdded: true, createdAt });

  it('adds a manual order Planning.csv does not hold', () => {
    const out = mergeManualOrders(erp, [manual('NEW1', '2026-12-02T08:00:00Z')]);
    expect(out.map((o) => o.jobNumber)).toEqual(['SFM1', 'SFM2', 'NEW1']);
  });

  it("opens an ERP order a manual row names to every press, from the newest row, keeping the ERP row's facts", () => {
    const out = mergeManualOrders(erp, [manual('sfm1 ', '2026-12-01T08:00:00Z'), manual('SFM1', '2026-12-02T08:00:00Z')]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ jobNumber: 'SFM1', machineCode: '550T', source: 'ERP', anyPressAt: '2026-12-02T08:00:00Z' });
    expect(out[1].anyPressAt).toBeUndefined();
  });
});

import { sameOrderNumber } from '../src/core/planning';

describe('sameOrderNumber', () => {
  it('the bare number names the prefixed order; different prefixes do not', () => {
    expect(sameOrderNumber('508308', 'SFM508308')).toBe(true);
    expect(sameOrderNumber(' sfm508308', 'SFM508308 ')).toBe(true);
    expect(sameOrderNumber('SFM508308', '508308')).toBe(true);
    expect(sameOrderNumber('SFM508308', 'SFQ508308')).toBe(false);
    expect(sameOrderNumber('08308', 'SFM508308')).toBe(false);
    expect(sameOrderNumber('508308', '1508308')).toBe(false);
    expect(sameOrderNumber('', 'SFM508308')).toBe(false);
  });
});
