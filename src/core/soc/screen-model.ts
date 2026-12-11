// The SOC screen model — the one production entry point that turns a setting
// (standard, record or photo batch) into what the SOC page draws: the press's
// own HMI pages, the device pages beside it, the notes that go with the
// special instructions, and the review queue. The UI, the audits and the
// tests all call this, so what is tested is what is drawn.
//
// Every input key gets exactly one disposition: a machine box, a device box,
// a note, excluded with a reason, or the review queue. Nothing is listed on a
// screen that the press does not have ("More on this screen", "Other" are
// gone); nothing is dropped without a record.
import type { SocEquip } from '../soc';
import type { SocAuxPage, SocBlock, SocLayout, SocLayoutPage, SocLayouts, SocRecordNote, SocView } from '../soc-layout';
import { auxPages, msKeysOf, pagesFor, recordNotes } from '../soc-layout';
import { boxesOf, renderMachinePages } from './hmi-model';
import { type SocParamRegistry, registryFor } from './parameter-registry';
import { type SocDisposition, type SocReviewItem, type SocRouted, routeView } from './routing';

export interface SocScreenModel {
  layout: SocLayout | null;
  pages: SocLayoutPage[];
  registry: SocParamRegistry;
  view: SocView;
  routed: SocRouted;
  /** Machine pages, page by page. */
  shown: SocBlock[][];
  aux: SocAuxPage[];
  notes: SocRecordNote[];
  /** Values that need a person: template maintenance or data review. Never drawn on a press screen. */
  review: SocReviewItem[];
  /** Every input key → where it went. */
  disposition: Map<string, SocDisposition>;
}

/** Device configuration columns (gate count, controller type): settings of the die's equipment, not boxes. */
const DEVICE_CONFIG = /^(VG_|DME_|Gas_Use|Gas_Stages)/;

export function screenModel(
  layouts: SocLayouts,
  press: string,
  view: SocView,
  opts: { equip?: SocEquip; today: string; dieZones?: number },
): SocScreenModel {
  const { layout, pages } = pagesFor(layouts, press);
  const registry = registryFor(layouts, press);
  const routed = routeView(registry, view, layouts);
  const shown = renderMachinePages(pages, view, { registry, boxes: boxesOf(routed), layouts });
  const aux = auxPages(layouts, press, view, opts);
  const disposition = new Map(routed.disposition);
  const review: SocReviewItem[] = [...routed.review];

  // devices: what a device page shows stays; alarm bands are fixed on the controller; the rest is reviewed
  const devShown = new Set<string>();
  for (const a of aux)
    for (const b of a.blocks)
      for (const c of b.rows.flat())
        if (c.kind === 'value' && c.value !== '') {
          for (const k of [c.key, ...(c.also ?? [])]) devShown.add(k);
          for (const k of msKeysOf(c)) devShown.add('ms:' + k);
        }
  const hidden = new Set(aux.flatMap((a) => a.hidden ?? []).map((k) => 'ms:' + k));
  for (const [k, d] of routed.disposition) {
    if (d.to !== 'device' || devShown.has(k)) continue;
    if (hidden.has(k)) disposition.set(k, { to: 'excluded', why: 'alarm band fixed on the controller, not set per die' });
    else if (!k.startsWith('ms:') && DEVICE_CONFIG.test(k)) disposition.set(k, { to: 'excluded', why: 'device configuration (count / controller type), not a box' });
    else {
      const raw = k.startsWith('ms:') ? view.ms[k.slice(3)] : undefined;
      const value = raw ? (raw[0] ?? '') : String(view.values[k] ?? '');
      if (value === '' && raw) {
        disposition.set(k, { to: 'excluded', why: 'empty reading' });
        continue;
      }
      review.push({ key: k, value, unit: raw?.[1] ?? '', reason: 'device-unmapped', detail: 'read off a device beside the press; no box on the device page yet' });
      disposition.set(k, { to: 'review', reason: 'device-unmapped' });
    }
  }
  // a conflict stays in its box (marked) and is reviewed
  for (const bl of shown)
    for (const b of bl)
      for (const c of b.rows.flat())
        if (c.kind === 'value' && c.conflict) review.push({ key: c.key, value: c.value, unit: c.unit, reason: 'conflict', candidates: c.id ? [c.id] : [], detail: c.conflict.join(' / ') });

  // notes go with the special instructions; header dates and counters are dropped (recorded as such)
  const noteKeys = [...routed.disposition].filter(([k, d]) => d.to === 'note' && k.startsWith('ms:')).map(([k]) => k.slice(3));
  const { notes, taken } = recordNotes(layouts, view, noteKeys);
  for (const k of noteKeys) {
    if (!taken.has(k)) continue;
    if (!notes.some((n) => n.key === k)) disposition.set('ms:' + k, { to: 'excluded', why: 'header metadata (dates, counters)' });
  }
  for (const [k, d] of routed.disposition) {
    if (d.to !== 'note' || k.startsWith('ms:') || !/^Cool_/.test(k)) continue;
    notes.push({ cat: 'Setup', text: `Tool cooling › ${k.slice(5).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}: ${String(view.values[k])}`, key: k });
  }
  return { layout, pages, registry, view, routed, shown, aux, notes, review, disposition };
}
