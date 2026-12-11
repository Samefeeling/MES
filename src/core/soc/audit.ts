// SOC HMI regression audit — every box of every active press, through the
// production screen model (screen-model.ts: the code the SOC page runs).
//
// Expected positions are read straight from the raw template JSON here (a
// plain walk of the "@ID ..." cells and of the stage-table rule "highest
// stage on the left, stage 1 on the right"), not from the registry or the
// renderer, so the audit does not grade the code with its own answers.
//
// A box passes only when its value is drawn in the right machine, page,
// block, row and column, with the value injected, exactly once, not taken by
// a device page, not in the review queue.
import type { SocLayouts, SocView } from '../soc-layout';
import { isRetiredPress } from '../soc';
import { screenModel } from './screen-model';

export interface SocAuditFail {
  press: string;
  id: string;
  why: string;
  expected?: string;
  actual?: string;
}

export interface SocAuditPress {
  press: string;
  staticCells: number;
  stageCells: number;
  failed: number;
}

export interface SocAuditReport {
  presses: SocAuditPress[];
  staticTotal: number;
  stageTotal: number;
  failed: number;
  fails: SocAuditFail[];
  /** Presses with fewer static boxes than the baseline (cee6016). */
  coverageShort: Record<string, { baseline: number; now: number }>;
}

/** Static boxes per press at the audited baseline (commit cee6016): the denominator may not shrink. */
export const BASELINE_STATIC: Readonly<Record<string, number>> = { '1600T': 216, Batt1: 299, Batt2: 264, '550T': 160, '850T': 160, '1300T': 422, '320T': 146 };

/** Independent expectation of one box: where the raw template puts it. */
export interface SocExpectedBox {
  id: string;
  page: number;
  /** Layout block index (static) or -1 for stage boxes. */
  block: number;
  row: number;
  col: number;
  stage?: { table: number; group: string; stage: number; field: string };
}

const MEIKI_ROWS: Record<string, number> = { SPEED: 1, SPEED_MODE: 2, TIME: 3, PRESSURE: 4, PRESSURE_MODE: 5, POSITION: 6 };
const DYN_FIELD: Record<string, string> = { PRES: 'PRESSURE', SPD: 'SPEED', ENDPOS: 'POSITION', TIME: 'TIME' };

/** Every box of a press as the raw template places it. */
export function expectedBoxes(layouts: SocLayouts, press: string): SocExpectedBox[] {
  const out: SocExpectedBox[] = [];
  const pages = layouts.layouts[press]?.pages ?? [];
  pages.forEach((p, pi) =>
    p.blocks.forEach((b, bi) => {
      const raw = b as unknown as { rows?: unknown[][]; meiki?: number; id?: string; dyn?: { id?: string; pre: string; max: number; rows: string[][] } };
      if (raw.meiki) {
        const pre = raw.id!;
        for (let i = 1; i <= 5; i++) for (const f of Object.keys(MEIKI_ROWS)) out.push({ id: `${pre}.HOLD.STAGE${String(i).padStart(2, '0')}.${f}`, page: pi, block: bi, row: MEIKI_ROWS[f], col: -1, stage: { table: bi, group: 'HOLD', stage: i, field: f } });
        for (let i = 1; i <= 10; i++)
          for (const f of Object.keys(MEIKI_ROWS)) if (f !== 'TIME') out.push({ id: `${pre}.FILL.STAGE${String(i).padStart(2, '0')}.${f}`, page: pi, block: bi, row: MEIKI_ROWS[f], col: -1, stage: { table: bi, group: 'FILL', stage: i, field: f } });
        out.push({ id: `${pre}.FILL_TIME`, page: pi, block: bi, row: 3, col: -1, stage: { table: bi, group: 'FILL', stage: 0, field: 'FILL_TIME' } });
        return;
      }
      if (raw.dyn) {
        const d = raw.dyn;
        for (let i = 1; i <= d.max; i++)
          d.rows.forEach((r, ri) => out.push({ id: `${d.id}.${d.pre.toUpperCase()}.STAGE${String(i).padStart(2, '0')}.${DYN_FIELD[r[1]]}`, page: pi, block: bi, row: ri + 1, col: -1, stage: { table: bi, group: d.pre.toUpperCase(), stage: i, field: DYN_FIELD[r[1]] } }));
        return;
      }
      (raw.rows ?? []).forEach((row, ri) =>
        row.forEach((c, ci) => {
          const m = typeof c === 'string' ? /^@(\S+)\s+[=~]/.exec(c) : null;
          if (m) out.push({ id: m[1], page: pi, block: bi, row: ri, col: ci });
        }),
      );
    }),
  );
  return out;
}

/**
 * Column a lone stage value must be drawn in, from the HMI rule (highest
 * stage left, stage 1 right; Meiki: hold stages, then fill stages; first
 * column is the row label). Only that one stage holds a value, so the table
 * shows max(stage, minimum) stages.
 */
export function expectedStageColumn(e: SocExpectedBox, minHold = 1, minFill = 1, minDyn = 3): number {
  const s = e.stage!;
  if (s.group === 'HOLD' && e.id.includes('.INJ.HOLD.')) return 1 + (Math.max(s.stage, minHold) - s.stage);
  if (s.group === 'FILL') {
    const nh = minHold;
    const nf = Math.max(s.stage, minFill);
    return s.field === 'FILL_TIME' ? 1 + nh : 1 + nh + (nf - s.stage);
  }
  return 1 + (Math.max(s.stage, minDyn) - s.stage);
}

type Located = { page: number; block: number; row: number; col: number; value: string; key: string; id?: string };

/** Every value cell the screen model draws on the press's own pages. */
function located(m: ReturnType<typeof screenModel>): Located[] {
  const out: Located[] = [];
  m.shown.forEach((bl, page) =>
    bl.forEach((b, i) =>
      b.rows.forEach((r, row) =>
        r.forEach((c, col) => {
          if (c.kind === 'value') out.push({ page, block: b.bi ?? -1 - i, row, col, value: c.value, key: c.key, id: c.id });
        }),
      ),
    ),
  );
  return out;
}

function check(layouts: SocLayouts, press: string, inj: Array<{ e: SocExpectedBox; value: string }>, fails: SocAuditFail[], today: string): number {
  const dict = (layouts as { params?: Record<string, string> }).params ?? {};
  const ms: SocView['ms'] = {};
  for (const { e, value } of inj) ms[`${dict[e.id] ?? e.id} @${e.id}`] = [value];
  const m = screenModel(layouts, press, { values: {}, ms }, { today, dieZones: 0 });
  const cells = located(m);
  const devKeys = new Set(m.aux.flatMap((a) => a.blocks.flatMap((b) => b.rows.flat())).flatMap((c) => (c.kind === 'value' ? [c.key, ...(c.also ?? [])] : [])));
  const reviewKeys = new Set(m.review.map((r) => r.key));
  let bad = 0;
  for (const { e, value } of inj) {
    const key = `ms:${dict[e.id] ?? e.id} @${e.id}`;
    const hits = cells.filter((c) => c.id === e.id);
    const shownTwice = cells.filter((c) => c.value === value && c.key === key).length;
    const at = hits[0];
    const col = e.stage ? expectedStageColumn(e) : e.col;
    const why = !e.id
      ? 'box without ID'
      : !dict[e.id]
        ? 'ID missing from the parameter dictionary'
        : hits.length !== 1
          ? `drawn ${hits.length} times`
          : at.page !== e.page
            ? 'wrong page'
            : !e.stage && at.block !== e.block
              ? 'wrong block'
              : at.row !== e.row || at.col !== col
                ? 'wrong row/column'
                : at.value !== value
                  ? 'wrong value'
                  : at.key !== key
                    ? 'stored under another key'
                    : shownTwice !== 1
                      ? 'value shown more than once'
                      : devKeys.has(key)
                        ? 'taken by a device page'
                        : reviewKeys.has(key)
                          ? 'listed in the review queue'
                          : m.disposition.get(key)?.to !== 'machine'
                            ? 'not routed to the press'
                            : '';
    if (why) {
      bad++;
      fails.push({ press, id: e.id, why, expected: `P${e.page} B${e.block} R${e.row} C${col} = ${value}`, actual: at ? `P${at.page} B${at.block} R${at.row} C${at.col} = ${at.value} (${at.key})` : 'not drawn' });
    }
  }
  return bad;
}

/**
 * Test 1: one box at a time (the value read for exactly that box ID);
 * Test 2: every box of a page at once, each with its own value;
 * Test 3: every box of a page at once, all with the same value 100.
 */
export function runHmiRegression(layouts: SocLayouts, opts: { today?: string; mode?: 'single' | 'page' | 'same' } = {}): SocAuditReport {
  const today = opts.today ?? '2026-12-11';
  const mode = opts.mode ?? 'single';
  const presses: SocAuditPress[] = [];
  const fails: SocAuditFail[] = [];
  const coverageShort: SocAuditReport['coverageShort'] = {};
  for (const [press, layout] of Object.entries(layouts.layouts)) {
    if (isRetiredPress(press) || !layout.pages.length) continue;
    const all = expectedBoxes(layouts, press);
    const stat = all.filter((e) => !e.stage);
    const stage = all.filter((e) => e.stage);
    if (BASELINE_STATIC[press] !== undefined && stat.length < BASELINE_STATIC[press]) coverageShort[press] = { baseline: BASELINE_STATIC[press], now: stat.length };
    let bad = 0;
    if (mode === 'single') {
      all.forEach((e, i) => (bad += check(layouts, press, [{ e, value: `${(i % 97) + 1}.${(i % 9) + 1}` }], fails, today)));
    } else {
      // stage boxes are checked one at a time (their column depends on the stage count)
      for (const pi of new Set(stat.map((e) => e.page))) {
        const pg = stat.filter((e) => e.page === pi);
        bad += check(layouts, press, pg.map((e, i) => ({ e, value: mode === 'same' ? '100' : `${pi + 1}${String(i + 1).padStart(3, '0')}.5` })), fails, today);
      }
      stage.forEach((e) => (bad += check(layouts, press, [{ e, value: mode === 'same' ? '100' : '7.25' }], fails, today)));
    }
    presses.push({ press, staticCells: stat.length, stageCells: stage.length, failed: bad });
  }
  return {
    presses,
    staticTotal: presses.reduce((n, p) => n + p.staticCells, 0),
    stageTotal: presses.reduce((n, p) => n + p.stageCells, 0),
    failed: fails.length,
    fails,
    coverageShort,
  };
}
