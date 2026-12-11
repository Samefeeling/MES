// skill soc-hmi-redesign Tests 1, 2, 3, 9, 13, 14 — every box of every active
// press through the production screen model; stage direction; edit, save,
// reload; the screen structure does not depend on the data.
import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocBlock, SocLayouts, SocView } from '../src/core/soc-layout';
import { type SocStandard, applyChanges, historyRows, readProposals, socDiff } from '../src/core/soc';
import { BASELINE_STATIC, runHmiRegression } from '../src/core/soc/audit';
import { screenModel } from '../src/core/soc/screen-model';
import { SOC_VALUE_COLUMNS, standardFromRow, standardToRow } from '../src/dal/soc-export';

const L = layoutsJson as unknown as SocLayouts;
const dict = (layoutsJson as unknown as { params: Record<string, string> }).params;
const today = '2026-12-11';

describe('Tests 1-3: every box of every active press', () => {
  for (const mode of ['single', 'page', 'same'] as const) {
    it(`${mode}: every box drawn once, in its place, with its value; nothing to a device or the review queue`, () => {
      const rep = runHmiRegression(L, { today, mode });
      expect(rep.fails.slice(0, 5)).toEqual([]);
      expect(rep.coverageShort).toEqual({});
      // the audited denominator (cee6016) is kept: 1667 static boxes, plus the stage boxes
      expect(rep.staticTotal).toBeGreaterThanOrEqual(Object.values(BASELINE_STATIC).reduce((a, b) => a + b, 0));
      expect(rep.staticTotal).toBe(1667);
      expect(rep.stageTotal).toBe(195);
    });
  }
});

const grid = (b: SocBlock): string[][] => b.rows.map((r) => r.map((c) => (c.kind === 'value' ? c.value : c.kind === 'empty' ? '' : c.kind === 'span' ? '<' : c.text)));
const ids = (b: SocBlock): string[][] => b.rows.map((r) => r.map((c) => (c.kind === 'value' ? c.id ?? '?' : '')));

describe('Test 9: stage direction and identity', () => {
  const meiki = (view: SocView) => screenModel(L, '850T', view, { today }).shown[0].find((b) => b.title.startsWith('Hold'))!;
  it('Meiki: stage 1 on the right, hold stages left of the fill stages', () => {
    const b = meiki({ values: { Inj1_SPD: 30, Inj2_SPD: 35, Inj3_SPD: 40, Hold1_PRES: 25, Hold2_PRES: 20 }, ms: {} });
    expect(grid(b)[0]).toEqual(['', 'Hold 2', 'Hold 1', '3', '2', '1']);
    expect(grid(b)[1]).toEqual(['Speed %', '', '', '40', '35', '30']);
    expect(ids(b)[1].slice(3)).toEqual(['T85.INJ.FILL.STAGE03.SPEED', 'T85.INJ.FILL.STAGE02.SPEED', 'T85.INJ.FILL.STAGE01.SPEED']);
  });
  it('a missing middle stage keeps its own empty box; numbering never shifts', () => {
    const b = meiki({ values: { Inj1_SPD: 30, Inj3_SPD: 40 }, ms: {} });
    expect(grid(b)[0].slice(2)).toEqual(['3', '2', '1']);
    expect(grid(b)[1].slice(2)).toEqual(['40', '', '30']);
  });
  it('the segment count set on the press draws its stages even when empty (stages switched off stay as boxes)', () => {
    const b = meiki({ values: { Inj1_SPD: 30 }, ms: { 'Injection Control 1 > Fill. Speed seg @T85.INJ.FILL_SPEED': ['4'] } });
    expect(grid(b)[0].slice(2)).toEqual(['4', '3', '2', '1']);
  });
  it('1300T inject: End on the left, stage count from "Inject Stages"', () => {
    const m = screenModel(L, '1300T', { values: { Inj1_PRES: 200, Inj2_PRES: 180 }, ms: { 'Injection > Inject Stages @T13.INJ.INJECT_STAGES': ['4'] } }, { today });
    const inj = m.shown[m.pages.findIndex((p) => p.tab === 'Injection')].find((b) => b.title === 'Inject')!;
    expect(grid(inj)[0]).toEqual(['', 'End', '3', '2', '1']);
    expect(grid(inj)[1]).toEqual(['bar', '', '', '180', '200']);
    expect(ids(inj)[1].slice(1)).toEqual(['T13.INJ.STAGE04.PRESSURE', 'T13.INJ.STAGE03.PRESSURE', 'T13.INJ.STAGE02.PRESSURE', 'T13.INJ.STAGE01.PRESSURE']);
  });
  it('Batt2 closing (left to right) and ejector retract (right to left), merged pressure boxes', () => {
    const m = screenModel(L, 'Batt2', { values: { ClsHiSpd1_PRES: 100, ClsHiSpd2_PRES: 100, EjecBwd_SPD: 30 }, ms: { 'Clamp Unit > Ejector retract stage 1 speed': ['35', '%'] } }, { today });
    const clamp = m.shown[m.pages.findIndex((p) => p.tab.startsWith('F3'))];
    expect(grid(clamp.find((b) => b.title === 'closing')!)[3]).toEqual(['press.[bar]', '100', '<', '', '<']);
    expect(grid(clamp.find((b) => b.title === 'Ejector retract')!)[2]).toEqual(['speed', '30', '35']);
  });
});

/** The screen structure without values: titles, rows, cell kinds and box IDs. */
const shape = (m: ReturnType<typeof screenModel>): string =>
  JSON.stringify(m.shown.map((bl) => bl.map((b) => [b.title, b.span, b.rows.map((r) => r.map((c) => (c.kind === 'value' ? `#${c.id}` : c.kind === 'label' || c.kind === 'head' ? c.text : c.kind)))])));

describe('Test 14: the screens do not depend on the data', () => {
  const presses = ['1600T', 'Batt1', 'Batt2', '320T'];
  it.each(presses)('%s: full, partial and empty settings draw the same boxes in the same places', (press) => {
    const all = Object.keys(dict).filter((id) => id.startsWith({ '1600T': 'T16.', Batt1: 'B1.', Batt2: 'B2.', '320T': 'T32.' }[press]!));
    const ms = (ids: string[]) => Object.fromEntries(ids.map((id, i) => [`${dict[id]} @${id}`, [String(i + 1)] as [string]]));
    const full = shape(screenModel(L, press, { values: {}, ms: ms(all) }, { today }));
    const part = shape(screenModel(L, press, { values: {}, ms: ms(all.filter((_, i) => i % 3 === 0)) }, { today }));
    const empty = shape(screenModel(L, press, { values: {}, ms: {} }, { today }));
    expect(part).toBe(full);
    expect(empty).toBe(full);
  });
});

describe('Test 13: photo → HMI → edit → save → reload', () => {
  it('the edited value stays in its box, other boxes do not move, history keeps the change', () => {
    const base = { title: '269|Batt1|BASE', die: '269', press: 'Batt1', partNum: '', status: 'Provisional', revision: 1, product: 'P', values: {}, ms: {}, equip: {}, basisRecord: '', sheetDate: '', setBy: '', verifiedBy: '', verifiedDate: '', toConfirm: '', notes: '', lastEventId: '' } as SocStandard;
    const ms = { 'Mold & Ejector > Count @B1.MOLD.COUNT': ['5'], 'VALVE GATE1 > DLY TIME @B1.VG.VG01_DLY_TIME': ['1.20', 's'] } as Record<string, [string, string?]>;
    const read = { batchId: 'B', recordId: '', die: '269', press: 'Batt1', readAt: '', reader: 't', record: { machine_specific: ms, fields: { Inj1_PRES: 120 } } };
    const photo = applyChanges(base, readProposals(base, read, L));
    const before = screenModel(L, 'Batt1', photo, { today });
    // the setter changes one box (as editCell does: the box's key and every key holding the same box)
    const cell = before.shown.flat().flatMap((b) => b.rows.flat()).find((c) => c.kind === 'value' && c.id === 'B1.VG.VG01_DLY_TIME')!;
    if (cell.kind !== 'value') throw Error('no box');
    const edited = applyChanges(photo, [{ key: cell.key, from: cell.value, to: '1.5' }, ...(cell.also ?? []).map((k) => ({ key: k, from: null, to: '1.5' }))]);
    const changes = socDiff(photo, edited);
    const hist = historyRows({ id: 'E1', socTitle: base.title, die: '269', press: 'Batt1', partNum: '', revTo: 2, at: '2026-12-11T10:00', setBy: 'Sam', reason: 'r' } as never, changes, () => 's');
    // save and reload through the SharePoint row mapping
    const row = standardToRow(edited, new Set(SOC_VALUE_COLUMNS));
    const reloaded = standardFromRow(JSON.parse(JSON.stringify(row)));
    const after = screenModel(L, 'Batt1', reloaded, { today });
    expect(shape(after)).toBe(shape(before));
    const find = (m: typeof after, id: string) => m.shown.flatMap((bl, pi) => bl.flatMap((b) => b.rows.flatMap((r, ri) => r.flatMap((c, ci) => (c.kind === 'value' && c.id === id ? [{ pi, b: b.bi, ri, ci, v: c.value }] : [])))));
    expect(find(after, 'B1.VG.VG01_DLY_TIME')).toEqual(find(before, 'B1.VG.VG01_DLY_TIME').map((x) => ({ ...x, v: '1.5' })));
    expect(find(after, 'B1.MOLD.COUNT')).toEqual(find(before, 'B1.MOLD.COUNT'));
    expect(find(after, 'B1.INJ.PRE_PRE_1')).toEqual(find(before, 'B1.INJ.PRE_PRE_1'));
    expect(hist.map((h) => [h.field, h.oldValue, h.newValue])).toEqual([['ms:VALVE GATE1 > DLY TIME @B1.VG.VG01_DLY_TIME', '1.20', '1.5']]);
  });
});

describe('Test 11 (screen side): a unit the press writes in the row head is the unit shown', () => {
  it('Batt2 closing "speed [%]": no mm/s from the standard\'s speed-unit field in the boxes', () => {
    const m = screenModel(L, 'Batt2', { values: { ClsHiSpd1_SPD: 15, SpeedUnit: 'mm/s' }, ms: {} }, { today });
    const closing = m.shown[m.pages.findIndex((p) => p.tab.startsWith('F3'))].find((b) => b.title === 'closing')!;
    const speed = closing.rows[2].filter((c) => c.kind === 'value');
    expect(speed.map((c) => (c.kind === 'value' ? c.unit : ''))).toEqual(['', '', '', '']);
  });
});
