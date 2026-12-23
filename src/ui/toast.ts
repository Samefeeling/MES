export type ToastKind = 'ok' | 'err' | 'warn' | '';

// Messages stack top-right, newest last, each with its own time on screen.
// One element used to carry every message for three seconds: a co-run order
// that failed to sign off showed "Signed off" and its own failure in the same
// slot, and an operator looking at the press saw neither. An error now stays
// long enough to walk back to, and a tap closes any of them.

const SHOW_MS: Record<ToastKind, number> = { ok: 3000, '': 3000, warn: 7000, err: 15000 };
const MAX_SHOWN = 4;

/** How long a message stays: by kind, and longer for a long one (reading
 *  speed ~15 characters a second). */
export function toastMs(message: string, kind: ToastKind): number {
  return Math.max(SHOW_MS[kind], Math.min(20000, message.length * 65));
}

const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

function drop(item: Element): void {
  clearTimeout(timers.get(item));
  item.remove();
}

export function toast(message: string, kind: ToastKind = ''): void {
  const host = document.getElementById('toast');
  if (!host) return;
  host.className = 'toast-stack';
  // The same message again (a second tap on a blocked cell) restarts its
  // time instead of stacking a copy.
  const same = [...host.children].find((c) => c.textContent === message);
  if (same) drop(same);
  // Over the limit the oldest goes, an error last of all.
  while (host.children.length >= MAX_SHOWN) {
    drop(host.querySelector('.toast:not(.err)') ?? host.children[0]);
  }
  const item = document.createElement('div');
  item.className = `toast show ${kind}`.trim();
  item.setAttribute('role', kind === 'err' || kind === 'warn' ? 'alert' : 'status');
  item.textContent = message;
  item.title = 'Tap to close';
  item.addEventListener('click', () => drop(item));
  host.append(item);
  timers.set(item, setTimeout(() => drop(item), toastMs(message, kind)));
}
