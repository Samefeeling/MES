// skill soc-hmi-redesign Test 7 and §12 — the press's own boxes and the
// devices beside the press have separate namespaces. A value read for a box of
// the press (by its box ID, or its one legacy name on that press's template)
// is never taken by a device page, whatever its label says; a device value
// (AUX.* box ID) is never drawn on the press's pages.
import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocEquip } from '../src/core/soc';
import type { SocLayouts, SocView } from '../src/core/soc-layout';
import { screenModel } from '../src/core/soc/screen-model';

const L = layoutsJson as unknown as SocLayouts;
const today = '2026-12-11';

function where(view: SocView, press: string, id: string, equip?: SocEquip) {
  const m = screenModel(L, press, view, { today, equip, dieZones: 0 });
  const onPress = m.shown.flatMap((bl, pi) => bl.flatMap((b) => b.rows.flat().filter((c) => c.kind === 'value' && c.id === id && c.value !== '').map((c) => ({ page: m.pages[pi].tab.replace(/\n/g, ' '), value: c.kind === 'value' ? c.value : '' }))));
  const onDevice = m.aux.flatMap((a) => a.blocks.flatMap((b) => b.rows.flat().filter((c) => c.kind === 'value' && c.value !== '' && (c.id === id || [c.key, ...(c.also ?? [])].some((k) => k.includes(id)))).map(() => a.aux)));
  return { onPress, onDevice, devices: m.aux.map((a) => a.aux), review: m.review };
}

describe('Test 7: Batt1 VALVE GATE 1 page vs the valve-gate controller', () => {
  // labels a valve-gate controller would also accept ("Valve gate > Gate 1 DEL")
  const view: SocView = { values: {}, ms: { 'Valve gate > Gate 1 DEL @B1.VG.VG01_DLY_TIME': ['1.20', 's'] } };
  const equips: Array<[string, SocEquip | undefined]> = [
    ['no device record', undefined],
    ['controller in use (auto, from records)', { vg: { state: 'press', presses: ['Batt1'] } }],
    ['controller added by hand', { on: { vg: true } }],
    ['controller removed by hand', { on: { vg: false } }],
  ];
  it.each(equips)('%s: the value is in the Batt1 VG01 DLY TIME box, nowhere else', (_, equip) => {
    const w = where(view, 'Batt1', 'B1.VG.VG01_DLY_TIME', equip);
    expect(w.onPress).toEqual([{ page: 'VALVE GATE 1', value: '1.20' }]);
    expect(w.onDevice).toEqual([]);
    expect(w.review).toEqual([]);
  });
  it('a legacy label (no ID) of the Batt1 VG page stays on the press too', () => {
    const w = where({ values: {}, ms: { 'Valve gate > Gate 1 DEL': ['1.20'] } }, 'Batt1', 'B1.VG.VG01_DLY_TIME', { on: { vg: true } });
    expect(w.onPress).toEqual([{ page: 'VALVE GATE 1', value: '1.20' }]);
    expect(w.onDevice).toEqual([]);
  });
  it('1300T Valve gate 0 time stays on the Injection page', () => {
    const w = where({ values: {}, ms: { 'Valve gate > Valve gate 0 time @T13.INJ.VALVE_GATE_0_TIME': ['0.5', 's'] } }, '1300T', 'T13.INJ.VALVE_GATE_0_TIME', { on: { vg: true } });
    expect(w.onPress).toEqual([{ page: 'Injection', value: '0.5' }]);
    expect(w.onDevice).toEqual([]);
  });
  it('a press without its own VG page: the label goes to the controller', () => {
    const w = where({ values: {}, ms: { 'Valve gate > Gate 2 DEL': ['0.5', 's'] } }, '850T', 'AUX.VG.GATE02.DELAY');
    expect(w.onPress).toEqual([]);
    expect(w.devices).toContain('vg');
    expect(w.onDevice).toEqual(['vg']);
  });
});

describe('device namespace (AUX.*)', () => {
  it('a controller reading with an AUX box ID lands in that controller box, never on the press', () => {
    const m = screenModel(L, 'Batt1', { values: {}, ms: { 'Valve gate controller > Gate 3 open @AUX.VG.GATE03.OPEN': ['2.5', 's'] } }, { today });
    const vg = m.aux.find((a) => a.aux === 'vg')!;
    const box = vg.blocks[0].rows.flat().find((c) => c.kind === 'value' && c.id === 'AUX.VG.GATE03.OPEN');
    expect(box).toMatchObject({ value: '2.5' });
    expect(m.shown.flat().flatMap((b) => b.rows.flat()).some((c) => c.kind === 'value' && c.value === '2.5')).toBe(false);
  });
  it('a hot-runner zone ID of the device never fills a press box, and the reverse', () => {
    const m = screenModel(L, '550T', { values: {}, ms: { 'DME > Zone 3 @AUX.DME.ZONE03': ['230'], 'Hot runner > H1 @T55.BARREL.SETTING_H1': ['240'] } }, { today });
    const dme = m.aux.find((a) => a.aux === 'dme')!;
    expect(dme.blocks[0].rows[2][1]).toMatchObject({ id: 'AUX.DME.ZONE03', value: '230' });
    const dev = m.aux.flatMap((a) => a.blocks.flatMap((b) => b.rows.flat())).filter((c) => c.kind === 'value' && c.value === '240');
    expect(dev).toEqual([]);
    const press = m.shown.flat().flatMap((b) => b.rows.flat()).filter((c) => c.kind === 'value' && c.value !== '');
    expect(press).toMatchObject([{ id: 'T55.BARREL.SETTING_H1', value: '240' }]);
    expect(m.review).toEqual([]);
  });
  it('Batt2 built-in hot-runner page holds HR_Zone; no DME device page is made from it', () => {
    const m = screenModel(L, 'Batt2', { values: { HR_Zone1: 230, HR_Zone2: 231, HR_Zone3: 232, HR_Zone4: 233 }, ms: {} }, { today });
    const ids = m.shown.flat().flatMap((b) => b.rows.flat()).filter((c) => c.kind === 'value' && c.value !== '').map((c) => (c.kind === 'value' ? c.id : ''));
    expect(ids).toEqual(['B2.HR.ZONE_1_SETP_C', 'B2.HR.ZONE_2_SETP_C', 'B2.HR.ZONE_3_SETP_C', 'B2.HR.ZONE_4_SETP_C']);
    expect(m.aux.map((a) => a.aux)).not.toContain('dme');
  });
  it('a device switched off by hand leaves the press pages exactly as they were', () => {
    const view: SocView = { values: { Gas_Delay: 1.5, Inj1_PRES: 100 }, ms: {} };
    const on = screenModel(L, 'Batt1', view, { today, equip: { on: { gas: true } } });
    const off = screenModel(L, 'Batt1', view, { today, equip: { on: { gas: false } } });
    expect(JSON.stringify(off.shown)).toBe(JSON.stringify(on.shown));
    expect(off.aux.map((a) => a.aux)).not.toContain('gas');
  });
});
