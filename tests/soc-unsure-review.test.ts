import { describe, expect, it } from 'vitest';
import type { SocEvent, SocReadResult } from '../src/core/soc';
import { readingOfChoice, unsureItems } from '../src/core/soc/unsure-review';
import { newerPhotoKeys } from '../src/ui/soc-intake';

const read = (record: SocReadResult['record'] & Record<string, unknown>): SocReadResult => ({
  batchId: 'B-1',
  recordId: 'R-1',
  die: '269',
  press: 'Batt1',
  readAt: '2026-12-15T09:00:00',
  reader: 'soc-sheet-digitizer-v2',
  record,
});

describe('unsureItems (reviewUnsureInMes delivery)', () => {
  it('lists an unsure value with what the photo showed', () => {
    const items = unsureItems(
      read({
        machine_specific: { 'Core 1 in delay @B1.CORE.1_IN_DELAY': ['0.20', 's', 'uncertain'] },
        uncertain: [{ field: 'ms:Core 1 in delay @B1.CORE.1_IN_DELAY', note: 'review in MES (location): not calibrated' }],
      }),
    );
    expect(items).toEqual([
      {
        field: 'ms:Core 1 in delay @B1.CORE.1_IN_DELAY',
        label: 'Core 1 in delay',
        id: 'B1.CORE.1_IN_DELAY',
        candidates: [{ value: '0.20', unit: 's', photo: '' }],
        note: 'review in MES (location): not calibrated',
        kind: 'value',
      },
    ]);
  });

  it('lists every candidate of a conflict once, never a picked value', () => {
    const items = unsureItems(
      read({
        machine_specific: {},
        uncertain: [{ field: 'ms:Mould count @B1.MOLD.COUNT', note: 'conflict: 5 (01.jpg) / 9 (02.jpg)' }],
        conflicts: [
          {
            id: 'B1.MOLD.COUNT',
            candidates: [
              { value: '5', unit: '', photo: '01.jpg', status: 'read' },
              { value: '9', unit: '', photo: '02.jpg', status: 'read' },
              { value: '5', unit: '', photo: '03.jpg', status: 'read' },
            ],
          },
        ],
      }),
    );
    expect(items[0].kind).toBe('conflict');
    expect(items[0].candidates).toEqual([
      { value: '5', unit: '', photo: '01.jpg, 03.jpg' },
      { value: '9', unit: '', photo: '02.jpg' },
    ]);
  });

  it('keeps a photo whose page was not identified, and old plain-string marks', () => {
    const items = unsureItems(read({ fields: { Barrel_Z1: 230 }, uncertain: ['Barrel_Z1: glare', { field: 'photo:04.jpg', note: 'page not identified' }] }));
    expect(items[0].note).toBe('glare');
    expect(items.map((i) => [i.kind, i.field, i.candidates.map((c) => c.value)])).toEqual([
      ['value', 'Barrel_Z1', ['230']],
      ['photo', 'photo:04.jpg', []],
    ]);
  });

  it('cuts the reading down to the chosen value for the normal proposal path', () => {
    const r = read({ machine_specific: {}, uncertain: [{ field: 'ms:Mould count @B1.MOLD.COUNT' }], conflicts: [{ id: 'B1.MOLD.COUNT', candidates: [{ value: '9', photo: '02.jpg' }] }] });
    const [it] = unsureItems(r);
    expect(readingOfChoice(r, it, it.candidates[0]).record).toEqual({ machine_specific: { 'Mould count @B1.MOLD.COUNT': ['9'] } });
  });
});

describe('newerPhotoKeys', () => {
  const ev = (o: Partial<SocEvent>): SocEvent => ({ socTitle: 'T', state: 'Saved', changes: [], ...o }) as SocEvent;
  it('a hand edit saved after the photos were taken is never undone by their late reading', () => {
    const events = [
      ev({ type: 'Adjust', at: '2026-12-15T10:00:00', changes: [{ key: 'Barrel_Z1', from: 220, to: 225 }] }),
      ev({ type: 'Adjust', at: '2026-12-15T07:00:00', changes: [{ key: 'Barrel_Z2', from: 220, to: 225 }] }),
      ev({ type: 'AIRead', at: '2026-12-15T12:00:00', reason: 'Photos 2026-12-15 09:00 read (x)', changes: [{ key: 'ms:A @X', from: '1', to: '2' }] }),
    ];
    expect([...newerPhotoKeys(events, 'T', '2026-12-15T08:15:00')].sort()).toEqual(['Barrel_Z1', 'ms:A @X']);
  });
});
