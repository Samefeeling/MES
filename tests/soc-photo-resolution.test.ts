// skill soc-hmi-redesign Tests 4, 5, 6, 10, 11, 12 — photo values against old
// standards, other names of the same box, history fill, zeros, units, repeated
// and late batches. Through the production code: readProposals → applyChanges
// (intake), carryOver (latest view), screenModel (what the page draws),
// takeInReadings (background intake, memory backend).
import { describe, expect, it, vi } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import { type SocLayouts, carryOver } from '../src/core/soc-layout';
import { type SocRead, type SocReadResult, type SocStandard, applyChanges, readProposals } from '../src/core/soc';
import { screenModel } from '../src/core/soc/screen-model';
import { MemoryDataLayer } from '../src/dal/memory';
import type { PmdDataLayer } from '../src/dal/types';

const L = layoutsJson as unknown as SocLayouts;
const dict = (layoutsJson as unknown as { params: Record<string, string> }).params;
const today = '2026-12-11';
const ID = 'B1.MOLD.COUNT';
const KEY = `${dict[ID]} @${ID}`;

const std = (values: SocStandard['values'], ms: SocStandard['ms'] = {}, status: SocStandard['status'] = 'Approved'): SocStandard =>
  ({ title: '999|Batt1|BASE', die: '999', press: 'Batt1', partNum: '', status, revision: 2, product: '', values, ms, equip: {}, basisRecord: '', sheetDate: '', setBy: '', verifiedBy: '', verifiedDate: '', toConfirm: '', notes: '', lastEventId: '' }) as SocStandard;
const reading = (ms: Record<string, [string, string?, string?]>, extra: Partial<SocReadResult> = {}): SocReadResult => ({ batchId: 'B', recordId: '', die: '999', press: 'Batt1', readAt: '', reader: 'test', record: { machine_specific: ms }, ...extra });
const intake = (old: SocStandard, r: SocReadResult) => applyChanges(old, readProposals(old, r, L));

/** Every drawn box with this ID on the press's own pages: [value, unit, page title]. */
function boxes(view: { values: SocStandard['values']; ms: SocStandard['ms'] }, id: string, press = 'Batt1') {
  const m = screenModel(L, press, view, { today, dieZones: 0 });
  const out: Array<{ value: string; unit: string; page: string; conflict?: string[] }> = [];
  m.shown.forEach((bl, pi) => bl.forEach((b) => b.rows.flat().forEach((c) => c.kind === 'value' && c.id === id && out.push({ value: c.value, unit: c.unit, page: m.pages[pi].title ?? m.pages[pi].tab, conflict: c.conflict }))));
  return out;
}

describe('Test 4: new photo against an old standard column', () => {
  it('shows the photo value 5; the approved standard object keeps 2', () => {
    const approved = std({ EjectorCount: 2 });
    const next = intake(approved, reading({ [KEY]: ['5'] }));
    expect(boxes(next, ID)).toEqual([{ value: '5', unit: '', page: '[Mold & Ejector]', conflict: undefined }]);
    // one value per box: the column the standard holds the box by is the one updated, no second key
    expect(next.values.EjectorCount).toBe(5);
    expect(Object.keys(next.ms)).toEqual([]);
    // the approved standard itself is not changed
    expect(approved.values.EjectorCount).toBe(2);
    expect(boxes(approved, ID)[0].value).toBe('2');
  });

  it('an old intake that left both (column 2, photo 5) is a conflict in the box, photo value shown, both kept', () => {
    const both = std({ EjectorCount: 2 }, { [KEY]: ['5'] });
    const b = boxes(both, ID);
    expect(b).toHaveLength(1);
    expect(b[0].value).toBe('5');
    expect(b[0].conflict).toEqual([`5 (${KEY})`, '2 (EjectorCount)']);
    const m = screenModel(L, 'Batt1', both, { today });
    expect(m.review.some((r) => r.reason === 'conflict')).toBe(true);
  });
});

describe('Test 5: the same box under another name', () => {
  it('the newest reading wins, one box, one stored key', () => {
    const next = intake(std({}, { [`Old > Count @${ID}`]: ['2'] }), reading({ [`Mold & Ejector > Count @${ID}`]: ['5'] }));
    expect(boxes(next, ID).map((b) => b.value)).toEqual(['5']);
    expect(next.ms).toEqual({ [`Old > Count @${ID}`]: ['5'] });
  });
  it('two different readings of one box in one batch are kept both and shown as a conflict, not picked by order', () => {
    const next = intake(std({}), reading({ [`A > Count @${ID}`]: ['5'], [`B > Count @${ID}`]: ['6'] }));
    const b = boxes(next, ID);
    expect(b).toHaveLength(1);
    expect(b[0].conflict).toHaveLength(2);
    expect(Object.keys(next.ms).sort()).toEqual([`A > Count @${ID}`, `B > Count @${ID}`]);
  });
});

describe('Test 6: history fills only boxes the current setting does not hold', () => {
  it('current photo 5 is not covered by history EjectorCount 2', () => {
    const got = carryOver({}, { [KEY]: ['5'] }, [{ label: 'older', values: { EjectorCount: 2, Ejec1FWD_PRES: 40 }, ms: {} }], { layouts: L, press: 'Batt1' });
    expect(boxes(got, ID).map((b) => b.value)).toEqual(['5']);
    expect(got.values.EjectorCount).toBeUndefined();
    // a box the photo did not show is filled, and says where from
    expect(got.values.Ejec1FWD_PRES).toBe(40);
    expect(got.from).toEqual({ Ejec1FWD_PRES: 'older' });
  });
  it('history under an old label of the same box ID does not fill either', () => {
    const got = carryOver({ EjectorCount: 5 }, {}, [{ label: 'older', values: {}, ms: { [`Old > Count @${ID}`]: ['2'] } }], { layouts: L, press: 'Batt1' });
    expect(got.ms).toEqual({});
    expect(got.from).toEqual({});
  });
});

describe('Test 10: zero is a value, not a blank', () => {
  it.each(['0', '0.0', '0.00'])('%s is drawn and kept', (z) => {
    const next = intake(std({}), reading({ [KEY]: [z] }));
    expect(boxes(next, ID).map((b) => b.value)).toEqual([z === '0' ? '0' : z]);
    const col = intake(std({ EjectorCount: 3 }), reading({ [KEY]: [z] }));
    expect(col.values.EjectorCount).toBe(0);
    expect(boxes(col, ID).map((b) => b.value)).toEqual(['0']);
  });
});

describe('Test 11: units as the press shows them, never converted', () => {
  it.each([
    ['B1.MOLD.CYCLE_TIME', 's'],
    ['B1.MOLD.EJE_B_POS', 'mm'],
    ['B1.MOLD.VC1', '%'],
    ['B1.TEMP.HE_SETVALUE', '°C'],
  ])('%s keeps %s', (id, unit) => {
    const view = intake(std({}), reading({ [`${dict[id]} @${id}`]: ['12.5', unit] }));
    expect(boxes(view, id)).toMatchObject([{ value: '12.5' }]);
    expect(view.ms[`${dict[id]} @${id}`]).toEqual(['12.5', unit]);
  });
  it('bar, MPa and mm/s read off other presses stay as read', () => {
    for (const [press, id, u] of [
      ['1300T', 'T13.INJ.SET', 'bar'],
      ['550T', 'T55.INJ.FILL.STAGE01.PRESSURE', 'MPa'],
      ['1300T', 'T13.INJ.STAGE01.SPEED', 'mm/s'],
    ] as const) {
      const r = reading({ [`${dict[id]} @${id}`]: ['80', u] }, { press });
      const s0: SocStandard = { ...std({}), press };
      const view = applyChanges(s0, readProposals(s0, r, L));
      expect(Object.values(view.ms)[0]).toEqual(['80', u]);
      expect(boxes(view, id, press).map((b) => b.value)).toEqual(['80']);
    }
  });
});

describe('Test 12 and approval: background intake (memory backend)', () => {
  const batch = (o: Partial<SocRead>): SocRead => ({
    batchId: 'B-1', die: '777', press: 'Batt1', partNum: '', jobNumber: 'J1', setter: 'Sam', shift: 'D', takenAt: '2026-12-10T08:00:00',
    photosFolder: '777/Batt1/x', photoCount: 1, status: 'Waiting', reviewedBy: '', reviewedAt: '', eventId: '', ...o,
  });
  async function run(dal: MemoryDataLayer, reads: Record<string, SocReadResult>, list: SocRead[]) {
    vi.resetModules();
    const m = await import('../src/ui/soc-intake');
    const d = Object.create(dal) as PmdDataLayer;
    d.getDeviceId = () => 'T';
    d.getSocReadResult = async (r: SocRead) => reads[r.batchId] ?? null;
    d.claimSocRead = async () => true;
    return m.takeInReadings(d, list);
  }
  const shown = async (dal: MemoryDataLayer) => {
    const s = (await dal.getSocBundle('777', 'Batt1')).standards.find((x) => x.partNum === '')!;
    return { s, v: boxes(s, ID).map((b) => b.value) };
  };

  it('the same batch read twice changes nothing the second time', async () => {
    const dal = new MemoryDataLayer();
    const r = reading({ [KEY]: ['5'] }, { die: '777', batchId: 'B-1' });
    expect(await run(dal, { 'B-1': r }, [batch({})])).toHaveLength(1);
    const first = await shown(dal);
    expect(await run(dal, { 'B-2': { ...r, batchId: 'B-2' } }, [batch({ batchId: 'B-2', takenAt: '2026-12-10T08:00:00' })])).toHaveLength(0);
    const second = await shown(dal);
    expect(second.v).toEqual(['5']);
    expect(second.s.revision).toBe(first.s.revision);
  });

  it('an older batch read late does not replace what a newer batch set', async () => {
    const dal = new MemoryDataLayer();
    await run(dal, { N: reading({ [KEY]: ['5'] }, { die: '777', batchId: 'N' }) }, [batch({ batchId: 'N', takenAt: '2026-12-10T10:00:00' })]);
    await run(dal, { O: reading({ [KEY]: ['3'], [`${dict['B1.MOLD.HOLD']} @B1.MOLD.HOLD`]: ['1.5'] }, { die: '777', batchId: 'O' }) }, [batch({ batchId: 'O', takenAt: '2026-12-10T07:00:00' })]);
    const { s, v } = await shown(dal);
    expect(v).toEqual(['5']);
    // what only the older batch has still fills in
    expect(boxes(s, 'B1.MOLD.HOLD').map((b) => b.value)).toEqual(['1.5']);
  });

  it('photos on an approved standard: the new revision waits for approval, the approved values stay in its event', async () => {
    const dal = new MemoryDataLayer();
    await run(dal, { A: reading({ [KEY]: ['2'] }, { die: '777', batchId: 'A' }) }, [batch({ batchId: 'A', takenAt: '2026-12-09T08:00:00' })]);
    const cur = (await dal.getSocBundle('777', 'Batt1')).standards.find((x) => x.partNum === '')!;
    await dal.saveSoc({ event: { ...((await dal.listSocEvents({ die: '777' }))[0]), id: 'APPROVE-1', type: 'Approve', changes: [] }, history: [], standard: { ...cur, status: 'Approved' } });
    await run(dal, { B: reading({ [KEY]: ['5'] }, { die: '777', batchId: 'B' }) }, [batch({ batchId: 'B', takenAt: '2026-12-10T08:00:00' })]);
    const { s, v } = await shown(dal);
    expect(v).toEqual(['5']);
    expect(s.status).toBe('Provisional');
    const ev = (await dal.listSocEvents({ die: '777' })).find((e) => e.type === 'AIRead' && e.needsApproval)!;
    expect(ev.changes.find((c) => c.key.endsWith(ID))).toMatchObject({ from: '2', to: '5' });
  });
});
