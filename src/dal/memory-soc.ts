// SOC store of the memory backend: a few real dies from the SOC export
// (soc-seed.json) and the bundled press layouts. The demo planning's dies
// (DIE-3597, …) are shown with a real die's data so the operator sheet's SOC
// button has something to open in `npm run dev`.
import layouts from './soc-layouts.json';
import type {
  SocBundle,
  SocEvent,
  SocHistoryRow,
  SocInstruction,
  SocRead,
  SocReadResult,
  SocRecord,
  SocSearch,
  SocStandard,
  SocWeather,
} from '../core/soc';
import type { SocAnalysisData } from '../core/soc-calibrate';
import { dewPoint, isRetiredPress, otherPressCounts, otherRecordsOf, nextInstructionTitle, searchRecords, socClaimFree, socDieKey } from '../core/soc';
import type { SocLayouts } from '../core/soc-layout';
import { SocConflictError, type SocImportResult } from './types';
import { asReadResult } from '../core/soc/photo-snapshot';
import { socReadMatches, type SocPhotoFilter } from '../core/soc/photo-history';
import { instructionFromRow, recordFromRow, standardFromRow } from './soc-export';

/** Demo die → the real die whose SOC data it borrows. */
const DEMO_ALIAS: Record<string, string> = { '3597': '212', '689': '254', '1422': '280' };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MemorySocStore {
  private standards: SocStandard[] = [];
  private records: SocRecord[] = [];
  private instructions: SocInstruction[] = [];
  private loading: Promise<void> | null = null;
  private events: SocEvent[] = [];
  readonly history: SocHistoryRow[] = [];
  private reads: SocRead[] = [];
  private readResults = new Map<string, SocReadResult>();
  private etagN = 1;

  /** The seed holds real SOC values: loaded on first use (a chunk of its own),
   *  so a SharePoint build never carries it in the main bundle. */
  private load(): Promise<void> {
    return (this.loading ??= import('./soc-seed.json').then((m) => this.fill(m.default)));
  }

  private fill(seed: unknown): void {
    const s = seed as { PMD_SOC: Record<string, unknown>[]; PMD_SOCRecord: Record<string, unknown>[]; PMD_SpecialInstructions: Record<string, unknown>[] };
    this.standards = s.PMD_SOC.map((r) => ({ ...standardFromRow(r), id: this.etagN, etag: `"${this.etagN++}"` }));
    this.records = s.PMD_SOCRecord.map(recordFromRow);
    this.instructions = s.PMD_SpecialInstructions.map(instructionFromRow);
  }

  private real(die: string): string {
    const k = socDieKey(die);
    return DEMO_ALIAS[k] ?? k;
  }

  private relabel<T extends { die: string }>(rows: T[], die: string): T[] {
    return rows.map((r) => ({ ...clone(r), die }));
  }

  async getSocBundle(die: string, press: string, partNum = ''): Promise<SocBundle> {
    await this.load();
    const key = socDieKey(die);
    const real = this.real(die);
    const own = this.standards.filter((x) => x.die === key && x.press === press);
    const borrowed = key !== real ? this.standards.filter((x) => x.die === real && x.press === press && !x.lastEventId) : [];
    const standards = own.length ? own : borrowed.map((x) => ({ ...clone(x), die: key, title: x.title.replace(/^[^|]+/, key), id: undefined, etag: undefined }));
    const recs = this.relabel(this.records.filter((r) => r.die === real), key);
    return {
      die: key,
      press,
      partNum: partNum.trim().toUpperCase(),
      standards: clone(standards),
      records: recs.filter((r) => r.press === press).sort((a, b) => b.date.localeCompare(a.date)),
      otherPressRecords: otherPressCounts(recs, press),
      otherRecords: clone(otherRecordsOf(recs, press)),
      instructions: this.relabel(this.instructions.filter((i) => i.die === real), key),
      events: clone(this.events.filter((e) => e.die === key).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)),
    };
  }

  async searchSocRecords(s: SocSearch): Promise<SocRecord[]> {
    await this.load();
    return clone(searchRecords(this.records, s).slice(0, 200));
  }

  async getSocLayouts(): Promise<SocLayouts> {
    return clone(layouts as unknown as SocLayouts);
  }

  async saveSoc(save: { event: SocEvent; history: SocHistoryRow[]; standard: SocStandard | null }): Promise<{ standard: SocStandard | null; event: SocEvent }> {
    await this.load();
    const ev: SocEvent = { ...clone(save.event), state: 'Saving' };
    this.events.push(ev);
    this.history.push(...clone(save.history));
    let stored: SocStandard | null = null;
    if (save.standard) {
      const std = save.standard;
      if (isRetiredPress(std.press)) throw new Error(`${std.press} is retired — no standard can be saved for it.`);
      const i = this.standards.findIndex((x) => x.title === std.title);
      if (i >= 0 && std.etag !== this.standards[i].etag) {
        ev.state = 'Failed';
        throw new SocConflictError(std.title);
      }
      if (i < 0 && std.etag) {
        ev.state = 'Failed';
        throw new SocConflictError(std.title);
      }
      stored = { ...clone(std), id: i >= 0 ? this.standards[i].id : this.etagN, etag: `"${++this.etagN}"` };
      if (i >= 0) this.standards[i] = stored;
      else this.standards.push(stored);
    }
    ev.state = 'Done';
    return { standard: clone(stored), event: clone(ev) };
  }

  async getSocAnalysisData(): Promise<SocAnalysisData> {
    await this.load();
    return clone({ standards: this.standards, records: this.records, events: this.events });
  }

  async listSocEvents(f: { die?: string; press?: string; limit?: number }): Promise<SocEvent[]> {
    const die = f.die ? socDieKey(f.die) : '';
    return clone(
      this.events
        .filter((e) => (!die || e.die === die) && (!f.press || e.press === f.press))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, f.limit ?? 100),
    );
  }

  async uploadSocPhotos(read: SocRead, files: Array<{ name: string; data: Blob }>): Promise<SocRead> {
    await this.load();
    const r = { ...clone(read), photoCount: files.length, status: 'Waiting' as const };
    this.reads = this.reads.filter((x) => x.batchId !== r.batchId).concat(r);
    this.photoFiles.set(r.photosFolder, files.map((f) => ({ name: f.name, url: URL.createObjectURL(f.data) })));
    // Demo: pretend the reader answered at once with the current standard's
    // values, one of them changed, so the review page has something to show.
    const std = this.standards.find((x) => x.die === this.real(r.die) && x.press === r.press);
    if (std) {
      const fields: Record<string, string | number> = { ...std.values };
      // one value read with confidence, one the reader was unsure of
      const nums = Object.keys(fields).filter((x) => typeof fields[x] === 'number');
      const [sure, k] = nums;
      if (sure) fields[sure] = Number(fields[sure]) + 1;
      if (k) fields[k] = Number(fields[k]) + 1;
      this.readResults.set(r.batchId, {
        batchId: r.batchId,
        recordId: `MES/${r.batchId}`,
        die: r.die,
        press: r.press,
        readAt: new Date().toISOString(),
        reader: 'demo',
        record: { fields, uncertain: k ? [k] : [] },
      });
      r.status = 'Waiting';
    }
    return clone(r);
  }

  private photoFiles = new Map<string, Array<{ name: string; url: string }>>();

  async addSocPhoto(read: SocRead, file: { name: string; data: Blob }): Promise<SocRead> {
    const list = this.photoFiles.get(read.photosFolder) ?? [];
    if (!list.some((p) => p.name === file.name)) list.push({ name: file.name, url: URL.createObjectURL(file.data) });
    this.photoFiles.set(read.photosFolder, list);
    const r: SocRead = { ...clone(read), photoCount: list.length, status: 'Waiting', reviewedBy: '', reviewedAt: '', eventId: '' };
    this.reads = this.reads.filter((x) => x.batchId !== r.batchId).concat(r);
    return clone(r);
  }

  async listSocPhotos(folder: string): Promise<Array<{ name: string; url: string }>> {
    return [...(this.photoFiles.get(folder) ?? [])];
  }

  async listSocReads(f?: SocPhotoFilter): Promise<SocRead[]> {
    return clone(this.reads.filter((r) => socReadMatches(r, f)).sort((a, b) => b.takenAt.localeCompare(a.takenAt)));
  }

  async getSocReadResult(read: SocRead): Promise<SocReadResult | null> {
    return asReadResult(clone(this.readResults.get(read.batchId) ?? null), layouts as unknown as SocLayouts);
  }

  async updateSocRead(batchId: string, patch: Partial<Pick<SocRead, 'status' | 'reviewedBy' | 'reviewedAt' | 'eventId'>>): Promise<void> {
    const r = this.reads.find((x) => x.batchId === batchId);
    if (r) Object.assign(r, patch);
  }

  async claimSocRead(batchId: string, device: string): Promise<boolean> {
    const r = this.reads.find((x) => x.batchId === batchId);
    if (!r || !socClaimFree(r, device, Date.now())) return false;
    Object.assign(r, { reviewedBy: `auto:${device}`, reviewedAt: new Date().toISOString() });
    return true;
  }

  async getWeatherNow(): Promise<SocWeather | null> {
    const t = 21.5;
    const rh = 58;
    return { airTemp: t, rh, dewPoint: dewPoint(t, rh), at: new Date().toISOString(), source: 'demo' };
  }

  async importSocExport(): Promise<SocImportResult> {
    await this.load();
    return {
      standards: { created: 0, updated: 0, kept: this.standards.length },
      records: { created: 0, updated: 0, same: this.records.length },
      instructions: { created: 0, updated: 0, same: this.instructions.length },
      built: 'demo data',
      errors: [],
    };
  }

  async socStamp(die: string): Promise<string> {
    await this.load();
    const k = socDieKey(die);
    const real = this.real(die);
    return JSON.stringify([
      this.standards.filter((x) => x.die === k).map((x) => x.etag),
      this.events.filter((e) => e.die === k).length,
      this.instructions.filter((i) => i.die === real),
      this.reads.filter((r) => r.die === k).map((r) => r.status),
    ]);
  }

  async saveSocInstruction(ins: SocInstruction): Promise<SocInstruction> {
    await this.load();
    const real = this.real(ins.die);
    const own = this.instructions.filter((i) => i.die === real);
    const title = ins.title || nextInstructionTitle(socDieKey(ins.die), ins.press, own);
    const row: SocInstruction = { ...clone(ins), die: real, title, priority: ins.priority || 'INFO', source: ins.source || 'MES', date: ins.date || new Date().toISOString().slice(0, 10) };
    const at = this.instructions.findIndex((i) => i.die === real && i.title === title);
    if (at >= 0) this.instructions[at] = row;
    else this.instructions.push(row);
    return { ...clone(row), die: socDieKey(ins.die) };
  }

  async listSocInstructions(die: string): Promise<SocInstruction[]> {
    await this.load();
    const key = socDieKey(die);
    return this.relabel(this.instructions.filter((i) => i.die === this.real(die)), key);
  }
}
