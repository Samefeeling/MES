// skill soc-hmi-redesign §8, §9.3 — photo snapshots: read.json v1 (current
// reader) and the v2 contract (every observation names its box), statuses,
// template versions, one destination per observation, immutability.
import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocReadResult } from '../src/core/soc';
import type { SocLayouts } from '../src/core/soc-layout';
import { registryFor } from '../src/core/soc/parameter-registry';
import { type SocReadV2, photoSnapshot, v2ToV1 } from '../src/core/soc/photo-snapshot';

const L = layoutsJson as unknown as SocLayouts;
const dict = (layoutsJson as unknown as { params: Record<string, string> }).params;
const reg = registryFor(L, 'Batt1');

const v2 = (obs: SocReadV2['observations'], o: Partial<SocReadV2> = {}): SocReadV2 => ({
  schemaVersion: 2, machineId: 'Batt1', templateVersion: 'v1', batchId: 'BATCH-001', takenAt: '2026-12-11T10:30:00', observations: obs, ...o,
});

describe('read.json v2 (box IDs)', () => {
  it('binds each observation to its box; uncertain and unreadable stay in their box, marked', () => {
    const s = photoSnapshot(
      reg,
      v2([
        { observationId: 'O1', cellId: 'B1.VG.VG01_DLY_TIME', rawText: '1.20', value: '1.20', unit: 's', status: 'read', quality: 'clear' },
        { observationId: 'O2', cellId: 'B1.VG.VG01_ACT_TIME', rawText: '6O.00', value: '60.00', unit: 's', status: 'uncertain', quality: 'glare' },
        { observationId: 'O3', cellId: 'B1.VG.VG02_ACT_TIME', value: '', status: 'unreadable', quality: 'blurred' },
      ]),
      { layouts: L },
    );
    expect(s.schemaVersion).toBe(2);
    expect(s.cells.get('B1.VG.VG01_DLY_TIME')).toMatchObject({ value: '1.20', unit: 's', status: 'read' });
    expect(s.cells.get('B1.VG.VG01_ACT_TIME')).toMatchObject({ value: '60.00', status: 'uncertain' });
    // nothing guessed for an unreadable box (no neighbour, no history)
    expect(s.cells.get('B1.VG.VG02_ACT_TIME')).toBeUndefined();
    expect(s.review).toEqual([]);
  });

  it('an observation for a box the template does not have goes to review (no fuzzy match)', () => {
    const s = photoSnapshot(reg, v2([{ observationId: 'O1', cellId: 'B1.VG.VG09_DLY_TIME', value: '1', status: 'read' }]), { layouts: L });
    expect(s.cells.size).toBe(0);
    expect(s.review[0]).toMatchObject({ reason: 'unknown-id', value: '1' });
  });

  it('a batch read against another template version is held for template confirmation', () => {
    const s = photoSnapshot(reg, v2([{ observationId: 'O1', cellId: 'B1.MOLD.COUNT', value: '5', status: 'read' }], { templateVersion: 'v2' }), { layouts: L });
    expect(s.templateNow).toBe('v1');
    expect(s.review.some((r) => r.key === 'batch:BATCH-001' && /template/.test(r.detail ?? ''))).toBe(true);
  });

  it('an unidentified page is reviewed, not guessed', () => {
    const s = photoSnapshot(reg, v2([], { unknownPages: [{ photo: '03.jpg', note: 'no title bar' }] }), { layouts: L });
    expect(s.review).toEqual([expect.objectContaining({ key: 'photo:03.jpg', reason: 'unmapped' })]);
  });

  it('v2 maps to the v1 shape the intake takes, with the dictionary label and box ID', () => {
    const r = v2ToV1(v2([{ observationId: 'O1', cellId: 'B1.MOLD.COUNT', value: '5', status: 'read' }]), dict);
    expect(r.record.machine_specific).toEqual({ 'Mold & Ejector > Count @B1.MOLD.COUNT': ['5'] });
    expect(r.press).toBe('Batt1');
  });
});

describe('read.json v1 (current reader)', () => {
  const v1: SocReadResult = {
    batchId: 'B1', recordId: 'MES/B1', die: '269', press: 'Batt1', readAt: '2026-12-11', reader: 'claude',
    record: {
      machine_specific: ['Mold & Ejector > Count @B1.MOLD.COUNT = 5', 'Valve gate > Gate 1 DEL = 1.20 [s]', 'Monitor > Cycle = 61.2 [s]', 'Packing > Bag = 50', 'Mystery > Box = 3'],
      fields: { Inj1_PRES: 120 },
      uncertain: [{ field: 'ms:Valve gate > Gate 1 DEL', note: 'glare' }],
    },
  };
  it('gives every line one destination and keeps the input unchanged', () => {
    const before = JSON.stringify(v1);
    const s = photoSnapshot(reg, v1, { layouts: L });
    expect(JSON.stringify(v1)).toBe(before);
    expect(Object.fromEntries([...s.disposition].map(([k, d]) => [k, d.to]))).toEqual({
      'ms:Mold & Ejector > Count @B1.MOLD.COUNT': 'machine',
      'ms:Valve gate > Gate 1 DEL': 'machine',
      'ms:Monitor > Cycle': 'excluded',
      'ms:Packing > Bag': 'note',
      'ms:Mystery > Box': 'review',
      Inj1_PRES: 'machine',
    });
    expect(s.cells.get('B1.VG.VG01_DLY_TIME')).toMatchObject({ value: '1.20', unit: 's', status: 'uncertain' });
    expect(s.cells.get('B1.INJ.PRE_PRE_1')).toMatchObject({ value: '120', status: 'read' });
  });
});
