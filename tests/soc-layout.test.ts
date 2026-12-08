import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import { pagesFor, resolvePage, unshownMs, type SocCell, type SocLayouts } from '../src/core/soc-layout';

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
});
