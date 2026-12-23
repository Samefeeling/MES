// SharePoint data layer — the correction log (PMD_AuditLog), and the check of
// the lists' size against SharePoint's 5,000-item view threshold.
import type { AuditAction, AuditEntry, AuditFigures } from '../../core/audit';
import type { ListHealth } from '../types';
import { LISTS } from './schema';
import { SharePointSoc } from './soc';
import { getId, num, odataString, str } from './values';

const EMPTY: AuditFigures = {
  countStart: null,
  countEnd: null,
  good: null,
  reject: 0,
  operator: '',
  supervisor: '',
  timeline: '',
};

export class SharePointAudit extends SharePointSoc {
  protected auditListReady = false;

  protected async auditListExists(): Promise<boolean> {
    if (this.auditListReady) return true;
    try {
      await this.getJson(`${this.listUrl(LISTS.auditLog)}?$select=Title`);
      this.auditListReady = true;
    } catch {
      /* not there */
    }
    return this.auditListReady;
  }

  protected async ensureAuditList(): Promise<void> {
    if (await this.auditListExists()) return;
    await this.post(`${this.siteUrl}/_api/web/lists`, {
      __metadata: { type: 'SP.List' },
      Title: LISTS.auditLog,
      BaseTemplate: 100, // generic list
      Description:
        'Correction log of the PMD Operator Sheet: one row when a signed-off shift is unlocked and one when it is signed again, with the figures at that moment. Title = Unlock / Re-sign. Rows are only ever added.',
    });
    const fieldsUrl = `${this.listUrl(LISTS.auditLog)}/fields`;
    const field = (Title: string, FieldTypeKind: number) =>
      this.post(fieldsUrl, { __metadata: { type: 'SP.Field' }, Title, FieldTypeKind });
    for (const t of ['EventAt', 'MachineCode', 'ShiftId', 'JobNumber', 'Who', 'Device']) await field(t, 2);
    for (const t of ['Reason', 'Figures']) await field(t, 3);
    await this.post(
      `${fieldsUrl}/getbyinternalnameortitle('EventAt')`,
      { __metadata: { type: 'SP.Field' }, Indexed: true },
      '*',
    ).catch((e) => console.warn('[pmd] PMD_AuditLog: could not index EventAt:', e));
    console.info('[pmd] PMD_AuditLog list created (auto-provisioned)');
    this.auditListReady = true;
  }

  async addAudit(entry: AuditEntry): Promise<void> {
    await this.ensureAuditList();
    await this.post(`${this.listUrl(LISTS.auditLog)}/items`, {
      __metadata: { type: await this.itemType(LISTS.auditLog) },
      Title: entry.action,
      EventAt: entry.at,
      MachineCode: entry.machineCode,
      ShiftId: entry.shiftId,
      JobNumber: entry.jobNumber,
      Who: entry.who,
      Reason: entry.reason,
      Figures: JSON.stringify(entry.figures),
      Device: entry.device,
    });
  }

  async listAudit(filter: { from: string; to: string }): Promise<AuditEntry[]> {
    if (!(await this.auditListExists())) return []; // nothing unlocked yet
    const rows = await this.getAllItems<Record<string, unknown>>(
      LISTS.auditLog,
      '$filter=' +
        encodeURIComponent(`EventAt ge '${odataString(filter.from)}' and EventAt le '${odataString(filter.to)}'`),
    );
    return rows
      .sort((a, b) => getId(a) - getId(b))
      .map((r) => {
        let figures = EMPTY;
        try {
          figures = { ...EMPTY, ...(JSON.parse(str(r['Figures']) || '{}') as Partial<AuditFigures>) };
        } catch {
          /* the entry still says who, when and why */
        }
        return {
          at: str(r['EventAt']),
          action: str(r['Title']) as AuditAction,
          machineCode: str(r['MachineCode']),
          shiftId: str(r['ShiftId']),
          jobNumber: str(r['JobNumber']),
          who: str(r['Who']),
          reason: str(r['Reason']),
          figures,
          device: str(r['Device']),
        };
      });
  }

  /** How full the app's lists are, and whether the date column each is read
   *  by is indexed: past 5,000 items a filter on one that is not is refused. */
  async listHealth(): Promise<ListHealth[]> {
    const env = await this.getJson<{ d: { results: Array<{ Title: string; ItemCount: number }> } }>(
      `${this.siteUrl}/_api/web/lists?$select=Title,ItemCount&$top=500`,
    );
    const count = new Map(env.d.results.map((l) => [l.Title, num(l.ItemCount)]));
    const readBy: Array<[string, string]> = [
      [LISTS.production, this.F.production.date],
      [LISTS.liveStatus, this.F.production.date],
      [LISTS.rejects, this.F.rejects.date],
      [LISTS.breakdown, this.F.breakdown.date],
      [LISTS.shiftPlan, 'ShiftId'],
      [LISTS.auditLog, 'EventAt'],
    ];
    return Promise.all(
      readBy
        .filter(([title]) => count.has(title))
        .map(async ([title, column]): Promise<ListHealth> => {
          let indexed: boolean | null = null;
          try {
            const f = await this.getJson<{ d: { Indexed?: boolean } }>(
              `${this.listUrl(title)}/fields/getbyinternalnameortitle('${odataString(column)}')?$select=Indexed`,
            );
            indexed = f.d.Indexed === true;
          } catch {
            /* shown as not known */
          }
          return { title, items: count.get(title)!, column, indexed };
        }),
    );
  }
}
