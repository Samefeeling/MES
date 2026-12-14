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
