import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import { auxPages, carryOver, cellId, coreProfileAlias, idOfKey, pagesFor, recordNotes, resolvePage, resolvePages, robotOn, onceOf, unshownCols, unshownMs, withBundled, type SocCell, type SocLayouts } from '../src/core/soc-layout';
import { photoChecklist } from '../src/core/soc';
import { registryFor } from '../src/core/soc/parameter-registry';

const layouts = layoutsJson as unknown as SocLayouts;

/** A hot-runner (DME) page with a value on it: the default page, empty, does not count. */
function dmeHolds(pages: ReturnType<typeof auxPages>): boolean {
  const p = pages.find((a) => a.aux === 'dme');
  return !!p && p.blocks.some((b) => b.rows.flat().some((c) => c.kind === 'value' && c.value !== ''));
}

function cells(blocks: ReturnType<typeof resolvePage>): Extract<SocCell, { kind: 'value' }>[] {
  return blocks.flatMap((b) => b.rows.flat()).filter((c): c is Extract<SocCell, { kind: 'value' }> => c.kind === 'value');
}

describe('SOC screen layouts', () => {
  it('has a layout for every press, 650T marked retired', () => {
    for (const p of ['1600T', 'Batt1', 'Batt2', '550T', '850T', '1300T', '320T']) expect(layouts.layouts[p]).toBeTruthy();
    expect(layouts.layouts['650T'].retired).toBe(true);
  });

  it('draws the Meiki hold + fill table with the stage counts of the standard', () => {
    const { pages } = pagesFor(layouts, '850T');
    const view = {
      values: { Inj1_SPD: 30, Inj2_SPD: 35, Inj1_PRES: 150, Hold1_PRES: 25, Hold1_TIME: 20, VP_Pos: 180, PressUnit: 'MPa' },
      ms: { 'Injection > Speed seg 1 mode': ['STEP'] as [string], 'Molding Data 1 > Fill time': ['20.00', 's'] as [string, string] },
    };
    const blocks = resolvePage(pages[0], view);
    const table = blocks.find((b) => b.title.startsWith('Hold'))!; // below the segment / V-P row, as on the press
    const head = table.rows[0].filter((c) => c.kind === 'head').map((c) => (c as { text: string }).text);
    expect(head).toEqual(['Hold 1', '2', '1']);
    const v = cells(blocks);
    expect(v.find((c) => c.key === 'VP_Pos')).toMatchObject({ value: '180', unit: 'mm' });
    expect(v.find((c) => c.key === 'Inj1_PRES')?.value).toBe('150');
    expect(v.find((c) => c.key === 'ms:Molding Data 1 > Fill time')?.value).toBe('20.00');
  });

  it('keeps an empty value cell editable under its first column', () => {
    const { pages } = pagesFor(layouts, '850T');
    const v = cells(resolvePage(pages[0], { values: {}, ms: {} }));
    const vp = v.find((c) => c.key === 'VP_Pos');
    expect(vp).toMatchObject({ value: '' });
  });

  it('has no "More on this screen" list: a value no box names goes to the Other list', () => {
    for (const press of Object.keys(layouts.layouts)) {
      const { pages } = pagesFor(layouts, press);
      const label = `${pages[0].title ?? pages[0].tab} > Something new`;
      const shown = resolvePages(pages, { values: {}, ms: { [label]: ['7'] } });
      expect(shown.flat().some((b) => b.title === 'More on this screen')).toBe(false);
      expect(unshownMs(pages, { values: {}, ms: { [label]: ['7'] } })).toEqual([label]);
    }
  });

  it('draws the 320T Core B values in the 2CorB block and knows the columns worked out from screen boxes', () => {
    const pg = pagesFor(layouts, '320T').pages.find((p) => p.blocks.some((b) => b.t === '2CorB'))!;
    const blocks = resolvePage(pg, { values: { Core2_In_PRES: 50, Core2_Out_SPD: 45 }, ms: {} });
    const b = blocks.find((x) => x.title === '2CorB')!;
    expect(cells([b]).map((c) => c.key)).toEqual(expect.arrayContaining(['Core2_In_PRES', 'Core2_Out_SPD']));
    expect(Object.keys(layouts.machines?.['320T']?.derived ?? {})).toEqual(['VP_Pos', 'Suckback']);
  });

  it('draws the 320T Ejte and Air blocks side by side', () => {
    const pg = pagesFor(layouts, '320T').pages.find((p) => p.blocks.some((b) => b.t === '2Air'))!;
    const spans = pg.blocks.filter((b) => !b.ms).map((b) => b.span ?? 12); // the catch-all list is drawn below, full width
    expect(spans.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(12);
  });

  it('falls back to the setting sheet for a press without screens', () => {
    const { layout, pages } = pagesFor(layouts, 'HS');
    expect(layout).toBeNull();
    expect(pages[0].tab).toBe('SHEET');
  });

  it('draws one screen template per press, whatever the record source', () => {
    const a = pagesFor(layouts, '1600T').pages;
    expect(a.length).toBeGreaterThan(0);
    expect(a.every((p) => p.tab !== 'SHEET')).toBe(true);
    expect(layouts.machines?.['1600T']?.nav?.[0]).toBe('MOLD EJECTOR');
  });
});

describe('1300T Core page, as on the press (HMI photo 2026-12-09)', () => {
  const core = pagesFor(layouts, '1300T').pages.find((p) => p.tab === 'Core')!;
  const at = (blocks: ReturnType<typeof resolvePage>, title: string): string[][] =>
    blocks.find((b) => b.title === title)!.rows.map((r) => r.map((c) => (c.kind === 'value' ? c.value : c.kind === 'empty' ? '' : c.kind === 'span' ? '<' : c.text)));

  it('draws Core control, Core settings and both profiles from the export labels', () => {
    const ms = {
      'Core > Core 1 Use': ['on'], 'Core > Core 1 Core Mode': ['UserDef'], 'Core > Core 1 In mode': ['Before ...', '', 'truncated'],
      'Core > Core 1 In Coincide': ['off'], 'Core > Core 1 In Mon. pos': ['600.0', 'mm'], 'Core > Core 1 Out mode': ['After op...', '', 'truncated'],
      'Core > Core 1 Out Mon. pos': ['1300.0', 'mm'], 'Core > Core 1 In mode #2': ['Limit'], 'Core > Core 1 In Delay Time': ['0.0', 's'],
      'Core > Core 2 In Pres': ['140', 'bar'], 'Core > Core 2 In Velo': ['100', '%'], 'Core > Core 2 In Act Time': ['30.0', 's', 'off'],
      'Core > Core 1 Shake count': ['1'], 'Core > Core 1 Use In Profile': ['off'],
      'Core profile > Core 1-In Stages': ['3', '', 'off'], 'Core profile > Core 1-In stage 2 Pres': ['140', 'bar', 'off'],
      'Core profile > Core 1-In stage 3 To Time': ['5.0', 's', 'off'], 'Core profile > Core 1-Out stage 1 To Count': ['2', '', 'off'],
    } as Record<string, [string, string?, string?]>;
    const blocks = resolvePage(core, { values: { Core1_In_POS: 1400, Core1_In_PRES: 140, Core1_In_SPD: 100, Core1_In_TIME: 5 }, ms });
    expect(at(blocks, 'Core control')[1]).toEqual(['Core 1', 'on', 'UserDef', 'Before ...', 'off', '1400', '600.0', 'After op...', '', '', '1300.0']);
    expect(at(blocks, 'Core settings')[1]).toEqual(['Core 1', 'In', 'Limit', '140', '100', '0.0', '5', '']);
    expect(at(blocks, 'Core settings')[3]).toEqual(['Core 2', 'In', '', '140', '100', '', '30.0', '']);
    expect(at(blocks, 'Core 1 - In')[0][1]).toBe('3');
    expect(at(blocks, 'Core 1 - In')[2]).toEqual(['Pres bar', '', '140', '']);
    expect(at(blocks, 'Core 1 - In')[5]).toEqual(['To s', '', '', '5.0']);
    expect(at(blocks, 'Core 1 - Out')[4]).toEqual(['To count', '2', '', '']);
    expect(at(blocks, 'Core 1 Settings')[0]).toEqual(['Use In Profile', 'off']);
    const all = cells(blocks);
    expect(all.find((c) => c.key === 'ms:Core > Core 2 In Act Time')).toMatchObject({ value: '30.0', unit: '', note: 'off' });
  });

  it('shows a value read as "600.0 [mm] (off)" once, unit and state apart', () => {
    const blocks = resolvePage(core, { values: {}, ms: { 'Core > Core 2 In Act. pos': ['300.0 [mm] (off)'], 'Core > Core 1 In mode': ['Before ... (truncated)'] } });
    const all = cells(blocks);
    expect(all.find((c) => c.key === 'ms:Core > Core 2 In Act. pos')).toMatchObject({ value: '300.0', unit: '', note: 'off' });
    expect(all.find((c) => c.key === 'ms:Core > Core 1 In mode')).toMatchObject({ value: 'Before ...', note: 'truncated' });
  });

  it('reads the core profiles whatever the reader called them', () => {
    expect(coreProfileAlias('Core > Core 1 - In Pres 1')).toBe('Core profile > Core 1-In stage 1 Pres');
    expect(coreProfileAlias('Core12Profile > Core 1 - Out Vel 2')).toBe('Core profile > Core 1-Out stage 2 Vel');
    expect(coreProfileAlias('Core > Core 2 In stage 3 To Count')).toBe('Core profile > Core 2-In stage 3 To Count');
    expect(coreProfileAlias('Core 1 - In > To Time(s) 2')).toBe('Core profile > Core 1-In stage 2 To Time');
    expect(coreProfileAlias('Core > Core 1 - In To s 3')).toBe('Core profile > Core 1-In stage 3 To Time');
    expect(coreProfileAlias('Core > Core 1 - In Stages')).toBe('Core profile > Core 1-In Stages');
    // Core settings and control values are not profile values
    for (const k of ['Core > Core 1 In Pres', 'Core > Core 1 In Velo', 'Core > Core 1 In Act Time', 'Core > Core 1 In Delay Time', 'Core > Core 1 In Screw count', 'Core > Core 1 In mode #2', 'Core > Core 1 Shake count', 'Core > Core 1 Use In Profile', 'Core > Core 1 In Pres #2']) {
      expect(coreProfileAlias(k)).toBeNull();
    }
    const blocks = resolvePage(core, {
      values: {},
      ms: {
        'Core > Core 1 In Pres': ['140', 'bar'],
        'Core > Core 1 - In Stages': ['3', '', 'off'],
        'Core > Core 1 - In Pres 1': ['140', 'bar', 'off'], 'Core > Core 1 - In Pres 2': ['140', 'bar', 'off'], 'Core > Core 1 - In Pres 3': ['140', 'bar', 'off'],
        'Core > Core 1 - In Vel 1': ['50', '%', 'off'], 'Core > Core 1 - In To Count 2': ['4', '', 'off'], 'Core > Core 1 - In To Time 3': ['5.0', 's', 'off'],
        'Core > Core 1 - Out Pres 2': ['140', 'bar', 'off'],
      },
    });
    expect(at(blocks, 'Core settings')[1][3]).toBe('140');
    expect(at(blocks, 'Core 1 - In')[0][1]).toBe('3');
    expect(at(blocks, 'Core 1 - In')[2]).toEqual(['Pres bar', '140', '140', '140']);
    expect(at(blocks, 'Core 1 - In')[3]).toEqual(['Vel %', '50', '', '']);
    expect(at(blocks, 'Core 1 - In')[4]).toEqual(['To count', '', '4', '']);
    expect(at(blocks, 'Core 1 - In')[5]).toEqual(['To s', '', '', '5.0']);
    expect(at(blocks, 'Core 1 - Out')[2]).toEqual(['Pres bar', '', '140', '']);
    // edits still land on the name as read
    expect(cells(blocks).find((c) => c.value === '5.0')!.key).toBe('ms:Core > Core 1 - In To Time 3');
    expect(blocks.find((b) => b.title === 'More on this screen')).toBeUndefined();
  });

  it('shows a value held both as a column and under its screen name once; a different one is a conflict shown in that box', () => {
    const same = resolvePage(core, { values: { Core2_In_PRES: 140 }, ms: { 'Core > Core 2 In Pres.': ['140', 'bar'] } });
    const c = cells(same).find((x) => x.key === 'Core2_In_PRES')!;
    expect(c.also).toEqual(['ms:Core > Core 2 In Pres.']);
    expect(c.conflict).toBeUndefined();
    expect(same.find((b) => b.title === 'More on this screen')).toBeUndefined();
    // skill soc-hmi-redesign §11: a conflict stays in its own box (marked, both values kept), never in a list
    const diff = resolvePage(core, { values: { Core2_In_PRES: 140 }, ms: { 'Core > Core 2 In Pres.': ['120', 'bar'] } });
    const d = cells(diff).filter((x) => x.key === 'Core2_In_PRES' || (x.also ?? []).includes('Core2_In_PRES'));
    expect(d).toHaveLength(1);
    expect(d[0].conflict).toEqual(['140 (Core2_In_PRES)', '120 (Core > Core 2 In Pres.)']);
    expect(unshownMs([core], { values: { Core2_In_PRES: 140 }, ms: { 'Core > Core 2 In Pres.': ['120', 'bar'] } })).toEqual([]);
  });

  it('does not repeat in a cell the unit its column head or row label shows', () => {
    const blocks = resolvePage(core, {
      values: { Core1_In_POS: 1400 },
      ms: { 'Core > Core 1 In Pres': ['140', 'bar'], 'Core > Core 1 In Velo': ['100', 'mm/s'], 'Core > Core 1 In Mon. pos': ['600.0', 'mm'], 'Core profile > Core 1-In stage 1 Vel': ['50', '%'], 'Core > Core 1 In Delay Time': ['0.0', 's'] },
    });
    for (const c of cells(blocks).filter((c) => c.value)) expect(c.unit).toBe('');
  });

  it('keeps the MES screens over an older exported layouts.json; the export only adds presses the MES does not know', () => {
    const old: SocLayouts = {
      ...layouts,
      layouts: { ...layouts.layouts, Batt2: { ...layouts.layouts.Batt2, pages: [] }, NEW9: { brand: 'X', pages: [] } as never },
    };
    const merged = withBundled(old, layouts);
    expect(merged.layouts.Batt2).toBe(layouts.layouts.Batt2);
    expect(merged.layouts.NEW9).toBe(old.layouts.NEW9);
    // the Batt2 values of the barrel and process setup screens land on their pages, not under Other
    const view = { values: {}, ms: { 'Barrel temperature > Nozzle Tolerance +': ['30', 'C'], 'Process setup > Highest barreltemp.': ['290', 'C'], 'Program selection > Timer funktions': ['off'] } } as never;
    expect(unshownMs(pagesFor(merged, 'Batt2').pages, view)).toEqual([]);
  });
});

describe('SOC devices beside the press', () => {
  const today = '2026-12-08';
  const dme = (values: Record<string, number>, equip = {}) =>
    auxPages(layouts, '550T', { values, ms: {} }, { equip, today }).find((a) => a.aux === 'dme');

  it('keeps the hot-runner page when the values were read off the DME controller, however few zones', () => {
    const view = { values: { HR_Zone1: 170 }, ms: { 'Hot runner > DSS-15-02 single module mode': ['AUTO'], 'DME rack CT-07 > Zone 12 setpoint': ['170', 'C', 'only module 12 lit'] } } as never;
    const aux = auxPages(layouts, '1600T', view, { equip: { dme: { state: 'press', presses: ['1600T'] } }, today, dieZones: 1 });
    const dmePage = aux.find((a) => a.aux === 'dme')!;
    expect(dmePage).toBeTruthy();
    expect(dmePage.blocks[0].rows).toHaveLength(12);
    expect(cells(dmePage.blocks).find((c) => c.key === 'ms:DME rack CT-07 > Zone 12 setpoint')!.value).toBe('170');
    // a controller value with no box on the device page goes to the review queue, not to a list on the page
    expect(dmePage.blocks).toHaveLength(1);
    expect(dmePage.left).toEqual(['Hot runner > DSS-15-02 single module mode']);
    // a slashed DME box, a Eurotherm or a "Hot runner" row of a sheet is no DME set point: 1-3 zones stay nozzle heaters
    for (const ms of [{ 'Hot runner > DME 1-12': ['/', '', 'slashed, not used'] }, { 'Hot runner Eurotherm 2208L > controller 1 setpoint': ['260', 'C'] }, { 'Hot runner > zone 1': ['170', 'C'] }]) {
      expect(dmeHolds(auxPages(layouts, '1600T', { values: { HR_Zone1: 170 }, ms } as never, { equip: { dme: { state: 'press', presses: ['1600T'] } }, today, dieZones: 1 }))).toBe(false);
    }
    // without controller values one zone is still a nozzle heater
    expect(dmeHolds(auxPages(layouts, '1600T', { values: { HR_Zone1: 170 }, ms: {} }, { equip: { dme: { state: 'press', presses: ['1600T'] } }, today, dieZones: 1 }))).toBe(false);
  });

  it('puts Eurotherm set points on the nozzle heaters, one row per heater, a different reading kept apart', () => {
    const heat = (values: Record<string, number>, ms: Record<string, string[]>) =>
      auxPages(layouts, 'Batt1', { values, ms } as never, { today, dieZones: 2 }).find((a) => a.aux === 'heat')!;
    const a = heat({ HR_Zone1: 260, HR_Zone2: 230 }, { 'Hot runner Eurotherm 2208L > controller 1 setpoint': ['260', 'C'], 'Hot runner Eurotherm 2208L > controller 2 setpoint': ['230', 'C'], 'Monitor (actual) > Eurotherm 1 process': ['261', 'C'] });
    const rows = (p: typeof a) => p.blocks[0].rows.map((r) => [(r[0] as { text: string }).text, r[1].kind === 'value' ? r[1].value : '']);
    expect(rows(a)).toEqual([['Nozzle heater 1', '260'], ['Nozzle heater 2', '230'], ['Nozzle heater 3', '']]);
    expect(dmeHolds(auxPages(layouts, 'Batt1', { values: { HR_Zone1: 260, HR_Zone2: 230 }, ms: { 'Hot runner Eurotherm 2208L > controller 1 setpoint': ['260', 'C'] } } as never, { today, dieZones: 2 }))).toBe(false);
    const b = heat({ NozzleExt1: 235 }, { 'External controllers > Eurotherm 1': ['270'], 'External controllers > Eurotherm 2': ['235'] });
    expect(rows(b)).toEqual([['Nozzle heater 1', '235'], ['Eurotherm 1', '270'], ['Nozzle heater 2', '235'], ['Nozzle heater 3', '']]);
    expect(rows(heat({}, { 'Eurotherm 2208L controller > SP': ['310'] }))[0]).toEqual(['Nozzle heater 1', '310']);
    // the dryer's Eurotherm is no nozzle heater
    const dry = auxPages(layouts, 'Batt1', { values: {}, ms: { 'Auxiliary > Dryer DR-04 Eurotherm 2208L': ['75', 'C'] } } as never, { today }).find((p) => p.aux === 'heat')!;
    expect(cells(dry.blocks).some((c) => c.value === '75')).toBe(false);
  });

  it('leaves the controller alarm tolerances out: they are not set per die', () => {
    const page = auxPages(layouts, '550T', { values: { HR_Zone1: 190, HR_Zone2: 190, HR_Zone3: 190, HR_Zone4: 210 }, ms: { 'Hot runner > Channels on': ['1-6'], 'Hot runner > Channel 1 Tol +': ['40.0', 'C'], 'Hot runner > Channel 1 Tol -': ['20.0', 'C'] } }, { today })!.find((a) => a.aux === 'dme')!;
    const labels = page.blocks.flatMap((b) => b.rows.map((r) => (r[0].kind === 'label' ? r[0].text : '')));
    expect(page.left).toEqual(['Hot runner > Channels on']);
    expect(labels.filter((l) => /Tol/.test(l))).toEqual([]);
    expect(page.hidden).toEqual(['Hot runner > Channel 1 Tol +', 'Hot runner > Channel 1 Tol -']);
  });

  it('always draws 6 hot-runner modules, more only when the standard has more zones', () => {
    const four = dme({ HR_Zone1: 210, HR_Zone2: 210, HR_Zone3: 205, HR_Zone4: 205 })!;
    expect(four.blocks[0].dev).toBe('dme');
    expect(four.blocks[0].rows).toHaveLength(6);
    expect(cells(four.blocks).map((c) => c.value)).toEqual(['210', '210', '205', '205', '', '']);
    expect(cells(four.blocks).map((c) => c.key)).toEqual(['HR_Zone1', 'HR_Zone2', 'HR_Zone3', 'HR_Zone4', 'HR_Zone5', 'HR_Zone6']);
    const ten = dme({ HR_Zone1: 240, HR_Zone2: 240, HR_Zone3: 240, HR_Zone4: 240, HR_Zone10: 235 })!;
    expect(ten.blocks[0].rows).toHaveLength(10);
    expect(dme({}, { dme: { state: 'press' } })!.blocks[0].rows).toHaveLength(6);
    // on every press by default, empty; a die that does not use it switches it off
    expect(cells(dme({})!.blocks).every((c) => c.value === '')).toBe(true);
    expect(dme({}, { on: { dme: false } })).toBeUndefined();
  });

  it('puts one to three heated zones on the nozzle-heater page, not a hot runner', () => {
    const pages = auxPages(layouts, '1600T', { values: { HR_Zone1: 220, HR_Zone2: 220, HR_Zone3: 220 }, ms: {} }, { today });
    expect(dmeHolds(pages)).toBe(false);
    const heat = pages.find((a) => a.aux === 'heat')!;
    const v = cells(heat.blocks).filter((c) => c.key.startsWith('HR_Zone'));
    expect(v.map((c) => [c.key, c.value])).toEqual([['HR_Zone1', '220'], ['HR_Zone2', '220'], ['HR_Zone3', '220']]);
    // the export says "hot runner", but every sheet of the die has 1–3 zones
    const fromOther = auxPages(layouts, '1300T', { values: {}, ms: {} }, { equip: { dme: { state: 'other', presses: ['1600T'] } }, today, dieZones: 3 });
    expect(dmeHolds(fromOther)).toBe(false);
    expect(fromOther.find((a) => a.aux === 'heat')).toBeDefined();
  });

  it('every press shows hot runner, air mould, valve gates and nozzle heaters by default; each can be switched off', () => {
    for (const press of ['850T', '550T', '320T', '150T', '125T', '1600T']) {
      const got = auxPages(layouts, press, { values: {}, ms: {} }, { today }).map((a) => a.aux);
      expect(got.filter((a) => a !== 'robot')).toEqual(['dme', 'gas', 'vg', 'heat']);
    }
    const off = auxPages(layouts, '850T', { values: {}, ms: {} }, { equip: { on: { gas: false, vg: false } }, today }).map((a) => a.aux);
    expect(off).toEqual(['dme', 'heat']);
  });

  it('a nozzle heater read with its box ID lands on the nozzle-heater page (850T), not in review', () => {
    const pages = auxPages(layouts, '850T', { values: {}, ms: { 'Nozzle heater 1 @AUX.HEAT.NOZZLE01': ['245', '°C'], 'Nozzle heater 2 @AUX.HEAT.NOZZLE02': ['250', '°C'] } }, { today });
    const heat = pages.find((a) => a.aux === 'heat')!;
    expect(cells(heat.blocks).map((c) => [c.id, c.value])).toEqual([
      ['AUX.HEAT.NOZZLE01', '245'],
      ['AUX.HEAT.NOZZLE02', '250'],
      ['AUX.HEAT.NOZZLE03', ''],
    ]);
    expect(dmeHolds(pages)).toBe(false);
  });

  it('shows the robot cell on 1600T, 1300T, Batt1 and Batt2 by default', () => {
    for (const p of ['1600T', '1300T', 'Batt1', 'Batt2']) expect(robotOn(layouts, p, today)).toBe(true);
    expect(robotOn(layouts, '850T', today)).toBe(false);
    const view = { values: {}, ms: { 'Robot cell > Hot Gun': ['Disabled'] as [string], 'Robot cell > KUKA program': ['Postura2000 /R1/auto'] as [string] } };
    const robot = auxPages(layouts, 'Batt2', view, { today }).find((a) => a.aux === 'robot')!;
    const v = cells(robot.blocks);
    expect(v.find((c) => c.key === 'ms:Robot cell > Hot Gun')?.value).toBe('Disabled');
    expect(v.find((c) => c.key === 'ms:Robot cell > KUKA program')?.value).toBe('Postura2000 /R1/auto');
    expect(photoChecklist('Batt2', true).at(-1)).toMatch(/Robot cell/);
    expect(photoChecklist('850T')).not.toContain('Robot cell setup (PanelView)');
  });

  it('puts gas and nozzle heaters on their own pages, never the dryer', () => {
    const view = { values: { Gas_Delay: 1.5, Gas_T1: 8, Gas_P1: 120, NozzleExt1: 235 }, ms: { 'Dryer > Eurotherm 2208L': ['75'] as [string] } };
    const aux = auxPages(layouts, 'Batt2', view, { today });
    const gas = aux.find((a) => a.aux === 'gas')!;
    expect(cells(gas.blocks).find((c) => c.key === 'Gas_Delay')?.value).toBe('1.5');
    const heat = aux.find((a) => a.aux === 'heat')!;
    expect(cells(heat.blocks).map((c) => c.key)).toEqual(['NozzleExt1', 'NozzleExt2', 'NozzleExt3']);
    expect(cells(heat.blocks).map((c) => c.value)).toEqual(['235', '', '']);
  });

  it('shows Airmould as one module: delay, then stage time and pressure', () => {
    const view = { values: { Gas_Delay: 1.5, Gas_T1: 8, Gas_P1: 120 }, ms: {} };
    const gas = auxPages(layouts, '850T', view, { today }).find((a) => a.aux === 'gas')!;
    expect(gas.blocks).toHaveLength(1);
    const keys = cells(gas.blocks).map((c) => c.key);
    expect(keys).toEqual(['Gas_Delay', 'Gas_T1', 'Gas_T2', 'Gas_T3', 'Gas_T4', 'Gas_P1', 'Gas_P2', 'Gas_P3', 'Gas_P4']);
    const two = auxPages(layouts, '850T', { values: { ...view.values, Gas2_T1: 3 }, ms: {} }, { today }).find((a) => a.aux === 'gas')!;
    expect(two.blocks.map((b) => b.title)).toContain('Second module (MOD 2)');
  });

  it('draws every valve gate, so a gate with no value can be filled in', () => {
    const view = { values: { VG_Count: 3 }, ms: { 'Valve gate > Gate 2 DEL': ['0.5', 's'] as [string, string] } };
    const vg = auxPages(layouts, '850T', view, { equip: { vg: true } as never, today }).find((a) => a.aux === 'vg')!;
    const keys = cells(vg.blocks).map((c) => c.key);
    expect(keys).toContain('ms:Valve gate > Gate 1 DEL');
    expect(keys).toContain('ms:Valve gate > Gate 4 OPEN');
    expect(cells(vg.blocks).find((c) => c.key === 'ms:Valve gate > Gate 2 DEL')?.value).toBe('0.5');
  });

  it('names the robot make: ABB on Batt1, KUKA on Batt2 and 1600T', () => {
    const label = (press: string) =>
      auxPages(layouts, press, { values: {}, ms: {} }, { today })
        .find((a) => a.aux === 'robot')!
        .blocks[0].rows.map((r) => (r[0].kind === 'label' ? r[0].text : ''));
    expect(label('Batt1')).toContain('ABB program');
    expect(label('Batt2')).toContain('KUKA program');
    expect(label('1600T')).toContain('KUKA program');
  });

  it('follows devices added or removed by hand', () => {
    const view = { values: { Gas_Delay: 1.5 }, ms: {} };
    const kinds = (on: object) => auxPages(layouts, '850T', view, { equip: { on } as never, today }).map((a) => a.aux);
    expect(kinds({})).toContain('gas');
    expect(kinds({ gas: false })).not.toContain('gas');
    expect(kinds({ robot: true })).toContain('robot');
    expect(kinds({ dme: true })).toContain('dme');
  });

  it('lists the values no screen or device shows', () => {
    const view = { values: { HR_Zone1: 210, Cool_FixedHalf: 25, Product: 'X' }, ms: {} };
    const { pages } = pagesFor(layouts, '550T');
    const aux = auxPages(layouts, '550T', view, { today });
    expect(unshownCols(pages, aux, view, /^Product$/)).toEqual(['Cool_FixedHalf']);
  });
});

describe('SOC screen values shown once, notes with the instructions', () => {
  it('lists a value of a paper form of another machine under Other, not on a screen; a sheet name of a box goes in the box', () => {
    const view = { values: {}, ms: { '[Battenfeld-profile form] Injection unit > FORWARD stroke 1': ['20', 'mm'] as [string, string], 'Charge > SUCK BACK': ['5', 'mm'] as [string, string] } };
    const { pages } = pagesFor(layouts, 'Batt1');
    const shown = resolvePages(pages, view).flatMap((bl) => bl.flatMap((b) => b.rows.flat())).filter((c) => c.kind === 'value' && c.key.startsWith('ms:') && c.value !== '');
    expect(shown.map((c) => c.kind === 'value' && c.key)).toEqual(['ms:Charge > SUCK BACK']);
    expect(unshownMs(pages, view)).toEqual(['[Battenfeld-profile form] Injection unit > FORWARD stroke 1']);
  });
  it('draws a block of boxes only some dies have only when one holds a value', () => {
    const pages = [{ tab: 'A', blocks: [{ t: 'Fixed', rows: [['Speed', '=Inj1_SPD|%']] }, { t: 'Extra', optional: true, rows: [['Speed 5', '=Inj5_SPD|%']] }] }];
    const titles = (values: Record<string, number>) => resolvePages(pages, { values, ms: {} }).flat().map((b) => b.title);
    expect(titles({ Inj1_SPD: 30 })).toEqual(['Fixed']);
    expect(titles({ Inj1_SPD: 30, Inj5_SPD: 10 })).toEqual(['Fixed', 'Extra']);
  });
  it('takes a value written twice on a sheet as the value once', () => {
    expect(onceOf('200/200')).toBe('200');
    expect(onceOf('60//60')).toBe('60');
    expect(onceOf('90 | 90')).toBe('90');
    expect(onceOf('70/90')).toBe('70/90');
  });
  it('lists a reading no box of the screen takes under Other, never in a list on the screen (user 2026-12-11)', () => {
    const { pages } = pagesFor(layouts, '550T');
    const view = { values: {}, ms: { 'Clamp closing > Low pres. time': ['1.5', 's'], 'Mold Operation > Opening End': ['500.0', 'mm'] } } as never;
    const i = pages.findIndex((p) => p.tab === 'Mold\nOperation');
    expect(cells(resolvePages(pages, view)[i]).map((c) => c.key)).toContain('ms:Mold Operation > Opening End');
    expect(unshownMs(pages, view)).toEqual(['Clamp closing > Low pres. time']);
  });
  it('puts packing and notes with the instructions, by category, and drops header dates', () => {
    const view = { values: {}, ms: { 'Packing > Bag': ['50 per bag'] as [string], 'Header > DATE': ['1/2/20'] as [string], 'Notes > check gate': ['yes'] as [string] } };
    const { notes, taken } = recordNotes(layouts, view, Object.keys(view.ms));
    expect(taken.size).toBe(3);
    expect(notes.map((n) => n.cat)).toEqual(['Quality', 'Process']);
  });
});

describe('SOC carry-over: the newest photos, completed from the earlier settings', () => {
  it('fills what the photos did not show, newest source first, and says where from', () => {
    const got = carryOver(
      { Inj1_PRES: 120, Cycle_s: '' },
      { 'Core profile > Core 1-In stage 1 Pres': ['50'] },
      [
        { label: 'record 2026-03-10', values: { Inj1_PRES: 99, Inj2_PRES: 110, Cycle_s: 60 }, ms: { 'Core > Core 1-In Pres. 2': ['45'], 'Inj. Settings > Shot size': ['380'] } },
        { label: 'record 2025-01-01', values: { Inj2_PRES: 80, Inj3_PRES: 70, Product: 'Old stool' }, ms: { 'Inj. Settings > Shot size': ['300'] } },
      ],
    );
    expect(got.values.Inj1_PRES).toBe(120);
    expect(got.values.Inj2_PRES).toBe(110);
    expect(got.values.Inj3_PRES).toBe(70);
    expect(got.values.Cycle_s).toBe(60);
    expect(got.values.Product).toBeUndefined();
    expect(got.ms['Inj. Settings > Shot size']).toEqual(['380']);
    expect(got.ms['Core > Core 1-In Pres. 2']).toEqual(['45']);
    expect(got.from).toMatchObject({ Inj2_PRES: 'record 2026-03-10', Inj3_PRES: 'record 2025-01-01', 'ms:Inj. Settings > Shot size': 'record 2026-03-10' });
    expect(got.from.Inj1_PRES).toBeUndefined();
  });

  it('does not take a screen value the photos hold under another spelling', () => {
    const got = carryOver({}, { 'Core profile > Core 1-In stage 2 Pres': ['5'] }, [
      { label: 'record', values: {}, ms: { 'Core > Core 1 - In Pres 2': ['9'], 'Monitor > Cycle': ['61'] } },
    ]);
    expect(Object.keys(got.ms)).toEqual(['Core profile > Core 1-In stage 2 Pres']);
    expect(got.from).toEqual({});
  });
});

describe('Batt2 03 CLAMP UNIT, as on the press (HMI photo 11.12.26)', () => {
  const page = pagesFor(layouts, 'Batt2').pages.find((p) => p.tab.startsWith('F3'))!;
  const at = (blocks: ReturnType<typeof resolvePage>, title: string): string[][] =>
    blocks.find((b) => b.title === title)!.rows.map((r) => r.map((c) => (c.kind === 'value' ? c.value : c.kind === 'empty' ? '' : c.kind === 'span' ? '<' : c.text)));

  it('draws one pressure box over the stages that share it', () => {
    const view = { values: { ClsHiSpd1_PRES: 100, ClsHiSpd2_PRES: 100, MoldProt_PRES: 35, EndSlow_PRES: 120, HiSpd3rd_PRES: 120, HiSpd2nd_PRES: 120, StartSlow_PRES: 60 }, ms: { 'Clamp > closing stage 4 press': ['35', 'bar'] as [string, string] } };
    const blocks = resolvePage(page, view);
    expect(at(blocks, 'closing')[3]).toEqual(['press.[bar]', '100', '<', '35', '<']);
    expect(at(blocks, 'opening')[3]).toEqual(['press.[bar]', '120', '<', '<', '60']);
    expect(unshownCols([page], [], view, /^$/)).toEqual([]);
    expect(unshownMs([page], view)).toEqual([]);
  });

  it('orders the ejector retract boxes by the arrow: the right box is stage 1', () => {
    const view = {
      values: { EjecBwd_POS: 150, EjecBwd_SPD: 30, EjecBwd_PRES: 40 },
      ms: { 'Clamp Unit > Ejector retract stage 1 stroke': ['150.0', 'mm'], 'Clamp Unit > Ejector retract stage 1 speed': ['35', '%'], 'Clamp Unit > Ejector retract stage 1 press': ['50', 'bar'] } as Record<string, [string, string]>,
    };
    expect(at(resolvePage(page, view), 'Ejector retract')).toEqual([
      ['', '2', '1'],
      ['stroke', '150', '150.0'],
      ['speed', '30', '35'],
      ['press.', '40', '50'],
    ]);
    const grid = { values: {}, ms: { 'Ejector > RETRACT row 2 col 1': ['30'], 'Ejector > RETRACT row 2 col 2': ['35'] } as Record<string, [string]> };
    expect(at(resolvePage(page, grid), 'Ejector retract')[2]).toEqual(['speed', '30', '35']);
  });
});

describe('Batt1 screens as on the press (HMI photos die 269, 2026-12-11)', () => {
  it('puts every value read from the photos in a box of its own page, none in the Other list', () => {
    const items: Array<[string, string]> = [
      ["Core Puller > New O/F", "Off"],
      ["Core Puller > O/F", "Off"],
      ["Core Puller > Pos/Time", "Position"],
      ["Core Puller > Position", "100.0"],
      ["Core Puller > Delay IO", "20.00"],
      ["Core Puller > Active IO", "35.00"],
      ["Core Puller > Air Core", "Off"],
      ["Core Puller > Squence", "On"],
      ["Core Puller > In", "998.0"],
      ["Core Puller > Out", "300.0"],
      ["Core Puller > Core 1 In selector", "Sw"],
      ["Core Puller > Core 1 In mode", "A"],
      ["Core Puller > Core 1 In delay", ".20"],
      ["Core Puller > Core 1 In ADV", "HOLD On"],
      ["Core Puller > Core 1 Out selector", "Sw"],
      ["Core Puller > Core 1 Out mode", "A"],
      ["Core Puller > Core 1 Out delay", ".16"],
      ["Core Puller > Core 2 In selector", "Sw"],
      ["Core Puller > Core 2 In mode", "-"],
      ["Core Puller > Core 2 In delay", ".20"],
      ["Core Puller > Core 2 In Timer", "3.00"],
      ["Core Puller > Core 2 In Spd", "85.0"],
      ["Core Puller > Core 2 In Pre", "80.0"],
      ["Core Puller > Core 2 Out selector", "Sw"],
      ["Core Puller > Core 2 Out mode", "-"],
      ["Core Puller > Core 2 Out delay", ".00"],
      ["Core Puller > Core 2 Out Timer", "3.00"],
      ["Core Puller > Core 2 Out Spd", "90.0"],
      ["Core Puller > Core 2 Out Pre", "90.0"],
      ["Core Puller > Core 2 In ADV", "HOLD On"],
      ["Core Puller > Core 3 In selector", "Tm"],
      ["Core Puller > Core 3 In mode", "-"],
      ["Core Puller > Core 3 In delay", ".20"],
      ["Core Puller > Core 3 In Timer", "3.00"],
      ["Core Puller > Core 3 In Spd", "60.0"],
      ["Core Puller > Core 3 In Pre", "80.0"],
      ["Core Puller > Core 3 Out selector", "Tm"],
      ["Core Puller > Core 3 Out mode", "-"],
      ["Core Puller > Core 3 Out delay", ".20"],
      ["Core Puller > Core 3 Out Timer", "3.00"],
      ["Core Puller > Core 3 Out Spd", "60.0"],
      ["Core Puller > Core 3 Out Pre", "80.0"],
      ["Core Puller > Core 3 In ADV", "HOLD On"],
      ["Core Puller > Core 4 In selector", "Tm"],
      ["Core Puller > Core 4 In mode", "-"],
      ["Core Puller > Core 4 In delay", ".20"],
      ["Core Puller > Core 4 In Timer", "3.00"],
      ["Core Puller > Core 4 In Spd", "60.0"],
      ["Core Puller > Core 4 In Pre", "80.0"],
      ["Core Puller > Core 4 Out selector", "Tm"],
      ["Core Puller > Core 4 Out mode", "-"],
      ["Core Puller > Core 4 Out delay", ".20"],
      ["Core Puller > Core 4 Out Timer", "3.00"],
      ["Core Puller > Core 4 Out Spd", "60.0"],
      ["Core Puller > Core 4 Out Pre", "80.0"],
      ["Core Puller > Core 4 In ADV", "HOLD On"],
      ["Hold > PH1Time second row", "12.00"],
      ["Hold > PH2Time second row", "12.00"],
      ["Transfer > Position", "2"],
      ["Transfer > Pre. 0", "25.0"],
      ["Transfer > Fill 3", "12.00"],
      ["Charge > CHG Dly", ".00"],
      ["Charge > Charge High RPM", "selected"],
      ["Charge > VSB1", "0"],
      ["Charge > VSB2", "25.0"],
      ["Charge > L10A", "0"],
      ["PC Monitor > PC Monitor", "40.0"],
      ["PC Monitor > CUSH_LOW", ".0"],
      ["PC Monitor > CUSH_HI", ".0"],
      ["PC Monitor > Charge", "650.00"],
      ["Interrupt > Intr.Spd", "Off"],
      ["Interrupt > Time", ".0"],
      ["Interrupt > Spd", "12"],
      ["Air blow > Air-1 Sel", "Off"],
      ["Air blow > Air-1 Position", "20.0"],
      ["Air blow > Air-1 Timer", "3.00"],
      ["Air blow > Air-1 Delay", ".02"],
      ["Air blow > Air-2 Sel", "Off"],
      ["Air blow > Air-2 Position", "258.0"],
      ["Air blow > Air-2 Timer", "3.00"],
      ["Air blow > Air-2 Delay", ".02"],
      ["Screw Ejector > Screw Time", "2.00"],
      ["Screw Ejector > Unscrew Delay Time", ".20"],
      ["Screw Ejector > Unscrew Time", "2.00"],
      ["Screw Ejector > Mold Stop", "Off"],
      ["Screw Ejector > Rotation Pos.", "258.0"],
      ["Screw Ejector > Grease Man Lub.", "Off"],
      ["Screw Ejector > Grease Mold shots", "400"],
      ["Screw Ejector > Grease Mold time", "60.00"],
      ["Screw Ejector > Grease Inject shots", "900"],
      ["Screw Ejector > Grease Inject time", "15.00"],
      ["Valve gate > VALVE GATE", "On"],
      ["Valve gate > HYD.", "Off"],
      ["Valve gate > Gate 1 Select", "Off"],
      ["Valve gate > Gate 1 DEL", ".00"],
      ["Valve gate > Gate 1 OPEN", "60.00"],
      ["Valve gate > Gate 2 Select", "Off"],
      ["Valve gate > Gate 2 DEL", ".00"],
      ["Valve gate > Gate 2 OPEN", "60.00"],
      ["Valve gate > Gate 3 Select", "On"],
      ["Valve gate > Gate 3 DEL", ".00"],
      ["Valve gate > Gate 3 OPEN", "60.00"],
      ["Valve gate > Gate 4 Select", "On"],
      ["Valve gate > Gate 4 DEL", ".00"],
      ["Valve gate > Gate 4 OPEN", "60.00"],
      ["Valve gate > Gate 5 Select", "Off"],
      ["Valve gate > Gate 5 DEL", ".00"],
      ["Valve gate > Gate 5 OPEN", "60.00"],
      ["Valve gate > Gate 6 Select", "Off"],
      ["Valve gate > Gate 6 DEL", ".00"],
      ["Valve gate > Gate 6 OPEN", "60.00"],
      ["Valve gate > Gate 7 Select", "Off"],
      ["Valve gate > Gate 7 DEL", ".00"],
      ["Valve gate > Gate 7 OPEN", ".00"],
      ["Valve gate > Gate 8 Select", "Off"],
      ["Valve gate > Gate 8 DEL", ".00"],
      ["Valve gate > Gate 8 OPEN", ".00"],
      ["Temperature > Heat Sel", "On"],
      ["Temperature > Pre HeatSel", "Off"],
      ["Temperature > HE- SetVal", "40"],
      ["Temperature > HE- Pre Heat", "30"],
      ["Temperature > HE- Low ALM", "20"],
      ["Temperature > HE- Hi ALM", "350"],
      ["Temperature > HNZ Pre Heat", "150"],
      ["Temperature > HNZ Low ALM", "100"],
      ["Temperature > HNZ Hi ALM", "310"],
      ["Temperature > H1Z Pre Heat", "150"],
      ["Temperature > H2Z Pre Heat", "150"],
      ["Temperature > H3Z Pre Heat", "150"],
      ["Temperature > H4Z Pre Heat", "150"],
      ["Temperature > H5Z Pre Heat", "150"],
      ["Temperature > H6Z Pre Heat", "150"],
      ["Temperature > H7Z Pre Heat", "150"],
      ["Temperature > H1Z Low ALM", "100"],
      ["Temperature > H2Z Low ALM", "100"],
      ["Temperature > H3Z Low ALM", "100"],
      ["Temperature > H4Z Low ALM", "100"],
      ["Temperature > H5Z Low ALM", "100"],
      ["Temperature > H6Z Low ALM", "100"],
      ["Temperature > H7Z Low ALM", "100"],
      ["Temperature > H1Z Hi ALM", "300"],
      ["Temperature > H2Z Hi ALM", "300"],
      ["Temperature > H3Z Hi ALM", "300"],
      ["Temperature > H4Z Hi ALM", "300"],
      ["Temperature > H5Z Hi ALM", "300"],
      ["Temperature > H6Z Hi ALM", "300"],
      ["Temperature > H7Z Hi ALM", "350"],
      ["Temperature > Warming Up", "25"],
      ["Temperature > Temp ALM Sel", "On"],
      ["Temperature > Temp ALM", "60"],
      ["Temperature > V/V Out Sel", "On"],
      ["Temperature > V/V Out", "40"],
      ["Temperature > Heating Schedule Sel", "Off"],
      ["Temperature > Heating Schedule On Time", "1 Sunday 17:42"],
      ["Temperature > Heating Schedule Off Time", "1 Sunday 17:43"],
      ["Temperature > T/C CONFIG CARD #1", "1JC 1JC"],
      ["Temperature > T/C CONFIG CARD #2", "1JC 1JC"],
      ["Temperature > Cold Prevent Opeartion Dly", "100"],
      ["Function > Eject B Circuit", "Off"],
      ["Function > Eject Hold", "Off"],
      ["Function > Vibration Eject", "Off"],
      ["Function > MV Charge", "Off"],
      ["Function > Safety F Gate Sel", "On"],
      ["Function > Open Time mode", "After EJT.ADV."],
      ["Function > Open Time", "2.00"],
      ["Function > Product Detect /ROBOT USE", "On"],
      ["Function > Shut Off Nozzle", "Off"],
      ["Function > NZ Ret Mode", "Contin."],
      ["Function > NZ.Ret.Time", "2.00"],
      ["Function > NZ Adv Pos", "1229.0"],
      ["Function > NZ Ret Pos", ".0"],
      ["Function > NZ In Spd", "50.0"],
      ["Function > NZ Out Spd", "50.0"],
      ["Function > NZ In Pre", "140.0"],
      ["Function > NZ Out Pre", "20.0"],
      ["PC Monitor > Inj_Pr_A", "160.0"],
      ["PC Monitor > Inj_Pr_A Dly Time", "1.50"],
      ["PC Monitor > Shot Val", "65000"],
      ["PC Monitor > Gas Pos.", "100.0"],
      ["PC Monitor > Steam Inj.", "Off"],
      ["PC Monitor > Steam Mode", "EJT ADV."],
      ["PC Monitor > H/N OPEN", "Off"],
      ["PC Monitor > Purge", "Off"],
      ["PC Monitor > Purge Time", "15.00"],
      ["PC Monitor > Purge Counter", "5"],
      ["PC Monitor > Arm of Take out Sel", "Off"],
      ["PC Monitor > LS100_POS.", "258.0"],
      ["Other select > Printing", "1 DEL. Auto"],
      ["Other select > Auto Shut Down", "Off"],
      ["Other select > Shut Down Dly", "1.00"],
      ["Other select > Try Again Close", "2"],
      ["Other select > Allowed Inj.Alarm", "R 2"],
      ["Other select > Dry Cycle", "Off"],
      ["Other select > Auto Start Switch", "On"],
      ["Other select > Buzzer", "On"],
      ["Other select > Cycle Time Monitor", "On"],
      ["Other select > Charge Hold", "On"],
      ["Other select > Open Loop", "Off"],
    ];
    const ms = Object.fromEntries(items.map(([k, v]) => [k, [v] as [string]]));
    const { pages } = pagesFor(layouts, 'Batt1');
    expect(unshownMs(pages, { values: {}, ms })).toEqual([]);
    expect(pages.map((p) => p.title)).toEqual(['[Mold & Ejector]', 'Core Puller', 'Air Blow/Screw Ejector', 'Injection & Charge', 'VALVE GATE1', 'Temperature', 'Function Selection', 'Mold Data']);
    expect(pages.find((p) => p.title === 'Function Selection')!.blocks.map((b) => b.t)).toEqual(['Function Select', 'PC Monitor', 'Other Select']);
  });
});

describe('SOC parameter dictionary: one fixed ID per box (user 2026-12-11)', () => {
  const all = Object.entries(layouts.layouts).flatMap(([press, L]) =>
    L.pages.flatMap((p) => p.blocks.flatMap((b) => (b.rows ?? []).flat().filter((c): c is string => typeof c === 'string' && /^(@\S+\s+)?[=~]/.test(c)).map((c) => ({ press, c })))),
  );
  const params = (layoutsJson as unknown as { params: Record<string, string> }).params;
  it('gives every value box an ID, each ID once, each in the dictionary with a label', () => {
    const ids = all.map(({ c }) => cellId(c).id);
    expect(ids.filter((x) => !x)).toEqual([]);
    expect(ids.length).toBe(new Set(ids).size);
    for (const id of ids) expect(params[id]).toBeTruthy();
  });
  it('puts a value read with a box ID in exactly that box, before any pattern', () => {
    const { pages } = pagesFor(layouts, 'Batt1');
    const view = { values: {}, ms: { 'Function Selection > 1.Eject B Circuit @B1.FUNC.1_EJECT_B_CIRCUIT': ['On'] as [string], 'Function > Eject B Circuit': ['Off'] as [string] } };
    const cells = resolvePages(pages, view).flat().flatMap((b) => b.rows.flat());
    const box = cells.find((c) => c.kind === 'value' && c.id === 'B1.FUNC.1_EJECT_B_CIRCUIT');
    expect(box).toMatchObject({ value: 'On' });
  });
  it('types a value into an empty box under the box ID', () => {
    const { pages } = pagesFor(layouts, '1600T');
    const cells = resolvePages(pages, { values: {}, ms: {} }).flat().flatMap((b) => b.rows.flat());
    const box = cells.find((c) => c.kind === 'value' && c.id === 'T16.FUNC.1_EJECT_B_CIRCUIT');
    expect(box && box.kind === 'value' && idOfKey(box.key.slice(3))).toBe('T16.FUNC.1_EJECT_B_CIRCUIT');
  });
});

describe('SOC templates and parameter dictionary (skill soc-hmi-redesign §5, §6)', () => {
  const dict = (layoutsJson as unknown as { params: Record<string, string> }).params;
  it('every press has a versioned template; none is marked verified without an annotated photo', () => {
    for (const [press, L] of Object.entries(layouts.layouts)) {
      expect(L.template?.version, press).toBeTruthy();
      expect(L.template?.verified, press).toBe(false);
      expect(L.template?.screenResolution ?? null, press).toBeNull();
    }
    expect(layouts.layouts['150T'].pages).toEqual([]);
    expect(layouts.layouts['125T'].template?.status).toMatch(/paper/);
  });
  it('every box of every template, stage boxes included, is in the dictionary once; the device namespace is not used by a press', () => {
    const seen = new Set<string>();
    for (const press of Object.keys(layouts.layouts)) {
      const reg = registryFor(layouts, press);
      for (const p of reg.params) {
        expect(p.id, press).not.toMatch(/NOID|^AUX\./);
        expect(dict[p.id], p.id).toBeTruthy();
        if (reg.ns === 'machine') {
          expect(seen.has(p.id), p.id).toBe(false);
          seen.add(p.id);
        }
      }
    }
  });
  it('no template has a catch-all list block', () => {
    for (const L of Object.values(layouts.layouts)) for (const p of L.pages) for (const b of p.blocks) expect(b.ms).toBeUndefined();
  });
});
