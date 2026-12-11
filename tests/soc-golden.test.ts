// Real-photo acceptance (skill soc-hmi-redesign §18): person-annotated photos
// against the reader's read.json through the production chain. The photos
// and annotations are production data, outside git ($SOC_GOLDEN_DIR); without
// them every machine is NOT VERIFIED (asserted: never reported as PASS).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { type SocGoldenExpected, type SocGoldenResult, compareGolden, goldenTable } from '../src/core/soc/golden';

const L = layoutsJson as unknown as SocLayouts;
const MACHINES = ['1600T', '1300T', 'Batt1', 'Batt2', '850T', '550T', '320T', '150T', '125T'];
const dir = process.env.SOC_GOLDEN_DIR ?? '';

function load(): SocGoldenResult[] {
  if (!dir || !existsSync(join(dir, 'expected'))) return [];
  return readdirSync(join(dir, 'expected'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const exp = JSON.parse(readFileSync(join(dir, 'expected', f), 'utf8')) as SocGoldenExpected;
      const rf = join(dir, 'fixtures', f.replace(/\.json$/, '.read.json'));
      if (!existsSync(rf)) return { machine: exp.machine, page: exp.page, photo: exp.referencePhoto, cells: exp.cells.length, wrongPosition: [], wrongValue: [], wrongUnit: [], missing: [], extra: [], verdict: 'NOT VERIFIED', note: 'no read.json' } as SocGoldenResult;
      return compareGolden(L, exp, JSON.parse(readFileSync(rf, 'utf8')));
    });
}

describe('real-photo acceptance', () => {
  const results = load();
  it('reports every machine; one without an annotated photo is NOT VERIFIED, never PASS', () => {
    const table = goldenTable(L, results, MACHINES);
    console.log(`\nSOC real-photo acceptance (${dir || 'SOC_GOLDEN_DIR not set'})\n${table}`);
    for (const r of results) if (r.verdict === 'FAIL') console.log(JSON.stringify(r, null, 1));
    if (dir) {
      mkdirSync(join(dir, 'reports'), { recursive: true });
      writeFileSync(join(dir, 'reports', `golden-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({ table, results }, null, 1));
    }
    for (const m of MACHINES) if (!results.some((r) => r.machine === m && r.verdict !== 'NOT VERIFIED')) expect(table).toMatch(new RegExp(`\\| ${m} \\| \\d+ \\| NOT VERIFIED \\|`));
    expect(results.filter((r) => r.verdict === 'FAIL').map((r) => `${r.machine} ${r.page} ${r.photo}`)).toEqual([]);
  });

  it('the schema example is not an annotation and never verifies anything', () => {
    const ex = JSON.parse(readFileSync(join(__dirname, 'soc-golden/expected/_example.json'), 'utf8')) as SocGoldenExpected;
    const r = compareGolden(L, ex, { batchId: 'x', recordId: '', die: '', press: 'Batt1', readAt: '', reader: '', record: { machine_specific: { 'VALVE GATE1 > DLY TIME @B1.VG.VG01_DLY_TIME': ['1.20', 's'] } } });
    expect(r.verdict).toBe('NOT VERIFIED');
    // with an annotator the comparison runs, and checks position, value and unit
    const ok = compareGolden(L, { ...ex, annotatedBy: 'test', annotatedAt: 'now' }, { batchId: 'x', recordId: '', die: '', press: 'Batt1', readAt: '', reader: '', record: { machine_specific: { 'VALVE GATE1 > DLY TIME @B1.VG.VG01_DLY_TIME': ['1.20', 's'] } } });
    expect(ok.verdict).toBe('PASS');
    const bad = compareGolden(L, { ...ex, annotatedBy: 'test', annotatedAt: 'now' }, { batchId: 'x', recordId: '', die: '', press: 'Batt1', readAt: '', reader: '', record: { machine_specific: { 'VALVE GATE1 > DLY TIME @B1.VG.VG01_ACT_TIME': ['1.20', 's'] } } });
    expect(bad.verdict).toBe('FAIL');
    expect(bad.missing).toEqual(['B1.VG.VG01_DLY_TIME']);
    expect(bad.extra).toEqual(['B1.VG.VG01_ACT_TIME = 1.20']);
  });
});
