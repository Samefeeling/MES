import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import { boxLabel, pagesFor, resolvePages, type SocCell, type SocLayouts } from '../src/core/soc-layout';

const layouts = layoutsJson as unknown as SocLayouts;

describe('every box of a press template is writable (user 2026-12-11)', () => {
  it('turns a box pattern into a label the pattern takes', () => {
    expect(boxLabel('Core A > 2nd ?Cnt')).toBe('Core A > 2nd Cnt');
    expect(boxLabel('MPAirBlst D(e)?l(a)?y')).toBe('MPAirBlst Delay');
    expect(boxLabel(String.raw`Core 1 In Mon\.? ?pos`)).toBe('Core 1 In Mon. pos');
    expect(boxLabel(String.raw`(Nozzle Tolerance \+|Tolerance \+ nozzle)`)).toBe('Nozzle Tolerance +');
    expect(boxLabel('Interval', 'Clamp Open/Cls')).toBe('Clamp Open/Cls > Interval');
    expect(boxLabel('^Core12Profile$')).toBe('Core12Profile');
  });

  it('gives every empty box of every press an edit key, and a typed value lands back in that box', () => {
    const bad: string[] = [];
    for (const press of Object.keys(layouts.layouts)) {
      const { pages } = pagesFor(layouts, press);
      const empty = resolvePages(pages, { values: {}, ms: {} });
      const keys: string[] = [];
      empty.forEach((bl, pi) =>
        bl.forEach((b) =>
          b.rows.flat().forEach((c: SocCell) => {
            if (c.kind !== 'value') return;
            if (!c.key) bad.push(`${press} ${pages[pi].tab} › ${b.title}`);
            else if (c.key.startsWith('ms:')) keys.push(c.key.slice(3));
          }),
        ),
      );
      // each typed-in label is found again by a box (one value per label)
      for (const k of keys) {
        const again = resolvePages(pages, { values: {}, ms: { [k]: ['42'] } }).flat().flatMap((b) => b.rows.flat());
        if (!again.some((c) => c.kind === 'value' && c.key === 'ms:' + k && c.value === '42')) bad.push(`${press}: ${k} not found again`);
      }
    }
    expect(bad).toEqual([]);
  });
});
