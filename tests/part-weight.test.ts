import { describe, expect, it } from 'vitest';
import { yieldPctOf } from '../src/core/impw';
import { aggregate } from '../src/core/metrics';
import { estimatedPieceKg, pieceKgByDie, pieceWeight, pressTonnes } from '../src/core/part-weight';
import type { ProductionRecord } from '../src/types';

const run = (machineCode: string, jobNumber: string, made: number, reject: number): ProductionRecord =>
  ({
    machineCode, jobNumber, shiftId: '2026-12-17-Day', slotIndex: 0, statusCode: 'R',
    countStart: 0, countEnd: made, rejectCount: reject,
  }) as unknown as ProductionRecord;

describe('estimatedPieceKg', () => {
  it('goes through the two weights the plant gave', () => {
    expect(estimatedPieceKg('1600T')).toBeCloseTo(4.5, 6);
    expect(estimatedPieceKg('320T')).toBeCloseTo(0.5, 6);
  });

  it('stays above zero and in tonnage order for every press', () => {
    const kg = ['125T', '150T', '320T', '550T', '850T', 'Batt1', '1300T', '1600T'].map(estimatedPieceKg);
    expect(kg[0]).toBeGreaterThan(0.05);
    expect([...kg].sort((a, b) => a - b)).toEqual(kg);
  });

  it('reads the tonnage however the press is written, and none off the hot stamp', () => {
    expect(pressTonnes('850 T')).toBe(850);
    expect(pressTonnes('Batt-2')).toBe(1000);
    expect(pressTonnes('Hstamp')).toBeNull();
    expect(estimatedPieceKg('Hstamp')).toBe(0.5);
  });
});

describe('pieceKgByDie', () => {
  it('takes a column of kilograms as it stands', () => {
    const kg = pieceKgByDie([{ dieNumber: ' 269 ', partWeight: 4.1 }, { dieNumber: '309', partWeight: 0.03 }]);
    expect(kg.get('269')).toBe(4.1);
    expect(kg.get('309')).toBe(0.03);
  });

  it('reads a column of grams as grams, a 15 g clip in it included', () => {
    const kg = pieceKgByDie([
      { dieNumber: '269', partWeight: 4100 },
      { dieNumber: '280', partWeight: 620 },
      { dieNumber: '309', partWeight: 15 },
    ]);
    expect([kg.get('269'), kg.get('280'), kg.get('309')]).toEqual([4.1, 0.62, 0.015]);
  });

  it('leaves out blanks, zeros and impossible weights, and averages a die on two rows', () => {
    const kg = pieceKgByDie([
      { dieNumber: '1', partWeight: null },
      { dieNumber: '2', partWeight: 0 },
      { dieNumber: '3', partWeight: 450 },
      { dieNumber: '4', partWeight: 1 },
      { dieNumber: '4', partWeight: 2 },
    ]);
    expect([...kg]).toEqual([['4', 1.5]]);
  });

  it('falls back to the press only where the die has no weight', () => {
    const kg = pieceKgByDie([{ dieNumber: 'die-1', partWeight: 2 }]);
    expect(pieceWeight('320T', 'DIE-1', kg)).toEqual({ kg: 2, estimated: false });
    expect(pieceWeight('320T', 'DIE-2', kg)).toEqual({ kg: 0.5, estimated: true });
    expect(pieceWeight('320T', undefined, kg).estimated).toBe(true);
  });
});

describe('yield by weight', () => {
  // 90 good + 10 rejected shells of 4 kg; 1,000 good clips of 0.02 kg.
  const records = [run('1600T', 'SHELL', 100, 10), run('150T', 'CLIP', 1000, 0)];
  const weigh = (_: string, job: string) => ({ kg: job === 'SHELL' ? 4 : 0.02, estimated: job === 'CLIP' });

  it('adds parts of different sizes in kilograms', () => {
    const k = aggregate(records, undefined, weigh);
    expect(k.goodKg).toBeCloseTo(380, 6);
    expect(k.rejectKg).toBeCloseTo(40, 6);
    expect(k.estimatedKg).toBeCloseTo(20, 6);
    expect(yieldPctOf(k.goodKg, k.rejectKg)).toBe(90.5);
    // By pieces the clips hide the shells.
    expect(yieldPctOf(k.output, k.scrap)).toBe(99.1);
  });

  it('is the yield by pieces for one part on its own', () => {
    const k = aggregate([records[0]], undefined, weigh);
    expect(yieldPctOf(k.goodKg, k.rejectKg)).toBe(yieldPctOf(k.output, k.scrap));
  });
});
