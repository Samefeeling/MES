// Paper-to-screen calibration for the SOC screens (user 2026-12-11).
//
// A paper setting sheet holds only the key values a worker wrote down; the HMI
// photos of the same die on the same press hold the whole screen. Where a die
// has both, a paper value that equals a screen box's value, die after die,
// tells which box the paper label means. Learnt per press only (never across
// presses). Called by soc-screen-audit.ts with the record export:
//
//   npm run audit:soc -- PMD_SOCRecord.json [--out map.json] [--apply]
import type { SocRecord } from '../src/core/soc';
import { cellId, pagesFor, recordNotes, resolvePages, type SocLayoutPage, type SocLayouts, type SocView } from '../src/core/soc-layout';
import { recordFromRow } from '../src/dal/soc-export';

type Fs = { readFileSync: (p: string, e: 'utf8') => string; writeFileSync: (p: string, d: string) => void };

/** HMI photos of the press's own screens (not a paper sheet, a DME workbook or a packaging photo). */
export const isHmiRecord = (r: SocRecord): boolean =>
  r.kind === 'SOC-T' && /screen|HMI|touch|F-key/i.test(r.template) && !/SETTING SHEET|workbook|packaging/i.test(r.template);
/** A paper setting sheet (scanned archive sheet or a SOC-T photo of a sheet). */
export const isPaperRecord = (r: SocRecord): boolean => !isHmiRecord(r) && !/workbook|packaging/i.test(r.template);

const num = (v: unknown): number | null => {
  const m = /-?\d+(?:\.\d+)?/.exec(String(v ?? ''));
  return m ? Number(m[0]) : null;
};
/** 0 and 1 match almost any box (off, on, stage 1): no evidence. */
const telling = (n: number | null): n is number => n !== null && n !== 0 && n !== 1;
const FORM_TAG = /^\[[^\]]*\] */;

/** What a value measures, so a pressure is only ever matched with a pressure box. */
export type Qty = 'pres' | 'spd' | 'pos' | 'time' | 'temp' | 'count' | '';
export function qtyOfColumn(c: string): Qty {
  if (/_PRES$|^BackPres|^ClampForce/i.test(c)) return 'pres';
  if (/_SPD$/i.test(c)) return 'spd';
  if (/_POS$|_ENDPOS$|EndPos$|^VP_Pos$|^Suckback$/i.test(c)) return 'pos';
  if (/_TIME$|_DELAY$|^Cooling$|^Cycle|^Air(Delay|Time)$|^Gas.*(Delay|Time)/i.test(c)) return 'time';
  if (/^Temp_|^HR_Zone|^NozzleExt|^Mold_?Temp/i.test(c)) return 'temp';
  if (/_COUNT$|Count$/i.test(c)) return 'count';
  return '';
}
export function qtyOfText(t: string): Qty {
  const s = ` ${t} `;
  if (/temp|zone|heater|\bnoz|°|\bH\d?N?Z\b|\bset ?v/i.test(s)) return 'temp';
  if (/pres|\bbar\b|\bp\b|press\.|kgf|\bP[CEHO][A-Z]?\d?\b|\bIP\d/i.test(s)) return 'pres';
  if (/spe+d|\bspd|velo?|\bv\b|%|rpm|\b[IV][VOCFR]\d/i.test(s)) return 'spd';
  if (/time|\btim\b|delay|\bdly|\bsec|\[s\]|\bt\b|timer/i.test(s)) return 'time';
  if (/pos|posn|stroke|\bmm\b|\bLS\w*|\bs \[mm|end|open end/i.test(s)) return 'pos';
  if (/count|cnt/i.test(s)) return 'count';
  return '';
}
const UNITS = /^(s|mm|%|kgf|k|mm\/s|°C|bar|t|kN|min|MPa|rpm)$/;

export interface Box {
  id: string;
  qty: Qty;
  pi: number;
  bi: number;
  r: number;
  c: number;
  key: string;
  value: string;
}

/** Every filled value box of a record on its press's screens, with where it sits in the layout. */
export function boxesOf(pages: readonly SocLayoutPage[], view: SocView, empty = false): Box[] {
  const out: Box[] = [];
  resolvePages(pages, view).forEach((bl, pi) =>
    bl.forEach((b) => {
      if (b.bi === undefined) return;
      const head: Array<string | undefined> = [];
      b.rows.forEach((row, r) => {
        if (row.some((c) => c.kind === 'head')) row.forEach((c, i) => (head[i] = c.kind === 'head' ? c.text : c.kind === 'empty' ? head[i] : undefined));
        const lab = row.find((c) => c.kind === 'label');
        row.forEach((c, ci) => {
          if (c.kind !== 'value' || (c.value === '' && !empty)) return;
          const id = [pages[pi].tab.replace(/\n/g, ' '), b.title, lab && lab.kind === 'label' ? lab.text.trim() : '', head[ci] ?? ''].filter(Boolean).join(' › ');
          const qty = c.key && !c.key.startsWith('ms:') ? qtyOfColumn(c.key) || qtyOfText(id) : qtyOfText(`${head[ci] ?? ''} ${lab && lab.kind === 'label' ? lab.text : ''} ${b.title}`);
          out.push({ id, qty, pi, bi: b.bi!, r, c: ci, key: c.key, value: c.value });
        });
      });
    }),
  );
  return out;
}

interface Stat {
  press: string;
  kind: 'label' | 'column';
  name: string;
  pairs: number;
  dies: Set<string>;
  own: number;
  byBox: Map<string, { n: number; dies: Set<string>; box: Box }>;
}

export interface Suggestion {
  press: string;
  kind: 'label' | 'column';
  name: string;
  box: string;
  agree: number;
  pairs: number;
  dies: number;
  strong: boolean;
  where?: { pi: number; bi: number; r: number; c: number };
  ownRate?: number;
}

/** Learn paper label → screen box (and check paper columns against their own box). */
export function learn(L: SocLayouts, records: SocRecord[]): { suggestions: Suggestion[]; summary: string[] } {
  const stats = new Map<string, Stat>();
  const summary: string[] = [];
  const presses = [...new Set(records.map((r) => r.press))].filter((p) => L.layouts[p]?.pages?.length);
  for (const press of presses.sort()) {
    const { pages } = pagesFor(L, press);
    const derived = L.machines?.[press]?.derived ?? {};
    const known = boxPatterns(pages); // a label a box knows was a second reading (the box held another), not a gap
    const recs = records.filter((r) => r.press === press && !r.retired);
    const dies = [...new Set(recs.map((r) => r.die))];
    let pairDies = 0;
    let paperN = 0;
    for (const die of dies) {
      const H = recs.filter((r) => r.die === die && isHmiRecord(r));
      const P = recs.filter((r) => r.die === die && isPaperRecord(r));
      if (!H.length || !P.length) continue;
      pairDies++;
      paperN += P.length;
      const hb = H.map((h) => boxesOf(pages, { values: h.values, ms: h.ms }).filter((b) => telling(num(b.value))));
      for (const p of P) {
        const view: SocView = { values: p.values, ms: p.ms };
        // in no fixed box: under Other or in a page's "More values on this screen" list
        const inBox = new Set(boxesOf(pages, view).map((b) => b.key));
        const left = Object.keys(p.ms).filter((k) => !inBox.has(`ms:${k}`) && !known.some((rx) => rx.test(k)));
        const { taken } = recordNotes(L, view, left);
        const items: Array<['label' | 'column', string, number, Qty]> = [];
        for (const k of left) {
          const n = num(p.ms[k]?.[0]);
          if (!taken.has(k) && telling(n)) items.push(['label', k.replace(FORM_TAG, ''), n, qtyOfText(k.replace(FORM_TAG, ''))]);
        }
        for (const [c, v] of Object.entries(p.values)) {
          const n = num(v);
          if (typeof v === 'number' && telling(n) && !(c in derived)) items.push(['column', c, n, qtyOfColumn(c)]);
        }
        for (const [kind, name, n, q] of items) {
          if (!q) continue; // unknown quantity: no evidence either way
          const id = `${press}|${kind}|${name}`;
          const st = stats.get(id) ?? { press, kind, name, pairs: 0, dies: new Set(), own: 0, byBox: new Map() };
          stats.set(id, st);
          for (const boxes of hb) {
            st.pairs++;
            st.dies.add(die);
            if (kind === 'column' && boxes.some((b) => b.key === name && num(b.value) === n)) st.own++;
            const same = boxes.filter((b) => num(b.value) === n && b.qty === q);
            if (same.length !== 1) continue; // no box or several boxes with that value: no evidence
            for (const b of same) {
              const e = st.byBox.get(b.id) ?? { n: 0, dies: new Set<string>(), box: b };
              e.n++;
              e.dies.add(die);
              st.byBox.set(b.id, e);
            }
          }
        }
      }
    }
    summary.push(`${press}: ${dies.length} dies, ${pairDies} with paper sheets and HMI photos (${paperN} sheets)`);
  }
  const suggestions: Suggestion[] = [];
  for (const st of stats.values()) {
    const ranked = [...st.byBox.values()].sort((a, b) => b.dies.size - a.dies.size || b.n - a.n);
    const best = ranked[0];
    if (!best) continue;
    const second = ranked[1];
    const rate = best.n / st.pairs;
    const clear = !second || second.n * 2 <= best.n;
    if (st.kind === 'label') {
      if (best.n < 2 || boxKnows(L, st.press, best.box, st.name)) continue; // known label: a second reading, not a gap
      suggestions.push({
        press: st.press, kind: 'label', name: st.name, box: best.box.id, agree: best.n, pairs: st.pairs, dies: best.dies.size,
        // two dies agreeing, or one die whose paper label names the box (e.g. "Cycle Time" -> Cycle Time)
        strong: rate >= 0.5 && clear && (best.dies.size >= 2 || namesBox(st.name, best.box.id)),
        where: { pi: best.box.pi, bi: best.box.bi, r: best.box.r, c: best.box.c },
      });
    } else {
      // a paper column that rarely equals its own box but often another one: the paper mapping may be off
      const ownRate = st.own / st.pairs;
      if (best.box.key === st.name || ownRate >= 0.5 || rate < 0.6 || best.dies.size < 2 || !clear) continue;
      suggestions.push({ press: st.press, kind: 'column', name: st.name, box: best.box.id, agree: best.n, pairs: st.pairs, dies: best.dies.size, strong: false, ownRate });
    }
  }
  const conf = new Map<string, [number, number]>();
  for (const st of stats.values()) {
    if (st.kind !== 'column' || st.pairs < 2) continue;
    const c = conf.get(st.press) ?? [0, 0];
    c[1]++;
    if (st.own / st.pairs >= 0.5) c[0]++;
    conf.set(st.press, c);
  }
  for (const [p, [ok, n]] of conf) summary.push(`${p}: paper columns equal to their own screen box in most pairs: ${ok} of ${n}`);
  suggestions.sort((a, b) => a.press.localeCompare(b.press) || a.kind.localeCompare(b.kind) || b.dies - a.dies || b.agree - a.agree);
  return { suggestions, summary };
}

const words = (t: string): string[] => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w.length > 1);
/** The paper label (without its section) uses the words of the box's own label. */
export function namesBox(label: string, boxId: string): boolean {
  const lw = words(label.split(' > ').pop() ?? label);
  const bw = new Set(words(boxId.split(' › ').slice(1).join(' ')));
  return lw.length > 0 && lw.every((w) => bw.has(w));
}

/** Every `~` pattern of the press's fixed boxes. */
export function boxPatterns(pages: readonly SocLayoutPage[]): RegExp[] {
  const out: RegExp[] = [];
  for (const p of pages)
    for (const b of p.blocks ?? [])
      for (const row of b.rows ?? [])
        for (const raw of row) {
          if (typeof raw !== 'string') continue;
          const cell = cellId(raw).body;
          if (cell[0] !== '=' && cell[0] !== '~') continue;
          const i = cell.lastIndexOf('|');
          const src = i > 0 && UNITS.test(cell.slice(i + 1)) ? cell.slice(0, i) : cell;
          for (const t of src[0] === '~' ? [src] : src.split(','))
            if (t.trim()[0] === '~')
              try {
                out.push(new RegExp(t.trim().slice(1), 'i'));
              } catch {
                /* not a pattern */
              }
        }
  return out;
}

/** The box's layout cell already takes this label. */
function boxKnows(L: SocLayouts, press: string, w: { pi: number; bi: number; r: number; c: number }, name: string): boolean {
  const raw = L.layouts[press]?.pages[w.pi]?.blocks[w.bi]?.rows?.[w.r]?.[w.c];
  if (typeof raw !== 'string') return false;
  const cell = cellId(raw).body;
  const i = cell.lastIndexOf('|');
  const src = i > 0 && UNITS.test(cell.slice(i + 1)) ? cell.slice(0, i) : cell;
  const parts = src[0] === '~' ? [src] : src.split(',');
  return parts.some((t) => t.trim()[0] === '~' && new RegExp(t.trim().slice(1), 'i').test(name));
}

const escRx = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Adds the strong paper labels as alternatives of their box (`~^(form tag)?label$`). Returns the number added. */
export function applySuggestions(L: SocLayouts, suggestions: Suggestion[]): number {
  let added = 0;
  for (const s of suggestions) {
    if (!s.strong || s.kind !== 'label' || !s.where || /[,|]/.test(s.name)) continue;
    const page = L.layouts[s.press].pages[s.where.pi];
    const row = page.blocks[s.where.bi]?.rows?.[s.where.r];
    const raw = row?.[s.where.c];
    if (typeof raw !== 'string') continue;
    const { id, body: cell } = cellId(raw);
    const pre = id ? `@${id} ` : '';
    if (cell[0] !== '=' && cell[0] !== '~') continue;
    const i = cell.lastIndexOf('|');
    const unit = i > 0 && UNITS.test(cell.slice(i + 1)) ? cell.slice(i) : '';
    const src = unit ? cell.slice(0, i) : cell;
    const alt = `^(\\[[^\\]]*\\] *)?${escRx(s.name)}$`;
    // the box already knows the label: the leftover was a second, different reading, not a mapping gap
    if (boxKnows(L, s.press, s.where, s.name)) continue;
    // a pattern-only cell is one regex: widen it; a column cell takes one more `~` alternative
    row![s.where.c] = pre + (src[0] === '~' ? `~(?:${src.slice(1)})|(?:${alt})${unit}` : `${src},~${alt}${unit}`);
    added++;
  }
  return added;
}

export interface Frequent {
  press: string;
  name: string;
  dies: number;
  box: string;
  score: number;
}

/** Paper labels that land in no box, by how many dies carry them, with the box whose name and quantity fit best. */
export function frequentGaps(L: SocLayouts, records: SocRecord[], minDies = 3): Frequent[] {
  const out: Frequent[] = [];
  const presses = [...new Set(records.map((r) => r.press))].filter((p) => L.layouts[p]?.pages?.length);
  for (const press of presses.sort()) {
    const { pages } = pagesFor(L, press);
    const boxes = boxesOf(pages, { values: {}, ms: {} }, true);
    const known = boxPatterns(pages);
    const dies = new Map<string, Set<string>>();
    for (const p of records.filter((r) => r.press === press && !r.retired && isPaperRecord(r))) {
      const view: SocView = { values: p.values, ms: p.ms };
      const inBox = new Set(boxesOf(pages, view).map((b) => b.key));
      const left = Object.keys(p.ms).filter((k) => !inBox.has(`ms:${k}`) && !known.some((rx) => rx.test(k)));
      const { taken } = recordNotes(L, view, left);
      for (const k of left) {
        if (taken.has(k) || !telling(num(p.ms[k]?.[0]))) continue;
        const name = k.replace(FORM_TAG, '');
        dies.set(name, (dies.get(name) ?? new Set()).add(p.die));
      }
    }
    for (const [name, ds] of dies) {
      if (ds.size < minDies) continue;
      const q = qtyOfText(name);
      const lw = new Set(words(name));
      let best: Box | undefined;
      let score = 0;
      for (const b of boxes) {
        if (q && b.qty && b.qty !== q) continue;
        const bw = new Set(words(b.id));
        const common = [...lw].filter((w) => bw.has(w)).length;
        const sc = common / (lw.size + bw.size - common || 1);
        if (sc > score) [best, score] = [b, sc];
      }
      out.push({ press, name, dies: ds.size, box: best && score >= 0.2 ? best.id : '', score: Math.round(score * 100) / 100 });
    }
  }
  return out.sort((a, b) => a.press.localeCompare(b.press) || b.dies - a.dies);
}

export function calibrate(file: string, args: string[], L: SocLayouts, fs: Fs): void {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as Array<Record<string, unknown>>;
  const records = rows.map((r) => recordFromRow(r as never));
  const { suggestions, summary } = learn(L, records);
  console.log('Paper sheets against HMI photos, same die and press:\n  ' + summary.join('\n  '));
  for (const press of [...new Set(suggestions.map((s) => s.press))]) {
    const mine = suggestions.filter((s) => s.press === press);
    console.log(`\n=== ${press}`);
    const lab = mine.filter((s) => s.kind === 'label');
    if (lab.length) console.log('  PAPER LABEL → SCREEN BOX (agree/pairs, dies; * = applied with --apply)\n' + lab.map((s) => `    ${s.strong ? '*' : ' '} ${s.name}  →  ${s.box}   ${s.agree}/${s.pairs}, ${s.dies} dies`).join('\n'));
    const col = mine.filter((s) => s.kind === 'column');
    if (col.length) console.log('  PAPER COLUMN MORE OFTEN EQUAL TO ANOTHER BOX (check the sheet mapping)\n' + col.map((s) => `      ${s.name} (own box ${Math.round((s.ownRate ?? 0) * 100)}%)  ≈  ${s.box}   ${s.agree}/${s.pairs}, ${s.dies} dies`).join('\n'));
  }
  const gaps = frequentGaps(L, records);
  console.log('\nPAPER VALUES IN NO BOX, ON 3 DIES OR MORE (all paper sheets; closest box by name and quantity, check by eye):');
  for (const press of [...new Set(gaps.map((g) => g.press))]) {
    console.log(`=== ${press}`);
    for (const g of gaps.filter((x) => x.press === press).slice(0, 25)) console.log(`    ${String(g.dies).padStart(3)} dies  ${g.name}${g.box ? `   ~ ${g.box}` : '   (no box like it)'}`);
  }
  const out = args[args.indexOf('--out') + 1];
  if (args.includes('--out') && out) {
    fs.writeFileSync(out, JSON.stringify({ suggestions, gaps }, null, 1));
    console.log(`\nwritten ${out}`);
  }
  if (args.includes('--apply')) {
    const n = applySuggestions(L, suggestions);
    fs.writeFileSync('src/dal/soc-layouts.json', JSON.stringify(L, null, 1) + '\n');
    console.log(`\n${n} paper labels added to their boxes in src/dal/soc-layouts.json`);
  }
}
