/**
 * The KPI pages' explanation paragraphs, folded behind a ▶ line.
 *
 * Read once, they are a screen of text on every visit; folded, they are one
 * line that opens on a click. Each fold remembers whether it was left open —
 * in memory, so the page's own re-renders (every click on these pages draws
 * the page again) do not close it, and in the browser's storage, so it stays
 * as it was left next time. Storage may be unavailable (a private window);
 * then a fold simply opens closed.
 */

const PREFIX = 'mes.kpiFold.';
const open = new Map<string, boolean>();

function isOpen(key: string): boolean {
  const held = open.get(key);
  if (held !== undefined) return held;
  try {
    return localStorage.getItem(PREFIX + key) === '1';
  } catch {
    return false;
  }
}

/**
 * `body` inside a fold: a `<details>` whose summary is `title`. `cls` is the
 * class the paragraph carried before (`kpi-note`, `kpi-chart-note`), so it
 * keeps its type and spacing.
 */
export function foldNote(key: string, title: string, body: string, cls = 'kpi-note'): string {
  rememberFolds();
  return `<details class="${cls} kpi-fold" data-fold="${key}"${isOpen(key) ? ' open' : ''}><summary>${title}</summary><div class="kpi-fold-body">${body}</div></details>`;
}

let listening = false;

/** Remember each fold's state when it is opened or closed; once per page load. */
export function rememberFolds(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  // `toggle` does not bubble: caught on the way down instead.
  document.addEventListener(
    'toggle',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLDetailsElement) || !el.dataset.fold) return;
      open.set(el.dataset.fold, el.open);
      try {
        localStorage.setItem(PREFIX + el.dataset.fold, el.open ? '1' : '0');
      } catch {
        /* the in-memory state still holds for this visit */
      }
    },
    true,
  );
}
