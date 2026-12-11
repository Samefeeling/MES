// SOC parameter dictionary and the reading templates of the photo reader
// (skill soc-sheet-digitizer-v2), built from the layouts file. Used by
// scripts/soc-dictionary.ts and the contract tests.
import { createHash } from 'node:crypto';
import type { SocLayouts } from '../src/core/soc-layout';
import { registryFor } from '../src/core/soc/parameter-registry';

export type Entry = { id: string; machine: string; templateVersion: string; page: string; block: number; row: number; col: number; stage?: string; unit: string; label: string; cols: string[]; patterns: string[] };

export function dictionaryOf(L: SocLayouts): { fingerprint: string; entries: Entry[] } {
  const entries: Entry[] = [];
  for (const press of Object.keys(L.layouts)) {
    const reg = registryFor(L, press);
    if (reg.ns !== 'machine') continue;
    for (const p of reg.params)
      entries.push({
        id: p.id, machine: press, templateVersion: L.layouts[press].template?.version ?? '', page: p.pageId, block: p.block, row: p.row, col: p.col,
        ...(p.stage ? { stage: `${p.stage.group}:${p.stage.stage}:${p.stage.field}` } : {}), unit: p.unit, label: p.label, cols: p.cols, patterns: p.patterns,
      });
  }
  entries.sort((a, b) => a.id.localeCompare(b.id));
  const fingerprint = createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0, 16);
  return { fingerprint, entries };
}

type GridCell = { text: string } | { box: string; unit: string } | { span: true } | null;

/** The reading template of the skill: what the reader needs to read box by box. */
export function skillTemplates(L: SocLayouts, fingerprint: string) {
  const machines: Record<string, unknown> = {};
  for (const press of Object.keys(L.layouts)) {
    const lay = L.layouts[press];
    const reg = registryFor(L, press);
    const t = lay.template;
    const mode = /paper/.test(t?.version ?? '') || !lay.pages.length ? 'paper' : isRetired(press, L) ? 'retired' : 'hmi';
    machines[press] = {
      name: L.machines?.[press]?.name ?? press,
      mode,
      templateVersion: t?.version ?? '',
      status: t?.status ?? '',
      verified: t?.verified ?? false,
      screenResolution: t?.screenResolution ?? null,
      pages: lay.pages.map((p, pi) => {
        const boxes = reg.params.filter((x) => x.page === pi);
        return {
          pageId: boxes[0]?.pageId ?? pageKey(p.tab ?? p.title ?? String(pi)),
          tab: p.tab ?? '',
          title: p.title ?? '',
          navOrder: pi + 1,
          blocks: p.blocks.map((b, bi) => ({
            title: b.t ?? '',
            kind: b.meiki ? 'stage-table (Meiki hold + fill)' : b.dyn ? 'stage-table (LS stages, last = End)' : b.ms ? 'list (not drawn)' : 'grid',
            grid: (b.rows ?? []).map((row) => row.map((c): GridCell => gridCell(c))),
            boxes: boxes.filter((x) => x.block === bi).map((x) => ({
              id: x.id, row: x.row, col: x.col, label: x.label, unit: x.unit, cols: x.cols,
              ...(x.stage ? { stage: x.stage } : {}),
            })),
          })),
        };
      }),
    };
  }
  return { schema: 'soc-hmi-templates/1', source: 'src/dal/soc-layouts.json', fingerprint, machines, devices: DEVICE_IDS };
}

/**
 * Devices beside a press (src/core/soc-layout.ts auxId): their pages are built
 * from the press's equipment, so they have no fixed template yet. The reader
 * may write these IDs; a reading the MES cannot place on a device page of
 * that press goes to its review queue (kept, never dropped).
 */
export const DEVICE_IDS = {
  DME: { pattern: '^AUX\\.DME\\.ZONE\\d{2}$', example: 'AUX.DME.ZONE01', note: 'DME hot-runner zone set point, zone number as on the controller' },
  VG: { pattern: '^AUX\\.VG\\.GATE\\d{2}\\.(DELAY|OPEN)$', example: 'AUX.VG.GATE01.DELAY', note: 'external valve-gate controller (not the press\'s own VALVE GATE page)' },
  HEAT: { pattern: '^AUX\\.HEAT\\.NOZZLE\\d{2}$', example: 'AUX.HEAT.NOZZLE01', note: 'external nozzle heater; the MES places it only when the press has the nozzle-heater page' },
  ROBOT: { pattern: '^AUX\\.ROBOT\\.[A-Z0-9_]+$', example: 'AUX.ROBOT.PROGRAM', note: 'robot cell; item name in capitals as on the robot page' },
  GAS: { pattern: null, example: null, note: 'gas / Air mould controller: no device box IDs yet — mark the photo unknown (device: gas) for review' },
} as const;

function gridCell(c: unknown): GridCell {
  if (c === null || c === undefined || c === '') return null;
  if (typeof c !== 'string') return { text: JSON.stringify(c) };
  if (c === '<') return { span: true };
  const m = /^@(\S+)\s/.exec(c);
  if (m) {
    const u = /\|([^|]*)$/.exec(c);
    return { box: m[1], unit: u ? u[1] : '' };
  }
  if (/^[=~]/.test(c)) return { box: '(no ID)', unit: '' };
  return { text: c.replace(/^#/, '') };
}

function pageKey(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function isRetired(press: string, L: SocLayouts): boolean {
  return /retired/i.test(L.layouts[press].template?.status ?? '');
}

