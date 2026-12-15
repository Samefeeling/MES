// The SOC review queue resolved: a value with no box moved into the box the
// person picks (the old name cleared), or removed; the boxes offered by name.
import { describe, expect, it } from 'vitest';
import { applyChanges, type SocStandard } from '../src/core/soc';
import type { SocBlock } from '../src/core/soc-layout';
import { boxChoices, choicesFor, reviewMoveChanges, reviewRemoveChanges } from '../src/core/soc/review-resolve';

const std = (): SocStandard =>
  ({ values: { Inj1_SPD: 30, Odd_Col: 5 }, ms: { 'Injection > Mystery': ['2.5', 's'] } }) as unknown as SocStandard;

const blocks: SocBlock[][] = [
  [
    {
      title: 'Injection',
      span: 1,
      rows: [
        [{ kind: 'empty' }, { kind: 'head', text: 'Stage 1' }],
        [{ kind: 'label', text: 'Speed' }, { kind: 'value', key: 'Inj1_SPD', value: '30', unit: 'mm/s', id: 'B1' }],
        [{ kind: 'label', text: 'Delay' }, { kind: 'value', key: 'ms:Inject. Delay @B2', value: '', unit: 's', id: 'B2' }],
        [{ kind: 'label', text: 'Fixed' }, { kind: 'value', key: '', value: '', unit: '' }],
      ],
    },
  ],
];

describe('SOC review queue — resolving', () => {
  const boxes = boxChoices(blocks, ['P1 Injection']);

  it('offers every box that takes a value, by its screen name', () => {
    expect(boxes).toEqual([
      { key: 'Inj1_SPD', id: 'B1', label: 'P1 Injection › Injection › Speed · Stage 1', value: '30' },
      { key: 'ms:Inject. Delay @B2', id: 'B2', label: 'P1 Injection › Injection › Delay · Stage 1', value: '' },
    ]);
  });

  it('puts the candidate boxes first, then the empty ones', () => {
    const item = { key: 'ms:Injection > Mystery', value: '2.5', unit: 's', reason: 'ambiguous' as const, candidates: ['B1'] };
    expect(choicesFor(item, boxes).map((b) => b.id)).toEqual(['B1', 'B2']);
    expect(choicesFor({ ...item, candidates: [] }, boxes).map((b) => b.id)).toEqual(['B2', 'B1']);
  });

  it('moves a screen value into a box and clears the old name', () => {
    const item = { key: 'ms:Injection > Mystery', value: '2.5', unit: 's', reason: 'unmapped' as const };
    const next = applyChanges(std(), reviewMoveChanges(std(), item, boxes[1]));
    expect(next.ms['Inject. Delay @B2']?.[0]).toBe('2.5');
    expect(next.ms['Inject. Delay @B2']?.[1]).toBe('s');
    expect(next.ms['Injection > Mystery']).toBeUndefined();
  });

  it('moves a column into a column box as a number', () => {
    const item = { key: 'Odd_Col', value: '5', unit: '', reason: 'unmapped-column' as const };
    const ch = reviewMoveChanges(std(), item, boxes[0]);
    expect(ch[0]).toMatchObject({ key: 'Inj1_SPD', from: 30, to: 5 });
    const next = applyChanges(std(), ch);
    expect(next.values.Inj1_SPD).toBe(5);
    expect(next.values.Odd_Col).toBeUndefined();
  });

  it('removes a value', () => {
    const item = { key: 'Odd_Col', value: '5', unit: '', reason: 'unmapped-column' as const };
    expect(reviewRemoveChanges(std(), item)).toEqual([{ key: 'Odd_Col', from: 5, to: null, reason: 'Review queue: removed' }]);
  });
});

describe('deviceMoveChanges (a device page read as the wrong device)', () => {
  it('moves hot-runner zones to the same-numbered nozzle heaters and clears them on the hot runner', async () => {
    const { deviceMoveChanges } = await import('../src/core/soc/review-resolve');
    const { auxPages } = await import('../src/core/soc-layout');
    const { applyChanges } = await import('../src/core/soc');
    const L = (await import('../src/dal/soc-layouts.json')).default as never;
    const std = { values: {}, ms: { 'DME > Zone 1 @AUX.DME.ZONE01': ['245', '°C'], 'DME > Zone 2 @AUX.DME.ZONE02': ['250', '°C'] } } as never;
    const dme = auxPages(L, '850T', std, { today: '2026-12-15' }).find((a) => a.aux === 'dme')!;
    const ch = deviceMoveChanges(std, dme.blocks, 'heat');
    const after = applyChanges({ ...(std as object), title: 'T', die: '1', press: '850T', partNum: '', status: 'Provisional', revision: 1, product: '', equip: {}, basisRecord: '', sheetDate: '' } as never, ch);
    const pages = auxPages(L, '850T', after as never, { today: '2026-12-15' });
    const vals = (aux: string) =>
      pages.find((a) => a.aux === aux)!.blocks.flatMap((b) => b.rows.flat()).filter((c) => c.kind === 'value' && c.value !== '').map((c) => (c.kind === 'value' ? [c.id, c.value] : []));
    expect(vals('heat')).toEqual([
      ['AUX.HEAT.NOZZLE01', '245'],
      ['AUX.HEAT.NOZZLE02', '250'],
    ]);
    expect(vals('dme')).toEqual([]);
  });
});
