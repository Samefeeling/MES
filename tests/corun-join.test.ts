import { describe, expect, it } from 'vitest';
import { coRunJoinTargets, countFollows, type CoRunCandidate } from '../src/core/corun';

const c = (jobNumber: string, partNumber: string, o: Partial<CoRunCandidate> = {}): CoRunCandidate => ({
  jobNumber,
  partNumber,
  running: false,
  locked: false,
  ...o,
});

describe('co-run orders started together', () => {
  it('starts the first order of each other part of the die', () => {
    expect(coRunJoinTargets('V11308-WARM', [c('SFM508510', 'V11307-WARM'), c('SFM508600', 'V11307-WARM')])).toEqual(['SFM508510']);
    expect(coRunJoinTargets('A', [c('J2', 'B'), c('J3', 'C')])).toEqual(['J2', 'J3']);
  });
  it('leaves a part alone that already has an order running or signed this shift', () => {
    expect(coRunJoinTargets('A', [c('J2', 'B', { running: true }), c('J3', 'B')])).toEqual([]);
    expect(coRunJoinTargets('A', [c('J2', 'B', { locked: true }), c('J3', 'B')])).toEqual([]);
  });
  it('never starts another order of the confirmed order own part', () => {
    expect(coRunJoinTargets('a', [c('J2', 'A'), c('J3', 'B')])).toEqual(['J3']);
  });
});

describe('co-run counts follow the other order', () => {
  it('fills a blank count and follows one still equal to the old number', () => {
    expect(countFollows(null, 100)).toBe(true);
    expect(countFollows(undefined, null)).toBe(true);
    expect(countFollows(100, 100)).toBe(true);
  });
  it('keeps a number typed on the partner itself', () => {
    expect(countFollows(120, 100)).toBe(false);
    expect(countFollows(120, null)).toBe(false);
  });
});
