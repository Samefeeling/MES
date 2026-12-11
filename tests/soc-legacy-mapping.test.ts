// skill soc-hmi-redesign §13 and Test 8 — the legacy mapping adapter: old
// standard columns, old screen labels and box IDs are routed to one box each,
// by identity, never by a similar name or an equal value; what cannot be
// placed goes to the review queue, raw value kept, never on a press screen.
import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { registryFor } from '../src/core/soc/parameter-registry';
import { legacyCandidates, routeView } from '../src/core/soc/routing';
import { screenModel } from '../src/core/soc/screen-model';
import { recordFromRow, standardFromRow } from '../src/dal/soc-export';
import seed from '../src/dal/soc-seed.json';

const L = layoutsJson as unknown as SocLayouts;
const today = '2026-12-11';
const NORMAL_HMI_LISTS = /More on this screen|More values on this screen|Other values|Other parameters|Unmapped values|Additional values|Also on the/i;

function drawnTitles(m: ReturnType<typeof screenModel>): string[] {
  return [...m.shown.flat(), ...m.aux.flatMap((a) => a.blocks)].map((b) => b.title);
}

describe('Test 8: an unknown parameter', () => {
  it('an ID no template has goes to review, raw value kept; never fuzzy-matched, never drawn', () => {
    const view = { values: {}, ms: { 'Mold & Ejector > Count @B1.MOLD.COUNT_NEW': ['5'] as [string] } };
    const m = screenModel(L, 'Batt1', view, { today });
    expect(m.review).toEqual([expect.objectContaining({ key: 'ms:Mold & Ejector > Count @B1.MOLD.COUNT_NEW', value: '5', reason: 'unknown-id' })]);
    // the label alone would fit B1.MOLD.COUNT: it is not used
    expect(m.shown.flat().flatMap((b) => b.rows.flat()).some((c) => c.kind === 'value' && c.value === '5')).toBe(false);
    expect(drawnTitles(m).filter((t) => NORMAL_HMI_LISTS.test(t))).toEqual([]);
  });
  it('another press\'s box ID is not placed on this press', () => {
    const r = routeView(registryFor(L, 'Batt1'), { values: {}, ms: { 'X @T16.MOLD.VR1': ['20'] } }, L);
    expect(r.review[0]).toMatchObject({ reason: 'other-press-id' });
    expect(r.machine.size).toBe(0);
  });
  it('an unknown label and an unknown column go to review, nothing is dropped', () => {
    const view = { values: { Strange_Col: 4 }, ms: { 'Mold & Ejector > Something new': ['7'] as [string] } };
    const m = screenModel(L, 'Batt1', view, { today });
    expect(m.review.map((r) => [r.key, r.reason])).toEqual([
      ['ms:Mold & Ejector > Something new', 'unmapped'],
      ['Strange_Col', 'unmapped-column'],
    ]);
  });
});

describe('legacy mapping: identity, not similarity', () => {
  it('a legacy name two boxes accept is ambiguous: review, not the first box', () => {
    expect(legacyCandidates(registryFor(L, 'Batt1'), 'Clamp > TR6 CNT')).toEqual(['B1.MOLD.TR6_CNT', 'B1.MOLD.SAVING']);
    const r = routeView(registryFor(L, 'Batt1'), { values: {}, ms: { 'Clamp > TR6 CNT': ['2'] } }, L);
    expect(r.review).toEqual([expect.objectContaining({ reason: 'ambiguous', candidates: ['B1.MOLD.TR6_CNT', 'B1.MOLD.SAVING'] })]);
  });
  it('two stages with the same value 100 stay two boxes', () => {
    const m = screenModel(L, 'Batt1', { values: { Inj1_PRES: 100, Inj2_PRES: 100, Inj3_PRES: 100 }, ms: {} }, { today });
    const ids = m.shown.flat().flatMap((b) => b.rows.flat()).filter((c) => c.kind === 'value' && c.value === '100').map((c) => (c.kind === 'value' ? c.id : ''));
    expect(ids).toEqual(['B1.INJ.PRE_3', 'B1.INJ.PRE_2', 'B1.INJ.PRE_PRE_1']);
  });
  it('a column the template names goes to its box; a label equal in value but another box stays apart', () => {
    const r = routeView(registryFor(L, 'Batt1'), { values: { EjectorCount: 2 }, ms: { 'Ejector > VF1': ['2'] } }, L);
    expect(r.machine.get('B1.MOLD.COUNT')!.map((e) => e.key)).toEqual(['EjectorCount']);
    expect(r.machine.get('B1.MOLD.VF1')!.map((e) => e.key)).toEqual(['ms:Ejector > VF1']);
  });
  it('a column shown on two screens of the press (Batt2 cooling time) fills both boxes', () => {
    const r = routeView(registryFor(L, 'Batt2'), { values: { Cooling: 30 }, ms: {} }, L);
    expect([...r.machine.keys()].sort()).toEqual(['B2.INJ2.COOLING_TIME_S', 'B2.TIMES.COOLING_TIME_SETP_S']);
  });
});

describe('every value of the seed export has exactly one destination (data integrity, §21 E)', () => {
  const rows = [...seed.PMD_SOC.map((r) => standardFromRow(r as never)), ...seed.PMD_SOCRecord.map((r) => recordFromRow(r as never))];
  it.each(rows.map((v) => [('recordId' in v ? v.recordId : v.title) as string, v] as const))('%s', (_, v) => {
    const m = screenModel(L, v.press, { values: v.values, ms: v.ms, ...('flags' in v ? { flags: v.flags, units: v.units } : {}) }, { today, equip: 'equip' in v ? v.equip : undefined });
    const keys = [...Object.keys(v.ms).map((k) => 'ms:' + k), ...Object.keys(v.values).filter((k) => v.values[k] !== '' && v.values[k] !== null && v.values[k] !== undefined)];
    for (const k of keys) expect(m.disposition.get(k), k).toBeTruthy();
    // a key in review is not also drawn on a press page
    const drawn = new Set(m.shown.flat().flatMap((b) => b.rows.flat()).flatMap((c) => (c.kind === 'value' && c.value !== '' ? [c.key, ...(c.also ?? [])] : [])));
    for (const r of m.review) if (r.reason !== 'conflict') expect(drawn.has(r.key), r.key).toBe(false);
    expect(drawnTitles(m).filter((t) => NORMAL_HMI_LISTS.test(t))).toEqual([]);
  });
});
