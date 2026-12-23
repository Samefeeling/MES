import { describe, expect, it } from 'vitest';
import { planListText, type PlanLine } from '../src/core/plan-list';

const line = (over: Partial<PlanLine> = {}): PlanLine => ({
  machineCode: 'Batt2', shiftId: '2026-12-17-Day', jobNumber: 'SFM508513', pieces: 110, ...over,
});
const product = (job: string) =>
  job === 'SFM508513' ? { partNumber: 'POPL00541', description: 'Viva Backrest\n\nNavy' } : undefined;

describe('planListText', () => {
  it('names the order, its product and the pieces', () => {
    expect(planListText([line()], product)).toBe('Planned:\nSFM508513 · POPL00541 Viva Backrest Navy · 110 pcs');
  });

  it('sums an order over its shifts, and one unknown quantity makes the sum unknown', () => {
    const night = line({ shiftId: '2026-12-17-Night', pieces: 90 });
    expect(planListText([line(), night], product)).toContain('· 200 pcs');
    expect(planListText([line(), { ...night, pieces: null }], product)).toContain('· quantity not known');
  });

  it('leads with the press only where there are several', () => {
    const text = planListText([line(), line({ machineCode: '320T', jobNumber: 'SFM1' })], product);
    expect(text.split('\n').slice(1)).toEqual([
      'Batt2 · SFM508513 · POPL00541 Viva Backrest Navy · 110 pcs',
      '320T · SFM1 · 110 pcs',
    ]);
  });

  it('says which lines are a standby press, and which shift kept no orders', () => {
    expect(planListText([line({ standby: true })], product)).toMatch(/pcs \(standby press, not counted\)$/);
    expect(planListText([line({ jobNumber: '' })], product)).toBe('Planned:\n17/12 Day · other orders, not saved · 110 pcs');
    expect(planListText([line({ jobNumber: '', leadJob: 'SFM508513' })], product)).toBe(
      'Planned:\n17/12 Day · mainly SFM508513 · POPL00541 Viva Backrest Navy · 110 pcs',
    );
  });

  it('stops at twenty orders and says how many are left', () => {
    const many = Array.from({ length: 23 }, (_, i) => line({ jobNumber: `SFM${i}` }));
    const rows = planListText(many, product).split('\n');
    expect(rows).toHaveLength(22);
    expect(rows.at(-1)).toBe('… and 3 more orders');
  });

  it('says so when nothing was planned', () => {
    expect(planListText([], product)).toBe('Nothing planned');
  });
});
