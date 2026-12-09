// The SOC export files (PMDSOC/Export, written by the SOC skill's
// sp_export.py) and the SOC list rows share one shape: a flat row whose keys
// are the PMD_SOC column names. This turns such rows into the SOC domain
// objects and back. The SharePoint layer creates its lists with exactly
// these column names (see DEFAULT_FIELDS.soc* in sharepoint/schema.ts), so
// the same functions read a list item and an export row.
import type {
  SocEquip,
  SocEvent,
  SocFlags,
  SocInstruction,
  SocMs,
  SocRead,
  SocRecord,
  SocStandard,
  SocStatus,
  SocValue,
} from '../core/soc';
import { normMs, parseSocTitle } from '../core/soc';

/** Every value column of PMD_SOC (the SOC skill's references/columns.txt,
 *  less the descriptive ones kept as standard fields). */
export const SOC_VALUE_COLUMNS: readonly string[] = (
  'ItemNumbers,PressUnit,SpeedUnit,Cycle_s,Weight_g,Material,Colour,' +
  'Inj1_PRES,Inj1_SPD,Inj1_TIME,Inj1_ENDPOS,Inj2_PRES,Inj2_SPD,Inj2_TIME,Inj2_ENDPOS,Inj3_PRES,Inj3_SPD,Inj3_TIME,Inj3_ENDPOS,' +
  'Inj4_PRES,Inj4_SPD,Inj4_TIME,Inj4_ENDPOS,Inj5_PRES,Inj5_SPD,Inj5_TIME,Inj5_ENDPOS,Inj6_PRES,Inj6_SPD,Inj6_TIME,Inj6_ENDPOS,' +
  'Inj7_PRES,Inj7_SPD,Inj7_TIME,Inj7_ENDPOS,Hold1_PRES,Hold1_SPD,Hold1_TIME,Hold1_ENDPOS,Hold2_PRES,Hold2_SPD,Hold2_TIME,Hold2_ENDPOS,' +
  'Hold3_PRES,Hold3_SPD,Hold3_TIME,Hold3_ENDPOS,Hold4_PRES,Hold4_SPD,Hold4_TIME,Hold4_ENDPOS,VP_Pos,Cooling,' +
  'Charge1_PRES,Charge1_SPD,Charge1_EndPos,Charge2_PRES,Charge2_SPD,Charge2_EndPos,Charge3_PRES,Charge3_SPD,Charge3_EndPos,' +
  'BackPres1,BackPres2,BackPres3,Suckback,' +
  'Core1_In_PRES,Core1_In_SPD,Core1_In_TIME,Core1_In_COUNT,Core1_In_POS,Core1_Out_PRES,Core1_Out_SPD,Core1_Out_TIME,Core1_Out_COUNT,Core1_Out_POS,' +
  'Core2_In_PRES,Core2_In_SPD,Core2_In_TIME,Core2_In_COUNT,Core2_In_POS,Core2_Out_PRES,Core2_Out_SPD,Core2_Out_TIME,Core2_Out_COUNT,Core2_Out_POS,' +
  'EjectorSet,EjectorCount,Ejec1FWD_PRES,Ejec1FWD_SPD,Ejec1FWD_DELAY,Ejec1FWD_TIME,Ejec1FWD_POS,Ejec2FWD_PRES,Ejec2FWD_SPD,Ejec2FWD_DELAY,Ejec2FWD_TIME,Ejec2FWD_POS,' +
  'EjecBwd_PRES,EjecBwd_SPD,EjecBwd_DELAY,EjecBwd_TIME,EjecBwd_POS,AirDelay,AirTime,' +
  'ClsHiSpd1_PRES,ClsHiSpd1_SPD,ClsHiSpd1_ENDPOS,ClsHiSpd2_PRES,ClsHiSpd2_SPD,ClsHiSpd2_ENDPOS,MoldProt_PRES,MoldProt_SPD,MoldProt_ENDPOS,ClsHiPres_PRES,ClsHiPres_SPD,' +
  'StartSlow_PRES,StartSlow_SPD,StartSlow_ENDPOS,HiSpd2nd_PRES,HiSpd2nd_SPD,HiSpd2nd_ENDPOS,HiSpd3rd_PRES,HiSpd3rd_SPD,HiSpd3rd_ENDPOS,' +
  'EndSlow_PRES,EndSlow_SPD,EndSlow_ENDPOS,FastSlow_PRES,FastSlow_SPD,FastSlow_ENDPOS,ClampForce,' +
  'Temp_Nozzle,Temp_Zone1,Temp_Zone2,Temp_Zone3,Temp_Zone4,Temp_Zone5,Temp_Zone6,Temp_Zone7,Temp_Zone8,Temp_Zone9,NozzleExt1,NozzleExt2,NozzleExt3,' +
  'Cool_FixedHalf,Cool_MovingHalf,Cool_Core,HR_Zone1,HR_Zone2,HR_Zone3,HR_Zone4,HR_Zone5,HR_Zone6,HR_Zone7,HR_Zone8,' +
  'Gas_Use,Gas_Delay,Gas_T1,Gas_P1,Gas_T2,Gas_P2,Gas_T3,Gas_P3,Gas_T4,Gas_P4,SpecialInstruction,MachineSpecific'
).split(',');

/** PMD_SOC columns that describe the standard rather than hold a value. */
export const SOC_STANDARD_META: readonly string[] = [
  'Title', 'ToolNum', 'Machine', 'Variant', 'PartNum', 'Product', 'Status', 'Revision', 'SheetDate', 'SetBy',
  'VerifiedBy', 'VerifiedDate', 'SourceDoc', 'SourceType', 'BasisRecord', 'ValuesJson', 'MSJson', 'EquipJson',
  'ToConfirm', 'Notes', 'LastEventId', 'FromPress',
];

type Row = Record<string, unknown>;

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const n = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

function json<T>(v: unknown, dflt: T): T {
  if (typeof v !== 'string' || !v.trim()) return dflt;
  try {
    const out = JSON.parse(v) as T & { _truncated?: boolean };
    return out ?? dflt;
  } catch {
    return dflt;
  }
}

function asStatus(v: unknown, title: string): SocStatus {
  const t = s(v);
  if (t === 'Approved' || t === 'Provisional' || t === 'Superseded') return t;
  return parseSocTitle(title) ? 'Provisional' : 'Legacy';
}

/** A PMD_SOC row (list item or export row) → a standard. Rows made before the
 *  app (no Die|Press|… title) come back as Legacy. */
export function standardFromRow(r: Row): SocStandard {
  const title = s(r.Title);
  const parsed = parseSocTitle(title);
  let values = json<Record<string, SocValue>>(r.ValuesJson, {});
  if (!Object.keys(values).length) {
    values = {};
    for (const c of SOC_VALUE_COLUMNS) {
      const v = r[c];
      if (v !== null && v !== undefined && v !== '') values[c] = typeof v === 'number' ? v : s(v);
    }
  }
  return {
    id: n(r.Id ?? r.ID) ?? undefined,
    etag: s((r.__metadata as { etag?: string } | undefined)?.etag) || undefined,
    title,
    die: s(r.ToolNum) || parsed?.die || '',
    press: s(r.Machine) || parsed?.press || '',
    partNum: s(r.PartNum) || parsed?.partNum || '',
    status: asStatus(r.Status, title),
    revision: n(r.Revision) ?? 0,
    product: s(r.Product),
    values,
    ms: normMs(json<SocMs>(r.MSJson, {})),
    equip: json<SocEquip>(r.EquipJson, {}),
    basisRecord: s(r.BasisRecord),
    sheetDate: s(r.SheetDate).slice(0, 10),
    setBy: s(r.SetBy),
    verifiedBy: s(r.VerifiedBy),
    verifiedDate: s(r.VerifiedDate).slice(0, 10),
    toConfirm: s(r.ToConfirm),
    notes: s(r.Notes),
    lastEventId: s(r.LastEventId),
    ...(s(r.FromPress) ? { fromPress: s(r.FromPress) } : {}),
  };
}

const MAXTXT = 60000;
const cut = (t: string, max = 255): string => (t.length > max ? t.slice(0, max) : t);

/** A standard → the PMD_SOC row to write. `valueColumns` = the value columns
 *  the list really has (each value is also written there, for Power BI);
 *  ValuesJson always carries all of them. */
export function standardToRow(std: SocStandard, valueColumns: ReadonlySet<string>): Row {
  const row: Row = {
    Title: std.title,
    ToolNum: std.die,
    Machine: std.press,
    Variant: std.partNum ? 'PART' : 'BASE',
    PartNum: std.partNum,
    Product: cut(std.product),
    Status: std.status === 'Legacy' ? 'Provisional' : std.status,
    Revision: std.revision,
    SheetDate: std.sheetDate,
    SetBy: cut(std.setBy),
    VerifiedBy: cut(std.verifiedBy),
    VerifiedDate: std.verifiedDate,
    BasisRecord: cut(std.basisRecord),
    ValuesJson: cut(JSON.stringify(std.values), MAXTXT),
    MSJson: cut(JSON.stringify(std.ms), MAXTXT),
    EquipJson: cut(JSON.stringify(std.equip), MAXTXT),
    ToConfirm: cut(std.toConfirm, MAXTXT),
    Notes: cut(std.notes, MAXTXT),
    LastEventId: std.lastEventId,
    FromPress: std.fromPress ?? '',
  };
  for (const [k, v] of Object.entries(std.values)) {
    if (!valueColumns.has(k)) continue;
    row[k] = typeof v === 'number' ? String(v) : cut(String(v));
  }
  return row;
}

export function recordFromRow(r: Row): SocRecord {
  return {
    recordId: s(r.RecordId) || s(r.Title),
    die: s(r.Die),
    press: s(r.Press),
    retired: r.Retired === true || s(r.Retired).toLowerCase() === 'true' || s(r.Retired) === '1',
    date: s(r.Date).slice(0, 10),
    kind: s(r.Kind),
    setBy: s(r.SetBy),
    product: s(r.Product),
    material: s(r.Material),
    sourceLink: s(r.SourceLink),
    template: s(r.Template),
    values: json<Record<string, SocValue>>(r.ValuesJson, {}),
    units: json<Record<string, string>>(r.UnitsJson, {}),
    ms: normMs(json<SocMs>(r.MSJson, {})),
    flags: json<SocFlags>(r.FlagsJson, {}),
    notes: s(r.Notes),
  };
}

/** The columns of a record row, as written (export rows already have them). */
export const SOC_RECORD_COLUMNS: readonly string[] = [
  'Title', 'RecordId', 'Die', 'Press', 'Retired', 'Date', 'Kind', 'SetBy', 'Product', 'Material', 'SourceLink',
  'Template', 'ValuesJson', 'UnitsJson', 'MSJson', 'FlagsJson', 'Notes',
];

export function instructionFromRow(r: Row): SocInstruction {
  return {
    title: s(r.Title),
    die: s(r.Die),
    press: s(r.Press),
    partNum: s(r.PartNum),
    priority: s(r.Priority) || 'INFO',
    category: s(r.Category),
    instruction: s(r.Instruction),
    source: s(r.Source),
    date: s(r.Date).slice(0, 10),
    active: !(r.Active === false || s(r.Active).toLowerCase() === 'false' || s(r.Active) === '0'),
  };
}

export const SOC_INSTRUCTION_COLUMNS: readonly string[] = [
  'Title', 'Die', 'Press', 'PartNum', 'Priority', 'Category', 'Instruction', 'Source', 'Date', 'Active',
];

/** PMD_SOCEvent columns: number columns, then text. */
export const SOC_EVENT_NUMBERS: readonly string[] = [
  'RevFrom', 'RevTo', 'AirTemp', 'RH', 'DewPoint', 'TowerWaterTemp', 'ChillerWaterTemp', 'MBPct', 'RegrindPct',
  'DryerTemp', 'DryerTime', 'CycleActual', 'WeightActual', 'ScrapQty', 'ChangeoverMin',
];
export const SOC_EVENT_TEXT: readonly string[] = [
  'EventType', 'Die', 'Press', 'PartNum', 'JobNumber', 'Product', 'SOCTitle', 'Shift', 'ShiftId', 'Crew', 'SetBy',
  'Supervisor', 'SPUser', 'At', 'ReasonCode', 'SourceRecord', 'Material', 'MaterialLot', 'FirstOff', 'State',
  'NeedsApproval', 'PhotosFolder',
];
export const SOC_EVENT_NOTES: readonly string[] = ['Reason', 'Note', 'Defects', 'ChangesJson', 'SnapshotJson'];

export function eventToRow(e: SocEvent): Row {
  return {
    Title: e.id,
    // Not "Type": every SharePoint list already has a read-only field of
    // that display name (the item icon), and writing it fails the save.
    EventType: e.type,
    Die: e.die,
    Press: e.press,
    PartNum: e.partNum,
    JobNumber: e.jobNumber,
    Product: cut(e.product),
    SOCTitle: e.socTitle,
    RevFrom: e.revFrom,
    RevTo: e.revTo,
    Shift: e.shift,
    ShiftId: e.shiftId,
    Crew: cut(e.crew),
    SetBy: cut(e.setBy),
    Supervisor: cut(e.supervisor),
    SPUser: cut(e.spUser),
    At: e.at,
    ReasonCode: e.reasonCode,
    Reason: cut(e.reason, MAXTXT),
    Note: cut(e.note, MAXTXT),
    SourceRecord: cut(e.sourceRecord),
    AirTemp: e.airTemp,
    RH: e.rh,
    DewPoint: e.dewPoint,
    TowerWaterTemp: e.towerWaterTemp,
    ChillerWaterTemp: e.chillerWaterTemp,
    Material: cut(e.material),
    MaterialLot: cut(e.materialLot),
    MBPct: e.mbPct,
    RegrindPct: e.regrindPct,
    DryerTemp: e.dryerTemp,
    DryerTime: e.dryerTime,
    CycleActual: e.cycleActual,
    WeightActual: e.weightActual,
    FirstOff: e.firstOff,
    Defects: cut(e.defects, MAXTXT),
    ScrapQty: e.scrapQty,
    ChangeoverMin: e.changeoverMin,
    PhotosFolder: cut(e.photosFolder),
    ChangesJson: cut(JSON.stringify(e.changes), MAXTXT),
    SnapshotJson: e.snapshot ? JSON.stringify(e.snapshot).slice(0, MAXTXT) : '',
    State: e.state,
    NeedsApproval: e.needsApproval ? 'Yes' : '',
  };
}

export function eventFromRow(r: Row): SocEvent {
  const shift = s(r.Shift);
  return {
    id: s(r.Title),
    type: (s(r.EventType) || s(r.Type) || 'Adjust') as SocEvent['type'],
    die: s(r.Die),
    press: s(r.Press),
    partNum: s(r.PartNum),
    jobNumber: s(r.JobNumber),
    product: s(r.Product),
    socTitle: s(r.SOCTitle),
    revFrom: n(r.RevFrom),
    revTo: n(r.RevTo),
    shift: (shift === 'Day' || shift === 'Afternoon' || shift === 'Night' ? shift : '') as SocEvent['shift'],
    shiftId: s(r.ShiftId),
    crew: s(r.Crew),
    setBy: s(r.SetBy),
    supervisor: s(r.Supervisor),
    spUser: s(r.SPUser),
    at: s(r.At),
    reasonCode: s(r.ReasonCode),
    reason: s(r.Reason),
    note: s(r.Note),
    sourceRecord: s(r.SourceRecord),
    airTemp: n(r.AirTemp),
    rh: n(r.RH),
    dewPoint: n(r.DewPoint),
    towerWaterTemp: n(r.TowerWaterTemp),
    chillerWaterTemp: n(r.ChillerWaterTemp),
    material: s(r.Material),
    materialLot: s(r.MaterialLot),
    mbPct: n(r.MBPct),
    regrindPct: n(r.RegrindPct),
    dryerTemp: n(r.DryerTemp),
    dryerTime: n(r.DryerTime),
    cycleActual: n(r.CycleActual),
    weightActual: n(r.WeightActual),
    firstOff: (s(r.FirstOff) === 'Pass' || s(r.FirstOff) === 'Fail' ? s(r.FirstOff) : '') as SocEvent['firstOff'],
    defects: s(r.Defects),
    scrapQty: n(r.ScrapQty),
    changeoverMin: n(r.ChangeoverMin),
    photosFolder: s(r.PhotosFolder),
    changes: json(r.ChangesJson, []),
    snapshot: json(r.SnapshotJson, null),
    state: (s(r.State) || 'Done') as SocEvent['state'],
    needsApproval: s(r.NeedsApproval) === 'Yes',
  };
}

export const SOC_READ_TEXT: readonly string[] = [
  'BatchId', 'Die', 'Press', 'PartNum', 'JobNumber', 'Setter', 'Shift', 'TakenAt', 'PhotosFolder', 'Status',
  'ReviewedBy', 'ReviewedAt', 'EventId', 'Source',
];

export function readToRow(r: SocRead): Row {
  return {
    Title: r.batchId,
    BatchId: r.batchId,
    Die: r.die,
    Press: r.press,
    PartNum: r.partNum,
    JobNumber: r.jobNumber,
    Setter: cut(r.setter),
    Shift: r.shift,
    TakenAt: r.takenAt,
    PhotosFolder: cut(r.photosFolder),
    PhotoCount: r.photoCount,
    Status: r.status,
    ReviewedBy: cut(r.reviewedBy),
    ReviewedAt: r.reviewedAt,
    EventId: r.eventId,
    Source: r.source ?? 'soc',
  };
}

export function readFromRow(r: Row): SocRead {
  const st = s(r.Status);
  return {
    id: n(r.Id ?? r.ID) ?? undefined,
    batchId: s(r.BatchId) || s(r.Title),
    die: s(r.Die),
    press: s(r.Press),
    partNum: s(r.PartNum),
    jobNumber: s(r.JobNumber),
    setter: s(r.Setter),
    shift: s(r.Shift),
    takenAt: s(r.TakenAt),
    photosFolder: s(r.PhotosFolder),
    photoCount: n(r.PhotoCount) ?? 0,
    status: (['Waiting', 'Read', 'Accepted', 'Rejected'].includes(st) ? st : 'Waiting') as SocRead['status'],
    reviewedBy: s(r.ReviewedBy),
    reviewedAt: s(r.ReviewedAt),
    eventId: s(r.EventId),
    source: s(r.Source) === 'operator' ? 'operator' : s(r.Source) === 'manual' ? 'manual' : 'soc',
  };
}

/** job.json written beside a photo batch — what intake.py reads. */
export function jobJson(r: SocRead): string {
  return JSON.stringify(
    {
      schema: 1,
      batchId: r.batchId,
      die: r.die,
      press: r.press,
      partNum: r.partNum,
      jobNumber: r.jobNumber,
      setter: r.setter,
      shift: r.shift,
      takenAt: r.takenAt,
      photos: r.photoCount,
      source: r.source ?? 'soc',
    },
    null,
    1,
  );
}

/** May an import replace this stored standard? Only one nobody has touched
 *  in the app: never approved, never saved through an event. */
export function importMayReplace(stored: SocStandard): boolean {
  return stored.status === 'Provisional' && !stored.lastEventId && stored.revision <= 1;
}
