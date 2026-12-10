import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocRecord } from '../src/core/soc';
import { pagesFor, resolvePages, type SocLayouts } from '../src/core/soc-layout';
import { applySuggestions, isHmiRecord, isPaperRecord, learn, namesBox, qtyOfColumn, qtyOfText } from '../scripts/soc-paper-calibrate';

const rec = (die: string, kind: string, template: string, ms: Record<string, [string, string]>, values: Record<string, unknown> = {}): SocRecord =>
  ({ die, press: 'Batt1', kind, template, ms, values, retired: false }) as unknown as SocRecord;

describe('paper-to-screen calibration', () => {
  it('tells HMI photos from paper sheets and what a value measures', () => {
    expect(isHmiRecord(rec('1', 'SOC-T', 'Battenfeld screen photos', {}))).toBe(true);
    expect(isPaperRecord(rec('1', 'Sheet', 'Battenfeld SETTING SHEET', {}))).toBe(true);
    expect(qtyOfColumn('Hold2_PRES')).toBe('pres');
    expect(qtyOfColumn('Temp_Zone3')).toBe('temp');
    expect(qtyOfText('Clamp > Cycle T')).toBe('time');
    expect(qtyOfText('Injection > LS4B')).toBe('pos');
    expect(namesBox('Clamp > Cycle Time', 'MOLD EJECTOR › Mold › Cycle Time')).toBe(true);
    expect(namesBox('Clamp > Cycle Time', 'MOLD EJECTOR › Mold › PCL')).toBe(false);
  });

  it('learns a paper label from two dies whose HMI photos hold the same value in one box, and puts it in that box', () => {
    const L = structuredClone(layoutsJson) as unknown as SocLayouts;
    const records = ['901', '902'].flatMap((die, i) => [
      rec(die, 'SOC-T', 'Battenfeld screen photos', { 'Mold > Cycle Time': [`${45 + i}`, 's'] }),
      rec(die, 'Sheet', 'Battenfeld SETTING SHEET', { 'Clamp > Total cycle T': [`${45 + i}`, 's'] }),
    ]);
    const { suggestions } = learn(L, records);
    const s = suggestions.find((x) => x.name === 'Clamp > Total cycle T');
    expect(s?.box).toMatch(/Cycle Time$/);
    expect(s?.strong).toBe(true);
    expect(applySuggestions(L, suggestions)).toBeGreaterThan(0);
    const { pages } = pagesFor(L, 'Batt1');
    const shown = resolvePages(pages, { values: {}, ms: { 'Clamp > Total cycle T': ['45', 's'] } })
      .flatMap((bl) => bl.flatMap((b) => b.rows.flat()))
      .filter((c) => c.kind === 'value' && c.value === '45');
    expect(shown).toHaveLength(1);
  });
});
