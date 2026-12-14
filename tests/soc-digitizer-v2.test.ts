// Contract of the photo reader (skill soc-sheet-digitizer-v2) with the MES:
// the reader's templates are the MES dictionary (no drift), its helper
// refuses unknown boxes, boxes of another page and empty readings, and what
// it writes (read.json v2, or v1 via export-v1) lands in the right box
// through the production chain: DAL load → readProposals → applyChanges →
// screenModel. Synthetic batch: no production photo or value is used.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { type SocStandard, applyChanges, readProposals, uncertainKeys } from '../src/core/soc';
import { asReadResult } from '../src/core/soc/photo-snapshot';
import { screenModel } from '../src/core/soc/screen-model';
import { SharePointDataLayer } from '../src/dal/sharepoint';
import { dictionaryOf, skillTemplates } from '../scripts/soc-dictionary-lib';
import { FakeSharePoint } from './fake-sharepoint';

const L = layoutsJson as unknown as SocLayouts;
const SKILL = join(__dirname, '..', '.claude', 'skills', 'soc-sheet-digitizer-v2');
const PY = join(SKILL, 'scripts', 'soc_v2.py');
const python = ['python3', 'python'].find((p) => spawnSync(p, ['--version']).status === 0);
const dir = mkdtempSync(join(tmpdir(), 'soc-v2-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const py = (...args: string[]) => spawnSync(python!, ['-I', PY, ...args], { encoding: 'utf8' });
const std = (values: SocStandard['values'], ms: SocStandard['ms'] = {}): SocStandard =>
  ({ title: '999|Batt1|BASE', die: '999', press: 'Batt1', partNum: '', status: 'Provisional', revision: 1, product: '', values, ms, equip: {}, basisRecord: '', sheetDate: '', setBy: '', verifiedBy: '', verifiedDate: '', toConfirm: '', notes: '', lastEventId: '' }) as SocStandard;

function shown(view: { values: SocStandard['values']; ms: SocStandard['ms'] }, press = 'Batt1') {
  const m = screenModel(L, press, view, { today: '2026-12-11', dieZones: 0 });
  const out = new Map<string, Array<{ value: string; page: string; unit: string }>>();
  m.shown.forEach((bl, pi) =>
    bl.forEach((b) => b.rows.flat().forEach((c) => {
      if (c.kind !== 'value' || !c.id || c.value === '') return;
      out.set(c.id, [...(out.get(c.id) ?? []), { value: c.value, page: m.pages[pi].tab, unit: c.unit }]);
    })),
  );
  const aux = m.aux.flatMap((a) => a.blocks.flatMap((b) => b.rows.flat().filter((c) => c.kind === 'value' && c.value !== '').map((c) => `${(c as { id?: string }).id}=${(c as { value: string }).value}`)));
  return { out, review: m.review, aux };
}

describe('reader templates = MES dictionary', () => {
  it('assets/hmi_templates.json is what the MES layouts give now (run npm run soc:dictionary -- --skill … after a template change)', () => {
    const asset = JSON.parse(readFileSync(join(SKILL, 'assets', 'hmi_templates.json'), 'utf8'));
    const { fingerprint, entries } = dictionaryOf(L);
    const { built: _b, ...rest } = asset;
    expect(rest).toEqual(JSON.parse(JSON.stringify(skillTemplates(L, fingerprint))));
    // every dictionary box of an HMI press is a box the reader can read, once
    const readable = Object.values<any>(asset.machines).flatMap((m: any) => m.pages.flatMap((p: any) => p.blocks.flatMap((b: any) => b.boxes.map((x: any) => x.id))));
    expect(new Set(readable).size).toBe(readable.length);
    expect(entries.map((e) => e.id).sort()).toEqual([...readable].sort());
  });

  it('presses without HMI photos have no boxes to read (paper mode), not a borrowed template', () => {
    const asset = JSON.parse(readFileSync(join(SKILL, 'assets', 'hmi_templates.json'), 'utf8'));
    for (const p of ['150T', '125T']) expect(asset.machines[p]).toMatchObject({ mode: 'paper', pages: [] });
  });
});

describe.skipIf(!python)('reader helper (soc_v2.py) → MES', () => {
  const batch = join(dir, 'Photos', '999', 'Batt1', '2026-12-11 Day TEST');
  const read = join(batch, 'read.v2.json');

  it('starts a v2 reading from job.json and refuses what would misplace a value', () => {
    execFileSync('mkdir', ['-p', batch]);
    for (const f of ['01.jpg', '02.jpg', '03.jpg', '04.jpg']) writeFileSync(join(batch, f), 'x');
    writeFileSync(join(batch, 'job.json'), JSON.stringify({ schema: 1, batchId: 'TEST-1', die: '999', press: 'Batt1', takenAt: '2026-12-11T08:00:00', photos: 4 }));
    expect(py('new', batch).status).toBe(0);
    // a reading before the photo's page is known
    expect(py('add', read, '01.jpg', 'B1.MOLD.COUNT=5').status).toBe(1);
    expect(py('page', read, '01.jpg', 'MOLD_EJECTOR').status).toBe(0);
    expect(py('page', read, '02.jpg', 'VALVE GATE 1').status).toBe(0);
    // unknown ID, box of another page, empty read, unsure without a reason: nothing is added
    for (const bad of [['B1.NOT.A_BOX=1'], ['B1.VG.VG01_DLY_TIME=1.20'], ['B1.MOLD.COUNT='], ['B1.MOLD.COUNT?=5']]) {
      const r = py('add', read, '01.jpg', ...bad);
      expect(r.status, bad[0]).toBe(1);
    }
    expect(JSON.parse(readFileSync(read, 'utf8')).observations).toEqual([]);
  });

  it('writes readings bound to box IDs; zero is a value; unsure and unknown pages stay marked', () => {
    expect(py('add', read, '01.jpg', 'B1.MOLD.COUNT=5', 'B1.MOLD.CYCLE_TIME=0').status).toBe(0);
    expect(py('add', read, '02.jpg', 'B1.VG.VG01_DLY_TIME=1.20', 'B1.VG.VG01_ACT_TIME=0.00', 'B1.VG.VG02_DLY_TIME?=1.5', '--quality', 'glare').status).toBe(0);
    expect(py('add', read, '02.jpg', 'B1.VG.VG01_DLY_TIME=1.30').status).toBe(1); // read twice: only with --replace
    expect(py('unknown', read, '03.jpg', 'screen half covered').status).toBe(0);
    // a device controller photo: device IDs only, never a press box
    expect(py('page', read, '04.jpg', 'DEVICE:VG').status).toBe(0);
    expect(py('add', read, '04.jpg', 'B1.VG.VG01_DLY_TIME=0.8').status).toBe(1);
    expect(py('add', read, '04.jpg', 'AUX.DME.ZONE01=200').status).toBe(1);
    expect(py('add', read, '04.jpg', 'AUX.VG.GATE01.DELAY=0.8', '--unit', 's').status).toBe(0);
    expect(py('page', read, '04.jpg', 'DEVICE:GAS').status).not.toBe(0); // no gas box IDs yet
    const v = py('validate', read);
    expect(v.status, v.stdout + v.stderr).toBe(0);
    expect(v.stdout).toMatch(/03\.jpg: page not identified/);
  });

  it('the v2 file goes through the DAL and the intake into the right boxes', async () => {
    const raw = JSON.parse(readFileSync(read, 'utf8'));
    if (!raw.observations.some((o: any) => o.cellId === 'B1.MOLD.CYCLE_TIME')) throw new Error('fixture: B1.MOLD.CYCLE_TIME missing');
    const r = asReadResult(raw, L)!;
    expect(r.press).toBe('Batt1');
    const unsure = uncertainKeys(r);
    const next = applyChanges(std({ EjectorCount: 2 }), readProposals(std({ EjectorCount: 2 }), r, L, unsure));
    const { out, review, aux } = shown(next);
    // the external valve-gate controller reading is on the device page, not on the press's VALVE GATE 1 page
    expect(aux).toEqual(['AUX.VG.GATE01.DELAY=0.8']);
    expect(out.get('B1.MOLD.COUNT')).toEqual([{ value: '5', page: 'MOLD\nEJECTOR', unit: '' }]);
    expect(out.get('B1.MOLD.CYCLE_TIME')?.map((x) => x.value)).toEqual(['0']);
    expect(out.get('B1.VG.VG01_DLY_TIME')).toEqual([{ value: '1.20', page: 'VALVE\nGATE 1', unit: 's' }]);
    expect(out.get('B1.VG.VG01_ACT_TIME')?.map((x) => x.value)).toEqual(['0.00']);
    // the unsure reading fills its own empty box only, marked unsure
    expect(out.get('B1.VG.VG02_DLY_TIME')?.map((x) => x.value)).toEqual(['1.5']);
    expect([...unsure].some((k) => k.includes('B1.VG.VG02_DLY_TIME'))).toBe(true);
    expect([...unsure]).toContain('photo:03.jpg');
    expect(review).toEqual([]);
  });

  it('export-v1 gives the same boxes for an MES that only takes v1', () => {
    expect(py('export-v1', read, '--out', join(batch, 'read.v1.json')).status).toBe(0);
    const v1 = JSON.parse(readFileSync(join(batch, 'read.v1.json'), 'utf8'));
    const a = shown(applyChanges(std({}), readProposals(std({}), v1, L))).out;
    const b = shown(applyChanges(std({}), readProposals(std({}), asReadResult(JSON.parse(readFileSync(read, 'utf8')), L)!, L))).out;
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
  });

  it('compare lists, by box ID, what a rescan changed against the old reading', () => {
    writeFileSync(join(batch, 'read.json'), JSON.stringify({ batchId: 'TEST-1', record: { fields: { EjectorCount: 2 }, machine_specific: { 'VALVE GATE1 > VG01 DLY TIME @B1.VG.VG01_DLY_TIME': ['1.2', 's'], 'Injection > 1P1': ['90/80'] } } }));
    const c = py('compare', join(batch, 'read.json'), read);
    expect(c.status).toBe(0);
    expect(c.stdout).toMatch(/DIFF  B1\.MOLD\.COUNT: old '2' → rescan '5'/);
    expect(c.stdout).not.toMatch(/DIFF  B1\.VG\.VG01_DLY_TIME/); // 1.2 = 1.20
    expect(c.stdout).toMatch(/LOOSE ms Injection > 1P1 = 90\/80/);
  });

  it('a v2 read.json beside the photos on SharePoint is read through the DAL', async () => {
    const SITE = 'https://example.sharepoint.com/sites/pmd';
    const PMDSOC = '/sites/pmd/Shared Documents/Data/PMDSOC';
    const site = new FakeSharePoint(SITE);
    const undo = site.install();
    try {
      site.seedFile(`${PMDSOC}/Photos/999/Batt1/x/read.json`, readFileSync(read, 'utf8'));
      const dal = new SharePointDataLayer({ siteUrl: SITE, socFolderPath: PMDSOC });
      const r = await dal.getSocReadResult({ batchId: 'TEST-1', die: '999', press: 'Batt1', partNum: '', jobNumber: '', setter: '', shift: '', takenAt: '', photosFolder: 'Photos/999/Batt1/x', photoCount: 3, status: 'Waiting', reviewedBy: '', reviewedAt: '', eventId: '' });
      expect(r?.press).toBe('Batt1');
      expect(Object.keys(r!.record.machine_specific as object).filter((k) => k.endsWith('@B1.MOLD.COUNT'))).toHaveLength(1);
    } finally {
      undo();
    }
  });
});

// The reader's image steps (straighten → calibrated boxes → box tiles → region
// on the photo → snapshot close/revise) on a synthetic photo with a known
// perspective. Needs Pillow; skipped where it is not installed.
const pillow = !!python && spawnSync(python, ['-c', 'import PIL'], { encoding: 'utf8' }).status === 0;
describe.skipIf(!pillow)('reader image pipeline (Pillow)', () => {
  it('a tilted photo is straightened, matched to the calibrated page and every box cut and located', () => {
    const r = spawnSync(python!, ['-m', 'unittest', 'discover', '-s', join(SKILL, 'tests'), '-t', join(SKILL, 'tests')], { encoding: 'utf8', timeout: 120_000 });
    expect(r.stderr).toMatch(/\nOK\s*$/);
  }, 130_000);
});
