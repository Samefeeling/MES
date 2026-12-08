import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import { auxPages, pagesFor, resolvePage, robotOn, unshownCols, unshownMs, type SocCell, type SocLayouts } from '../src/core/soc-layout';
import { photoChecklist } from '../src/core/soc';

const layouts = layoutsJson as unknown as SocLayouts;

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
    const head = blocks[0].rows[0].filter((c) => c.kind === 'head').map((c) => (c as { text: string }).text);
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

  it('lists screen values no block names under "More on this screen"', () => {
    const { pages } = pagesFor(layouts, '850T');
    const pg = pages.find((p) => p.more)!;
    const label = `${pg.title} > Something new`;
    const blocks = resolvePage(pg, { values: {}, ms: { [label]: ['7'] } });
    expect(cells(blocks).some((c) => c.key === `ms:${label}`)).toBe(true);
    expect(unshownMs(pages, { values: {}, ms: { [label]: ['7'], 'Elsewhere > X': ['1'] } })).toEqual(['Elsewhere > X']);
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

describe('SOC devices beside the press', () => {
  const today = '2026-12-08';
  const dme = (values: Record<string, number>, equip = {}) =>
    auxPages(layouts, '550T', { values, ms: {} }, { equip, today }).find((a) => a.aux === 'dme');

  it('always draws 6 hot-runner modules, more only when the standard has more zones', () => {
    const one = dme({ HR_Zone1: 210 })!;
    expect(one.blocks[0].dev).toBe('dme');
    expect(one.blocks[0].rows).toHaveLength(6);
    expect(cells(one.blocks).map((c) => c.value)).toEqual(['210', '', '', '', '', '']);
    expect(cells(one.blocks).map((c) => c.key)).toEqual(['HR_Zone1', 'HR_Zone2', 'HR_Zone3', 'HR_Zone4', 'HR_Zone5', 'HR_Zone6']);
    const ten = dme({ HR_Zone1: 240, HR_Zone10: 235 })!;
    expect(ten.blocks[0].rows).toHaveLength(10);
    expect(dme({}, { dme: { state: 'press' } })!.blocks[0].rows).toHaveLength(6);
    expect(dme({})).toBeUndefined();
  });

  it('shows the robot cell on 1600T, Batt1 and Batt2, and on 1300T from 2027', () => {
    for (const p of ['1600T', 'Batt1', 'Batt2']) expect(robotOn(layouts, p, today)).toBe(true);
    expect(robotOn(layouts, '850T', today)).toBe(false);
    expect(robotOn(layouts, '1300T', today)).toBe(false);
    expect(robotOn(layouts, '1300T', '2027-01-01')).toBe(true);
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
    expect(cells(heat.blocks).map((c) => c.key)).toEqual(['NozzleExt1']);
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
