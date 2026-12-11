// SOC HMI regression (skill soc-hmi-redesign §16), on the production code:
// the same screen model, intake (readProposals → applyChanges) and carry-over
// the SOC page runs.
//
//   npm run audit:soc:hmi [-- --json report.json]
//
// Exit code 1 when any box fails, any scenario fails, or a press has fewer
// static boxes than at the audited baseline (cee6016: 1667).
import { writeFileSync } from 'node:fs';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { carryOver } from '../src/core/soc-layout';
import { type SocStandard, applyChanges, readProposals } from '../src/core/soc';
import { runHmiRegression } from '../src/core/soc/audit';
import { screenModel } from '../src/core/soc/screen-model';

const L = layoutsJson as unknown as SocLayouts;
const dict = (L as unknown as { params: Record<string, string> }).params;
const today = '2026-12-11';
let failed = 0;

for (const mode of ['single', 'page', 'same'] as const) {
  const rep = runHmiRegression(L, { today, mode });
  console.log(`\n== ${mode === 'single' ? 'Test 1: one box at a time' : mode === 'page' ? 'Test 2: every box of a page at once' : 'Test 3: same value 100 everywhere'} ==`);
  for (const p of rep.presses) console.log(`${p.press.padEnd(6)} static ${String(p.staticCells).padStart(4)}  stage ${String(p.stageCells).padStart(4)}  failed ${p.failed}`);
  console.log(`TOTAL  static ${rep.staticTotal}  stage ${rep.stageTotal}  failed ${rep.failed}`);
  for (const f of rep.fails.slice(0, 40)) console.error('FAIL', JSON.stringify(f));
  if (Object.keys(rep.coverageShort).length) {
    console.error('Missing baseline coverage', rep.coverageShort);
    failed++;
  }
  failed += rep.failed;
  const ji = process.argv.indexOf('--json');
  if (ji > 0 && mode === 'single') writeFileSync(process.argv[ji + 1], JSON.stringify(rep, null, 1));
}

// ---- audit scenarios B, C, D (Batt1 B1.MOLD.COUNT) ------------------------
const id = 'B1.MOLD.COUNT';
const key = `${dict[id]} @${id}`;
const read = { batchId: 'T', recordId: '', die: '1', press: 'Batt1', readAt: '', reader: 'test', record: { machine_specific: { [key]: ['5'] as [string] } } };
const std = (values: SocStandard['values'], ms: SocStandard['ms']): SocStandard =>
  ({ title: '1|Batt1|BASE', die: '1', press: 'Batt1', partNum: '', status: 'Approved', revision: 3, product: '', values, ms, equip: {} }) as unknown as SocStandard;
const intake = (old: SocStandard) => applyChanges(old, readProposals(old, read, L));
const shownValue = (v: { values: SocStandard['values']; ms: SocStandard['ms'] }): string[] =>
  screenModel(L, 'Batt1', v, { today, dieZones: 0 })
    .shown.flat()
    .flatMap((b) => b.rows.flat())
    .filter((c) => c.kind === 'value' && c.id === id)
    .map((c) => (c.kind === 'value' ? c.value : ''));
const oldColumn = std({ EjectorCount: 2 }, {});
const scenarios: Array<{ name: string; view: { values: SocStandard['values']; ms: SocStandard['ms'] }; extra?: () => string }> = [
  { name: 'Empty standard', view: intake(std({}, {})) },
  { name: 'Existing old standard column', view: intake(oldColumn), extra: () => (oldColumn.values.EjectorCount === 2 ? '' : 'approved standard object changed') },
  { name: 'Same ID with different label', view: intake(std({}, { [`Old > Count @${id}`]: ['2'] })) },
  { name: 'Historical carry over', view: carryOver({}, read.record.machine_specific, [{ label: 'older', values: { EjectorCount: 2 }, ms: {} }], { layouts: L, press: 'Batt1' }) },
];
console.log('\n== Scenarios (audit problems B, C, D) ==');
for (const s of scenarios) {
  const got = shownValue(s.view);
  const extra = s.extra?.() ?? '';
  const ok = got.length === 1 && got[0] === '5' && !extra;
  console.log(JSON.stringify({ scenario: s.name, expected: '5 (once)', actual: got, ...(extra ? { problem: extra } : {}) }), ok ? 'PASS' : 'FAIL');
  if (!ok) failed++;
}
console.log(`\n${failed ? 'FAILED ' + failed : 'ALL PASS'}`);
if (failed > 0) process.exitCode = 1;
