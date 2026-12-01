/**
 * Temporary help on a confirmed completion — the `TempWorkers` column of
 * `ASSY_CompletedJobs`, written by the board's completed-orders dialog and
 * read by KPIs · Assembly.
 *
 * Free of path aliases on purpose: MES imports it from outside this app.
 */

/**
 * Somebody brought in for a peak who is not on the roster — agency or another
 * department — and the hours they spent on the order that day.
 */
export interface TempWorker {
  name: string;
  hours: number;
}

const TEMP_RE = /^(.*?)\s*\(\s*(\d+(?:\.\d+)?)\s*h?\s*\)$/i;

/** `Name (7.5); Other (4)` — readable in the list as it stands. */
export const formatTemps = (temps: readonly TempWorker[]): string =>
  temps
    .filter((t) => t.name.trim() && t.hours > 0)
    .map((t) => `${t.name.replace(/[;()]/g, ' ').replace(/\s+/g, ' ').trim()} (${Math.round(t.hours * 100) / 100})`)
    .join('; ');

/** The temps a `TempWorkers` cell holds; a name without hours is left out. */
export function parseTemps(raw: unknown): TempWorker[] {
  return String(raw ?? '')
    .split(';')
    .map((part) => TEMP_RE.exec(part.trim()))
    .filter((m): m is RegExpExecArray => !!m && !!m[1].trim() && Number(m[2]) > 0)
    .map((m) => ({ name: m[1].trim(), hours: Number(m[2]) }));
}
