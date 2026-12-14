// SharePoint data layer — the SOC module: standards (PMD_SOC), events,
// history, records, special instructions and photo batches, plus the PMDSOC
// folder (photos, read.json, the export). Every list is created, and every
// missing column added, the first time it is used. See docs/SOC.md.
import type { SocAnalysisData } from '../../core/soc-calibrate';
import { LISTS, SOC_COLUMNS, type SocColumn } from './schema';
import { fetchThroughThrottle, toServerRelativePath } from './http';
import { odataString } from './values';
import { SharePointRecords } from './records';
import { SocConflictError, type SocImportResult, type SocPhotoFolder, type SocReadFilter } from '../types';
import { socReadMatches } from '../../core/soc/photo-history';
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
} from '../../core/soc';
import { isRetiredPress, otherPressCounts, otherRecordsOf, nextInstructionTitle, searchRecords, socClaimFree, socDieKey } from '../../core/soc';
import { withBundled, type SocLayouts } from '../../core/soc-layout';
import bundledLayouts from '../soc-layouts.json';
import { asReadResult, isReadV2 } from '../../core/soc/photo-snapshot';
import {
  SOC_VALUE_COLUMNS,
  eventFromRow,
  eventToRow,
  importMayReplace,
  instructionFromRow,
  jobJson,
  readFromRow,
  readToRow,
  recordFromRow,
  standardFromRow,
  standardToRow,
} from '../soc-export';
import { weatherNow } from '../weather';

type SocList = keyof typeof SOC_COLUMNS;
type Row = Record<string, unknown>;

/** The rows of the SOC export files (PMDSOC/Export), read as they are. */
interface SocExportRows {
  built: string;
  standards: Row[];
  records: Row[];
  instructions: Row[];
}

/** Rows of the lists first, then export rows whose Title no list row has. */
function mergeByTitle(listRows: Row[], exportRows: Row[]): Row[] {
  const have = new Set(listRows.map((r) => String(r.Title ?? '')));
  return listRows.concat(exportRows.filter((r) => !have.has(String(r.Title ?? ''))));
}

/** Records are read-only copies of the export (only the import writes them):
 *  the export row wins, so a record corrected in the office is not hidden by
 *  the copy an earlier import left in the list. */
function mergeExportFirst(listRows: Row[], exportRows: Row[]): Row[] {
  if (!exportRows.length) return listRows;
  const have = new Set(exportRows.map((r) => String(r.Title ?? '')));
  return exportRows.concat(listRows.filter((r) => !have.has(String(r.Title ?? ''))));
}

const dieOf = (v: unknown): string => socDieKey(v === null || v === undefined ? '' : String(v));

const DESCRIPTIONS: Record<SocList, string> = {
  socStandard: 'SOC standards: one row per Die|Press|BASE or Die|Press|PartNum (MES SOC module).',
  socEvent: 'SOC events: every save, note, approval, AI reading and import, with order, shift and weather.',
  socHistory: 'SOC history: one row per changed value (EventId links the event).',
  socRecord: 'SOC records: every digitised SOC sheet / SOC-T file (650T kept, Retired = Yes). Read-only.',
  socRead: 'SOC photo batches waiting for / done with the reading (PMDSOC/Photos).',
  socInstruction: 'Special instructions per die (and press / part).',
};

export class SharePointSoc extends SharePointRecords {
  /** Per list: the columns it has, once it has been made ready. */
  protected socLists = new Map<SocList, Promise<Set<string>>>();

  /** The export files, kept for the session; manifest.json is checked again
   *  every few minutes and the files are read again when its `built` changed. */
  private socExport: { checkedAt: number; value: SocExportRows | null; problem: string } | null = null;
  private socExportLoading: Promise<{ value: SocExportRows | null; problem: string }> | null = null;

  /**
   * The SOC export (PMDSOC/Export: PMD_SOC.json, PMD_SOCRecord.json,
   * PMD_SpecialInstructions.json), read straight from the folder. The SOC page
   * shows these rows without an import; the lists hold what the MES saves and
   * win over an export row of the same Title.
   */
  /** Drop the cached export so the next read takes every file again, whatever
   *  manifest.json says (the SOC page's Refresh button). */
  refreshSocData(): void {
    this.socExport = null;
  }

  protected readSocExport(): Promise<{ value: SocExportRows | null; problem: string }> {
    if (!this.socFolderPath) {
      return Promise.resolve({ value: null, problem: 'The SOC folder (PMDSOC) is not configured — set VITE_SOC_FOLDER_PATH or VITE_PLANNING_CSV_PATH.' });
    }
    const hit = this.socExport;
    if (hit && Date.now() - hit.checkedAt < 5 * 60_000) return Promise.resolve(hit);
    return (this.socExportLoading ??= this.loadSocExport(hit?.value ?? null).finally(() => {
      this.socExportLoading = null;
    }));
  }

  private async loadSocExport(prev: SocExportRows | null): Promise<{ value: SocExportRows | null; problem: string }> {
    const dir = `${this.socFolderPath}/Export`;
    const file = async <T>(name: string): Promise<T> => JSON.parse(await this.readSiteFile(`${dir}/${name}`, `SOC export ${name}`)) as T;
    let out: { checkedAt: number; value: SocExportRows | null; problem: string };
    try {
      const manifest = await file<{ schema?: number; built?: string }>('manifest.json');
      const built = String(manifest.built ?? '');
      if (prev && prev.built === built) {
        out = { checkedAt: Date.now(), value: prev, problem: '' };
      } else {
        const [standards, records, instructions] = await Promise.all([
          file<Row[]>('PMD_SOC.json'),
          file<Row[]>('PMD_SOCRecord.json'),
          file<Row[]>('PMD_SpecialInstructions.json'),
        ]);
        const arr = (x: unknown): Row[] => (Array.isArray(x) ? (x as Row[]) : []);
        out = { checkedAt: Date.now(), value: { built, standards: arr(standards), records: arr(records), instructions: arr(instructions) }, problem: '' };
        console.info(`[pmd] SOC export ${built}: ${out.value!.standards.length} standards, ${out.value!.records.length} records, ${out.value!.instructions.length} instructions`);
      }
    } catch (e) {
      const problem = `SOC export not readable in ${dir}: ${(e as Error).message}`;
      console.warn('[pmd]', problem);
      out = { checkedAt: Date.now(), value: prev, problem: prev ? '' : problem };
    }
    this.socExport = out;
    return out;
  }

  /** Make a SOC list ready: create it when missing, add missing columns.
   *  Resolves to the internal names of the columns a write may set: a
   *  read-only field (SharePoint's own "Type" icon field, a calculated column)
   *  or a column known only by its display name would fail the whole write. */
  protected ensureSocList(key: SocList): Promise<Set<string>> {
    const hit = this.socLists.get(key);
    if (hit) return hit;
    const p = this.provisionSocList(key).catch((e) => {
      this.socLists.delete(key);
      throw e;
    });
    this.socLists.set(key, p);
    return p;
  }

  /** `names`: every title and internal name (does the column exist?);
   *  `writable`: internal names of the fields that are not read-only. */
  private async readFieldNames(list: string): Promise<{ names: Set<string>; writable: Set<string> } | null> {
    try {
      const env = await this.getJson<{ d: { results: Array<{ Title: string; InternalName: string; ReadOnlyField?: boolean }> } }>(
        `${this.listUrl(list)}/fields?$filter=Hidden eq false&$select=Title,InternalName,ReadOnlyField`,
      );
      const fields = env.d.results;
      return {
        names: new Set(fields.flatMap((f) => [f.Title, f.InternalName])),
        writable: new Set(fields.filter((f) => !f.ReadOnlyField).map((f) => f.InternalName)),
      };
    } catch {
      return null;
    }
  }

  private async provisionSocList(key: SocList): Promise<Set<string>> {
    const list = LISTS[key];
    let fields = await this.readFieldNames(list);
    if (!fields) {
      if (!this.canWriteHook()) throw new Error(`${list} does not exist yet — open the SOC page on an iPad or as supervisor once to create it.`);
      await this.post(`${this.siteUrl}/_api/web/lists`, {
        __metadata: { type: 'SP.List' },
        Title: list,
        BaseTemplate: 100,
        Description: DESCRIPTIONS[key],
      });
      console.info(`[pmd] ${list} list created (auto-provisioned)`);
      fields = (await this.readFieldNames(list)) ?? { names: new Set(['Title']), writable: new Set(['Title']) };
    }
    const { names, writable } = fields;
    const missing = SOC_COLUMNS[key].filter((c) => !names.has(c.name));
    if (missing.length && this.canWriteHook()) {
      for (const c of missing) await this.addSocColumn(list, c, names, writable);
    }
    const unwritable = SOC_COLUMNS[key].filter((c) => names.has(c.name) && !writable.has(c.name));
    if (unwritable.length) {
      console.warn(
        `[pmd] ${list}: ${unwritable.map((c) => c.name).join(', ')} read-only or named differently in SharePoint — not saved there`,
      );
    }
    return writable;
  }

  private async addSocColumn(list: string, c: SocColumn, names: Set<string>, writable: Set<string>): Promise<void> {
    const fieldsUrl = `${this.listUrl(list)}/fields`;
    try {
      await this.post(fieldsUrl, { __metadata: { type: 'SP.Field' }, Title: c.name, FieldTypeKind: c.kind });
      names.add(c.name);
      writable.add(c.name);
      if (c.indexed) {
        await this.post(
          `${fieldsUrl}/getbyinternalnameortitle('${c.name}')`,
          { __metadata: { type: 'SP.Field' }, Indexed: true },
          '*',
        ).catch((e) => console.warn(`[pmd] ${list}: could not index ${c.name}:`, e));
      }
    } catch (e) {
      const again = await this.readFieldNames(list);
      if (again?.names.has(c.name)) {
        again.names.forEach((x) => names.add(x));
        again.writable.forEach((x) => writable.add(x));
        return;
      }
      console.warn(`[pmd] ${list}: could not add column ${c.name} — its values are not saved there`, e);
    }
  }

  /** Only the columns a write may set (a value for a missing or read-only
   *  one would fail the whole write). */
  private fit(row: Row, present: Set<string>): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(row)) {
      if (k === 'Title' || present.has(k)) out[k] = v;
    }
    return out;
  }

  private async socItems(key: SocList, filter = ''): Promise<Row[]> {
    await this.ensureSocList(key).catch(() => undefined);
    try {
      return await this.getAllItems<Row>(LISTS[key], filter ? `$filter=${encodeURIComponent(filter)}` : '');
    } catch (e) {
      if (/→ 404$/.test((e as Error).message)) return [];
      throw e;
    }
  }

  private async createSocItem(key: SocList, row: Row): Promise<Row> {
    const present = await this.ensureSocList(key);
    const list = LISTS[key];
    const res = await this.post(`${this.listUrl(list)}/items`, {
      __metadata: { type: await this.itemType(list) },
      ...this.fit(row, present),
    });
    const j = (await res.json().catch(() => ({}))) as { d?: Row };
    return j.d ?? {};
  }

  private async updateSocItem(key: SocList, id: number, row: Row, etag = '*'): Promise<string> {
    const present = await this.ensureSocList(key);
    const list = LISTS[key];
    const res = await this.post(
      `${this.listUrl(list)}/items(${id})`,
      { __metadata: { type: await this.itemType(list) }, ...this.fit(row, present) },
      etag,
    );
    return res.headers?.get?.('ETag') ?? '';
  }

  // ---- reads -------------------------------------------------------------

  async getSocBundle(die: string, press: string, partNum = ''): Promise<SocBundle> {
    const key = socDieKey(die);
    const q = odataString(key);
    const [stdList, recList, insList, evRows, exp] = await Promise.all([
      this.socItems('socStandard', `ToolNum eq '${q}'`),
      this.socItems('socRecord', `Die eq '${q}'`),
      this.socItems('socInstruction', `Die eq '${q}'`),
      this.socItems('socEvent', `Die eq '${q}'`),
      this.readSocExport(),
    ]);
    const x = exp.value;
    const stdRows = mergeByTitle(
      stdList,
      (x?.standards ?? []).filter((r) => dieOf(r.ToolNum ?? String(r.Title ?? '').split('|')[0]) === key),
    );
    const recRows = mergeExportFirst(recList, (x?.records ?? []).filter((r) => dieOf(r.Die) === key));
    const insRows = mergeByTitle(insList, (x?.instructions ?? []).filter((r) => dieOf(r.Die) === key));
    const records = recRows.map(recordFromRow);
    return {
      die: key,
      press,
      partNum: partNum.trim().toUpperCase(),
      standards: stdRows.map(standardFromRow).filter((s) => s.press === press),
      records: records.filter((r) => r.press === press).sort((a, b) => b.date.localeCompare(a.date)),
      otherPressRecords: otherPressCounts(records, press),
      otherRecords: otherRecordsOf(records, press),
      instructions: insRows.map(instructionFromRow),
      events: evRows.map(eventFromRow).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50),
      ...(exp.problem ? { exportProblem: exp.problem } : {}),
      ...(exp.value?.built ? { exportBuilt: exp.value.built } : {}),
    };
  }

  async searchSocRecords(s: SocSearch): Promise<SocRecord[]> {
    // ~700 rows: read them all (columns that matter for the list) and search
    // here — SharePoint's own text search is not reliable on these fields.
    const words = s.q.trim().split(/\s+/);
    const die = words.length === 1 && /^\d+[A-Za-z]?$/.test(words[0]) ? socDieKey(words[0]) : '';
    const [listRows, exp] = await Promise.all([
      this.socItems('socRecord', die ? `Die eq '${odataString(die)}'` : ''),
      this.readSocExport(),
    ]);
    const fromExport = (exp.value?.records ?? []).filter((r) => !die || dieOf(r.Die) === die);
    return searchRecords(mergeExportFirst(listRows, fromExport).map(recordFromRow), s).slice(0, 200);
  }

  async listSocInstructions(die: string): Promise<SocInstruction[]> {
    const key = socDieKey(die);
    const [listRows, exp] = await Promise.all([
      this.socItems('socInstruction', `Die eq '${odataString(key)}'`),
      this.readSocExport(),
    ]);
    return mergeByTitle(listRows, (exp.value?.instructions ?? []).filter((r) => dieOf(r.Die) === key)).map(instructionFromRow);
  }

  async getSocAnalysisData(): Promise<SocAnalysisData> {
    const [stdList, recList, evRows, exp] = await Promise.all([
      this.socItems('socStandard', ''),
      this.socItems('socRecord', ''),
      this.socItems('socEvent', ''),
      this.readSocExport(),
    ]);
    return {
      standards: mergeByTitle(stdList, exp.value?.standards ?? []).map(standardFromRow),
      records: mergeExportFirst(recList, exp.value?.records ?? []).map(recordFromRow),
      events: evRows.map(eventFromRow),
    };
  }

  async listSocEvents(f: { die?: string; press?: string; limit?: number }): Promise<SocEvent[]> {
    const parts: string[] = [];
    if (f.die) parts.push(`Die eq '${odataString(socDieKey(f.die))}'`);
    if (f.press) parts.push(`Press eq '${odataString(f.press)}'`);
    const rows = await this.socItems('socEvent', parts.join(' and '));
    return rows.map(eventFromRow).sort((a, b) => b.at.localeCompare(a.at)).slice(0, f.limit ?? 100);
  }

  async getSocLayouts(): Promise<SocLayouts> {
    if (this.socFolderPath) {
      try {
        const txt = await this.fetchSiteFile(`${this.socFolderPath}/Export/layouts.json`, 'SOC layouts');
        const j = JSON.parse(txt) as SocLayouts;
        if (j && j.layouts && j.sheet) return withBundled(j, bundledLayouts as unknown as SocLayouts);
      } catch {
        /* not exported yet — the bundled copy */
      }
    }
    return bundledLayouts as unknown as SocLayouts;
  }

  async getWeatherNow(): Promise<SocWeather | null> {
    return weatherNow();
  }

  // ---- save --------------------------------------------------------------

  async saveSoc(save: { event: SocEvent; history: SocHistoryRow[]; standard: SocStandard | null }): Promise<{
    standard: SocStandard | null;
    event: SocEvent;
  }> {
    if (save.standard && isRetiredPress(save.standard.press)) {
      throw new Error(`${save.standard.press} is retired — no standard can be saved for it.`);
    }
    const ev: SocEvent = { ...save.event, state: save.standard ? 'Saving' : 'Done' };
    const created = await this.createSocItem('socEvent', eventToRow(ev));
    const evId = Number(created.Id ?? created.ID);
    for (const h of save.history) {
      const num = (v: string): number | null => (v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
      await this.createSocItem('socHistory', {
        Title: h.socTitle.slice(0, 255),
        EventId: h.eventId,
        ToolNum: h.die,
        Machine: h.press,
        Variant: h.scope,
        PartNum: h.partNum,
        ColumnName: h.field.slice(0, 255),
        OldValue: h.oldValue.slice(0, 255),
        NewValue: h.newValue.slice(0, 255),
        Unit: h.unit.slice(0, 255),
        OldNumber: num(h.oldValue),
        NewNumber: num(h.newValue),
        ChangedAt: h.changedAt,
        ChangedBy: h.changedBy.slice(0, 255),
        Reason: h.reason.slice(0, 255),
        Revision: h.revision,
        JobNumber: h.jobNumber.slice(0, 255),
      });
    }
    let stored: SocStandard | null = null;
    if (save.standard) {
      const std = save.standard;
      const present = await this.ensureSocList('socStandard');
      const valueCols = new Set(SOC_VALUE_COLUMNS.filter((c) => present.has(c)));
      const row = standardToRow(std, valueCols);
      try {
        if (std.id) {
          const etag = await this.updateSocItem('socStandard', std.id, row, std.etag || '*');
          stored = { ...std, etag: etag || undefined };
          if (!etag) stored = await this.readStandard(std.title, std);
        } else {
          // A first save: refuse when another device stored the same title
          // meanwhile (two iPads making the same part standard).
          const exists = await this.socItems('socStandard', `Title eq '${odataString(std.title)}'`);
          if (exists.length) throw new SocConflictError(std.title);
          const d = await this.createSocItem('socStandard', row);
          stored = { ...std, id: Number(d.Id ?? d.ID), etag: (d.__metadata as { etag?: string } | undefined)?.etag };
        }
      } catch (e) {
        if (Number.isFinite(evId)) await this.updateSocItem('socEvent', evId, { State: 'Failed' }).catch(() => undefined);
        if (e instanceof SocConflictError) throw e;
        if (/POST 412/.test((e as Error).message)) throw new SocConflictError(std.title);
        throw e;
      }
      if (Number.isFinite(evId)) await this.updateSocItem('socEvent', evId, { State: 'Done' });
      ev.state = 'Done';
    }
    return { standard: stored, event: ev };
  }

  private async readStandard(title: string, fallback: SocStandard): Promise<SocStandard> {
    const rows = await this.socItems('socStandard', `Title eq '${odataString(title)}'`);
    return rows[0] ? standardFromRow(rows[0]) : fallback;
  }

  // ---- photos ------------------------------------------------------------

  private encPath(p: string): string {
    return toServerRelativePath(p)
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/')
      .replace(/'/g, "''");
  }

  /** Make every folder of `rel` (relative to PMDSOC) exist. */
  private async ensureSocFolder(rel: string): Promise<string> {
    if (!this.socFolderPath) throw new Error('The SOC folder (PMDSOC) is not configured — set VITE_SOC_FOLDER_PATH or VITE_PLANNING_CSV_PATH.');
    let path = toServerRelativePath(this.socFolderPath);
    for (const seg of rel.split('/').filter(Boolean)) {
      path += '/' + seg;
      await this.post(`${this.siteUrl}/_api/web/folders`, { __metadata: { type: 'SP.Folder' }, ServerRelativeUrl: path }).catch(
        (e) => {
          // An existing folder answers OK on most tenants; anything else is
          // left to the upload to report.
          console.debug('[pmd] folder', path, (e as Error).message);
        },
      );
    }
    return path;
  }

  private async uploadFile(folder: string, name: string, data: Blob | string): Promise<void> {
    this.writesStarted++;
    const digest = await this.getDigest();
    const url = `${this.siteUrl}/_api/web/GetFolderByServerRelativeUrl('${this.encPath(folder)}')/Files/add(url='${encodeURIComponent(name).replace(/'/g, "''")}',overwrite=true)`;
    const res = await fetchThroughThrottle(url, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json;odata=verbose', 'X-RequestDigest': digest },
      body: data,
    });
    if (!res.ok) throw new Error(`Upload of ${name} failed (${res.status})`);
  }

  async uploadSocPhotos(read: SocRead, files: Array<{ name: string; data: Blob }>): Promise<SocRead> {
    const folder = await this.ensureSocFolder(read.photosFolder);
    for (const f of files) await this.uploadFile(folder, f.name, f.data);
    const r: SocRead = { ...read, photoCount: files.length, status: 'Waiting' };
    // job.json last: the reader takes a batch only once it is there, so it
    // never starts on half the photos.
    await this.uploadFile(folder, 'job.json', new Blob([jobJson(r)], { type: 'application/json' }));
    await this.upsertSocRead(r);
    return r;
  }

  private async upsertSocRead(r: SocRead): Promise<void> {
    const rows = await this.socItems('socRead', `BatchId eq '${odataString(r.batchId)}'`);
    const id = Number(rows[0]?.Id ?? rows[0]?.ID);
    if (Number.isFinite(id)) await this.updateSocItem('socRead', id, readToRow(r));
    else await this.createSocItem('socRead', readToRow(r));
  }

  async addSocPhoto(read: SocRead, file: { name: string; data: Blob }): Promise<SocRead> {
    const folder = await this.ensureSocFolder(read.photosFolder);
    await this.uploadFile(folder, file.name, file.data);
    const photos = await this.listSocPhotos(read.photosFolder).catch(() => []);
    const r: SocRead = { ...read, photoCount: Math.max(photos.length, 1), status: 'Waiting', reviewedBy: '', reviewedAt: '', eventId: '' };
    await this.uploadFile(folder, 'job.json', new Blob([jobJson(r)], { type: 'application/json' }));
    await this.upsertSocRead(r);
    return r;
  }

  socFolderUrl(folder: string): string {
    if (!this.socFolderPath) return '';
    const path = `${toServerRelativePath(this.socFolderPath)}/${folder}`.replace(/\/+$/, '');
    let origin = '';
    try {
      origin = new URL(this.siteUrl).origin;
    } catch {
      return '';
    }
    return origin + path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  }

  async listSocPhotos(folder: string): Promise<Array<{ name: string; url: string }>> {
    if (!this.socFolderPath) return [];
    const path = `${toServerRelativePath(this.socFolderPath)}/${folder}`;
    try {
      const env = await this.getJson<{ d: { results: Array<{ Name: string; ServerRelativeUrl: string }> } }>(
        `${this.siteUrl}/_api/web/GetFolderByServerRelativeUrl('${this.encPath(path)}')/Files?$select=Name,ServerRelativeUrl`,
      );
      return env.d.results
        .filter((f) => /\.(jpe?g|png|heic|webp)$/i.test(f.Name))
        .map((f) => ({ name: f.Name, url: f.ServerRelativeUrl }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return []; // no folder yet
    }
  }

  async listSocReads(f?: SocReadFilter): Promise<SocRead[]> {
    const parts: string[] = [];
    if (f?.die) parts.push(`Die eq '${odataString(socDieKey(f.die))}'`);
    if (f?.press) parts.push(`Press eq '${odataString(f.press)}'`);
    if (f?.partNum) parts.push(`PartNum eq '${odataString(f.partNum)}'`);
    if (f?.jobNumber) parts.push(`JobNumber eq '${odataString(f.jobNumber)}'`);
    if (f?.status?.length) parts.push('(' + f.status.map((s) => `Status eq '${s}'`).join(' or ') + ')');
    let rows: Row[];
    try {
      rows = await this.socItems('socRead', parts.join(' and '));
    } catch (e) {
      // Press / PartNum / JobNumber are not indexed: past the list view
      // threshold SharePoint refuses the filter, so read the list and filter here.
      if (!(f?.press || f?.partNum || f?.jobNumber)) throw e;
      rows = await this.socItems('socRead');
    }
    return rows
      .map(readFromRow)
      .filter((r) => socReadMatches(r, f))
      .sort((a, b) => b.takenAt.localeCompare(a.takenAt));
  }

  async listSocPhotoFolders(die: string): Promise<SocPhotoFolder[]> {
    const key = socDieKey(die).replace(/["*:<>?/\\|#%&~{}]/g, '').trim();
    if (!this.socFolderPath || !key) return [];
    const path = `${toServerRelativePath(this.socFolderPath)}/Photos/${key}`;
    try {
      const env = await this.getJson<{
        d: { results: Array<{ Name: string; Folders?: { results?: Array<{ Name: string; ItemCount?: number }> } }> };
      }>(
        `${this.siteUrl}/_api/web/GetFolderByServerRelativeUrl('${this.encPath(path)}')/Folders?$select=Name,Folders/Name,Folders/ItemCount&$expand=Folders`,
      );
      const out: SocPhotoFolder[] = [];
      for (const press of env.d.results) {
        if (press.Name === 'Forms') continue;
        for (const batch of press.Folders?.results ?? []) {
          out.push({
            folder: `Photos/${key}/${press.Name}/${batch.Name}`,
            die: key,
            press: press.Name,
            name: batch.Name,
            files: typeof batch.ItemCount === 'number' ? batch.ItemCount : null,
          });
        }
      }
      return out;
    } catch {
      return []; // no folder for the die yet
    }
  }

  async getSocReadResult(read: SocRead): Promise<SocReadResult | null> {
    if (!this.socFolderPath) return null;
    try {
      const txt = await this.readSiteFile(`${this.socFolderPath}/${read.photosFolder}/read.json`, 'SOC reading');
      const raw = JSON.parse(txt.replace(/^\uFEFF/, '')) as unknown;
      // read.json v2 (soc-sheet-digitizer-v2) names every box by ID; the
      // dictionary labels come from the same layouts the page draws.
      return asReadResult(raw, isReadV2(raw) ? await this.getSocLayouts().catch(() => null) : null);
    } catch {
      return null;
    }
  }

  async updateSocRead(batchId: string, patch: Partial<Pick<SocRead, 'status' | 'reviewedBy' | 'reviewedAt' | 'eventId'>>): Promise<void> {
    const rows = await this.socItems('socRead', `BatchId eq '${odataString(batchId)}'`);
    const id = Number(rows[0]?.Id ?? rows[0]?.ID);
    if (!Number.isFinite(id)) return;
    const row: Row = {};
    if (patch.status) row.Status = patch.status;
    if (patch.reviewedBy !== undefined) row.ReviewedBy = patch.reviewedBy;
    if (patch.reviewedAt !== undefined) row.ReviewedAt = patch.reviewedAt;
    if (patch.eventId !== undefined) row.EventId = patch.eventId;
    await this.updateSocItem('socRead', id, row);
  }

  async claimSocRead(batchId: string, device: string): Promise<boolean> {
    const rows = await this.socItems('socRead', `BatchId eq '${odataString(batchId)}'`);
    const row = rows[0];
    const id = Number(row?.Id ?? row?.ID);
    if (!row || !Number.isFinite(id) || !socClaimFree(readFromRow(row), device, Date.now())) return false;
    const etag = (row.__metadata as { etag?: string } | undefined)?.etag;
    if (!etag) return false; // without the row's version two devices could both win
    try {
      await this.updateSocItem('socRead', id, { ReviewedBy: `auto:${device}`, ReviewedAt: new Date().toISOString() }, etag);
      return true;
    } catch (e) {
      if (/412/.test((e as Error).message)) return false; // another device claimed it first
      throw e;
    }
  }

  async socStamp(die: string): Promise<string> {
    const q = odataString(socDieKey(die));
    const newest = async (key: SocList, col: string): Promise<string> => {
      const url = `${this.listUrl(LISTS[key])}/items?$select=Modified&$orderby=Modified desc&$top=1&$filter=${encodeURIComponent(`${col} eq '${q}'`)}`;
      try {
        const env = await this.getJson<{ d: { results: Array<{ Modified?: string }> } }>(url);
        return env.d.results[0]?.Modified ?? '';
      } catch {
        return '';
      }
    };
    const parts = await Promise.all([
      newest('socStandard', 'ToolNum'),
      newest('socRecord', 'Die'),
      newest('socEvent', 'Die'),
      newest('socInstruction', 'Die'),
      newest('socRead', 'Die'),
      this.readSocExport().then((e) => e.value?.built ?? ''),
    ]);
    return parts.join('|');
  }

  async saveSocInstruction(ins: SocInstruction): Promise<SocInstruction> {
    const die = socDieKey(ins.die);
    const title = ins.title || nextInstructionTitle(die, ins.press, await this.listSocInstructions(die));
    const row: Row = {
      Title: title,
      Die: die,
      Press: ins.press,
      PartNum: ins.partNum,
      Priority: ins.priority || 'INFO',
      Category: ins.category,
      Instruction: ins.instruction,
      Source: ins.source || 'MES',
      Date: ins.date || new Date().toISOString().slice(0, 10),
      Active: ins.active,
    };
    const [hit] = await this.socItems('socInstruction', `Title eq '${odataString(title)}'`);
    const id = Number(hit?.Id ?? hit?.ID ?? 0);
    if (id) await this.updateSocItem('socInstruction', id, row);
    else await this.createSocItem('socInstruction', row);
    return instructionFromRow(row);
  }

  // ---- import ------------------------------------------------------------

  async importSocExport(onProgress?: (done: number, total: number, what: string) => void): Promise<SocImportResult> {
    if (!this.socFolderPath) throw new Error('The SOC folder (PMDSOC) is not configured.');
    const read = async <T>(name: string): Promise<T> =>
      JSON.parse(await this.readSiteFile(`${this.socFolderPath}/Export/${name}`, `SOC export ${name}`)) as T;
    const manifest = await read<{ schema: number; built: string; counts: Record<string, number> }>('manifest.json');
    if (manifest.schema !== 1) throw new Error(`SOC export schema ${manifest.schema} is newer than this app understands.`);
    const socRows = await read<Row[]>('PMD_SOC.json');
    const recRows = await read<Row[]>('PMD_SOCRecord.json');
    const insRows = await read<Row[]>('PMD_SpecialInstructions.json');
    const total = socRows.length + recRows.length + insRows.length;
    let done = 0;
    const tick = (what: string): void => {
      done++;
      if (onProgress && (done % 10 === 0 || done === total)) onProgress(done, total, what);
    };
    const result: SocImportResult = {
      standards: { created: 0, updated: 0, kept: 0 },
      records: { created: 0, updated: 0, same: 0 },
      instructions: { created: 0, updated: 0, same: 0 },
      built: manifest.built,
      errors: [],
    };
    const byTitle = (rows: Row[]): Map<string, Row> => new Map(rows.map((r) => [String(r.Title ?? ''), r]));

    // Standards: create missing; replace only rows nobody has touched in the app.
    const present = await this.ensureSocList('socStandard');
    const valueCols = new Set(SOC_VALUE_COLUMNS.filter((c) => present.has(c)));
    const stored = byTitle(await this.socItems('socStandard'));
    for (const r of socRows) {
      const title = String(r.Title);
      try {
        const incoming = standardFromRow(r);
        if (isRetiredPress(incoming.press)) continue;
        const cur = stored.get(title);
        if (!cur) {
          await this.createSocItem('socStandard', standardToRow(incoming, valueCols));
          result.standards.created++;
        } else if (importMayReplace(standardFromRow(cur))) {
          await this.updateSocItem('socStandard', Number(cur.Id ?? cur.ID), standardToRow(incoming, valueCols));
          result.standards.updated++;
        } else result.standards.kept++;
      } catch (e) {
        result.errors.push(`${title}: ${(e as Error).message}`);
      }
      tick('standards');
    }

    // Records and instructions: create missing, update changed.
    const sync = async (key: 'socRecord' | 'socInstruction', rows: Row[], bucket: { created: number; updated: number; same: number }): Promise<void> => {
      const cols = await this.ensureSocList(key);
      const have = byTitle(await this.socItems(key));
      for (const r of rows) {
        const title = String(r.Title);
        try {
          const cur = have.get(title);
          if (!cur) {
            await this.createSocItem(key, r);
            bucket.created++;
          } else if (Object.keys(r).some((k) => k !== 'Title' && cols.has(k) && String(cur[k] ?? '') !== String(r[k] ?? ''))) {
            await this.updateSocItem(key, Number(cur.Id ?? cur.ID), r);
            bucket.updated++;
          } else bucket.same++;
        } catch (e) {
          result.errors.push(`${title}: ${(e as Error).message}`);
        }
        tick(key === 'socRecord' ? 'records' : 'instructions');
      }
    };
    await sync('socRecord', recRows, result.records);
    await sync('socInstruction', insRows, result.instructions);
    return result;
  }
}
