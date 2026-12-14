/**
 * Reading `ASSY_Planning` and `ASSY_CompletedJobs` for the completed-orders
 * dialog, and writing a confirmation into `ASSY_CompletedJobs` — see
 * `engine/assembly/completionRecord` for the row.
 *
 * The completion columns are added to the list the first time a supervisor's
 * screen needs them, the way the Waybill list gains its planner columns:
 * nobody has to edit the list by hand before the dialog works.
 */

import type { Completion } from '@/engine/assembly/completedJobs';
import {
  COMPLETION_COLUMN_SPEC,
  ESSENTIAL_COLUMNS,
  readStoredDay,
  recordFor,
  storedFromRow,
  type StoredDay,
} from '@/engine/assembly/completionRecord';
import { ok, err, type Result } from '@/lib/result';
import type { SharePointConfig } from './site';
import { clearSessionSchemaCache, sessionListFields } from './session';
import { resolveField, type ListField } from './fieldMap';
import { createColumns } from './waybill.list';
import {
  createListItem,
  fetchListItemsWithIds,
  fetchRowsWhere,
  updateListItem,
  type ListItem,
} from './lists.write';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Add whichever completion columns the list lacks, and say which columns it
 * has. Session only; a Graph list is made by hand and answers `null`.
 */
export async function ensureCompletionColumns(
  cfg: SharePointConfig,
  list: string,
): Promise<Result<ListField[] | null, string>> {
  if (cfg.authMode !== 'session') return ok(null);
  try {
    let schema = await sessionListFields(cfg, list);
    const missing = COMPLETION_COLUMN_SPEC.filter((c) => !resolveField(schema, c.name));
    if (missing.length) {
      const added = await createColumns(cfg, list, missing);
      clearSessionSchemaCache();
      if (added.errors.length) return err(`${list}: columns not added — ${added.errors.join('; ')}`);
      schema = await sessionListFields(cfg, list);
    }
    return ok(schema);
  } catch (e) {
    return err(`${list}: columns not read — ${message(e)}`);
  }
}

/**
 * The fields the list can take: everything when its columns are unknown,
 * else the essentials and whatever else it has. A column a copy of the list
 * happens to lack costs that one figure, not the whole confirmation.
 */
export function fieldsFor(fields: Record<string, unknown>, schema: ListField[] | null): Record<string, unknown> {
  if (!schema) return fields;
  const essential = new Set<string>(ESSENTIAL_COLUMNS);
  const writable = (name: string): boolean => {
    try {
      const f = resolveField(schema, name);
      return Boolean(f && !f.ReadOnlyField);
    } catch {
      return false;
    }
  };
  return Object.fromEntries(Object.entries(fields).filter(([k]) => essential.has(k) || writable(k)));
}

/** Each order's rows in one list, asked of the list now. */
export async function storedDaysFor(
  cfg: SharePointConfig,
  list: string,
  jobs: readonly string[],
): Promise<Result<Map<string, StoredDay[]>, string>> {
  const out = new Map<string, StoredDay[]>();
  const wanted = new Set(jobs);
  const keep = (items: readonly ListItem[]) => {
    for (const item of items) {
      const job = String(item.fields.Title ?? '').trim();
      if (!wanted.has(job)) continue;
      const rows = out.get(job) ?? [];
      rows.push(readStoredDay(item));
      out.set(job, rows);
    }
  };
  // A few orders asked at once: the dialog reads a week of orders (the
  // window and the unconfirmed ones before it), one request each.
  const queue = [...wanted];
  let whole = false;
  let failure: string | null = null;
  const reader = async (): Promise<void> => {
    while (queue.length && !whole && failure === null) {
      const job = queue.shift()!;
      const asked = await fetchRowsWhere(cfg, list, 'Title', job);
      if (asked === null) {
        whole = true;
        return;
      }
      if (!asked.ok) {
        failure = asked.error.message;
        return;
      }
      keep(asked.value);
    }
  };
  await Promise.all(Array.from({ length: Math.min(STORED_DAY_READERS, queue.length) }, reader));
  if (failure !== null) return err(failure);
  if (whole) {
    // This transport cannot ask by column: read the list once instead.
    const all = await fetchListItemsWithIds(cfg, list);
    if (!all.ok) return err(all.error.message);
    out.clear();
    keep(all.value);
  }
  return ok(out);
}

/** Orders asked about at the same time by `storedDaysFor`. */
const STORED_DAY_READERS = 4;

/**
 * Write one confirmation: over the row already holding it, or a new row.
 *
 * One row per order per day (RecordKey `Job|YYYY-MM-DD`). The row this
 * screen knows of may be out of date — read before another screen, or this
 * one, wrote it — so before creating, the list is asked again for the
 * order's rows, and a row already holding the day is written over. A create
 * the list refuses (RecordKey set to enforce unique values) is answered the
 * same way. Two rows remain possible only for two creates within the same
 * instant, and only on a list without that unique RecordKey.
 */
export async function writeCompletion(
  cfg: SharePointConfig,
  list: string,
  completion: Completion,
  row: StoredDay | null,
  fields: Record<string, unknown>,
): Promise<Result<StoredDay, string>> {
  const update = async (target: StoredDay): Promise<Result<StoredDay, string>> => {
    // No version check: this row is the confirmation's alone, and the newest
    // confirmation of it is the one that stands.
    const res = await updateListItem(cfg, list, target.id, fields);
    return res.ok ? ok(storedFromRow(target.id, fields)) : err(`${completion.jobNum}: ${res.error.message}`);
  };
  if (row) {
    const res = await update(row);
    if (res.ok) return res;
    // The row this screen held may be gone (a duplicate deleted by hand):
    // write into the one the list holds now, if it is another.
    const now = await storedDaysFor(cfg, list, [completion.jobNum]);
    const current = now.ok ? recordFor(now.value.get(completion.jobNum) ?? [], completion) : null;
    return current && current.id !== row.id ? update(current) : res;
  }
  const now = await storedDaysFor(cfg, list, [completion.jobNum]);
  const existing = now.ok ? recordFor(now.value.get(completion.jobNum) ?? [], completion) : null;
  if (existing) return update(existing);
  const created = await createListItem(cfg, list, fields);
  if (created.ok) return ok(storedFromRow(created.value, fields));
  const again = await storedDaysFor(cfg, list, [completion.jobNum]);
  const appeared = again.ok ? recordFor(again.value.get(completion.jobNum) ?? [], completion) : null;
  if (appeared) return update(appeared);
  return err(`${completion.jobNum}: ${created.error.message}`);
}
