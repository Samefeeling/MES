/**
 * Temporary helpers added before, remembered so the completed-orders dialog
 * can offer them as one-press choices instead of the name being typed again
 * every morning. Kept in this browser (the supervisor's PC), most recent
 * first; the dialog adds the temps already on its own orders.
 */

const STORAGE_KEY = 'assembly.recentTemps';
/** How many names are kept: enough for a pool of agency regulars. */
export const RECENT_TEMPS_MAX = 12;

/** `name` first, the rest after it without a repeat of it (case-insensitive), at most `max`. */
export function rememberTemp(list: readonly string[], name: string, max = RECENT_TEMPS_MAX): string[] {
  const clean = name.trim();
  if (!clean) return list.slice(0, max);
  const key = clean.toLowerCase();
  return [clean, ...list.filter((n) => n.trim().toLowerCase() !== key)].slice(0, max);
}

/** The names to offer: these lists in turn, each name once (case-insensitive), none of `skip`. */
export function tempChoices(lists: ReadonlyArray<readonly string[]>, skip: readonly string[] = []): string[] {
  const seen = new Set(skip.map((n) => n.trim().toLowerCase()));
  const out: string[] = [];
  for (const list of lists)
    for (const raw of list) {
      const name = raw.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push(name);
    }
  return out;
}

export function loadRecentTemps(): string[] {
  try {
    const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string' && n.trim() !== '').slice(0, RECENT_TEMPS_MAX) : [];
  } catch {
    return [];
  }
}

export function saveRecentTemp(name: string): string[] {
  const next = rememberTemp(loadRecentTemps(), name);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Only a convenience: a browser that will not store it just offers fewer names.
  }
  return next;
}
