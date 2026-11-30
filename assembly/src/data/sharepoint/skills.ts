/**
 * What people write in `ASSY_Operator.Skills` → the lines it qualifies them
 * for, in the order written. The board reads a person's lane from the first
 * (when the supervisor has not put them on one), and KPIs · Assembly reads
 * the same column the same way, so both name the same line for a person.
 *
 * Relative imports only: MES imports this file straight from the board's
 * source and does not resolve the board's `@/` alias.
 */

import { LINES, type LineKey } from '../../domain/assembly';

const norm = (s: string): string => s.replace(/[\s_.-]+/g, '').toLowerCase();

/** What people write in the Skills column → the line it qualifies them for. */
const SKILL_TO_LINE: [RegExp, LineKey][] = [
  // Cutting before upholstery: "cutsew" starts with neither prefix of the
  // other, but the intent is worth being explicit about.
  [/^(?:upl)?(?:cut(?:ting)?(?:\/|&|and)?sew(?:ing)?|cutting|sewing|cut)$/, 'UPL_CUT_SEW'],
  [/^(?:upl)?(?:smartsofties?|softies?|sotie)(?:\(sss\))?$/, 'UPL_SOFTIE'],
  [/^(?:upl)?(?:glue|gluing)$/, 'UPL_GLUING'],
  // "UPL" / "Upholstery" used to name one lane covering three benches. It now
  // means Gluing, the bench that kept the bulk of that work. Nobody is put on
  // the SSS bench by a word: that one is named, or it is not held.
  [/^(upl|uph|upholster)/, 'UPL_GLUING'],
  [/^(tbp)/, 'TBP'],
  [/^(table|tbl)/, 'TABLE'],
  [/^(assy|asm|assembl|finalassembl|sofa|chair)/, 'ASSY'],
  [/^(general|factory)/, 'FACTORY_GENERAL'],
  [/^(pmd|mould|mold)$/, 'PMD'],
];

/** The parts of a Skills cell: a multi-choice column is an array, a text one a delimited string. */
export const skillParts = (raw: unknown): string[] => {
  if (raw && typeof raw === 'object' && 'results' in raw) return skillParts(raw.results);
  return Array.isArray(raw) ? raw.flatMap(skillParts) : String(raw ?? '').split(/[,;|+\n]+/);
};

export function readSkills(raw: unknown): LineKey[] {
  const out: LineKey[] = [];
  for (const part of skillParts(raw)) {
    const key = norm(part);
    if (!key) continue;
    const exact = LINES.find(line => norm(line.key) === key || norm(line.name) === key);
    if (exact) { if (!out.includes(exact.key)) out.push(exact.key); continue; }
    const aliases: Record<string, LineKey> = { 'cut/sewing': 'UPL_CUT_SEW', cutsewing: 'UPL_CUT_SEW', cutting: 'UPL_CUT_SEW', sewing: 'UPL_CUT_SEW', 'cut&sew': 'UPL_CUT_SEW', gluing: 'UPL_GLUING', softie: 'UPL_SOFTIE', sss: 'UPL_SOFTIE', stool: 'ASSY', seats: 'ASSY' };
    if (aliases[key]) { if (!out.includes(aliases[key])) out.push(aliases[key]); continue; }
    const hit = SKILL_TO_LINE.find(([re]) => re.test(key));
    if (hit && !out.includes(hit[1])) out.push(hit[1]);
  }
  return out;
}

