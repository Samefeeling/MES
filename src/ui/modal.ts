// Minimal modal host. `openModal` injects HTML into #mc and wires a close
// handler; the caller attaches listeners to the rendered content.
//
// A tap outside the dialog (or Escape) dismisses it only while there is
// nothing to lose: not once something has been typed or ticked in it, and
// not while it is saving. On an iPad the palm of the hand is a tap outside.

export interface ModalOptions {
  /** Called when the dialog is dismissed by a tap outside or Escape — not by
   *  closeModal(). For whatever its own Cancel button also undoes. */
  onDismiss?: () => void;
}

let options: ModalOptions = {};
let edited = false;
let openedFrom: HTMLElement | null = null;
let wired = false;

const isOpen = (): boolean => !!document.getElementById('modal')?.classList.contains('open');

/** A save is running: its button is off and reads "Saving…". */
const isSaving = (mc: HTMLElement | null): boolean =>
  [...(mc?.querySelectorAll('button:disabled') ?? [])].some((b) => /…\s*$/.test(b.textContent ?? ''));

function dismiss(): void {
  const mc = document.getElementById('mc');
  if (isSaving(mc)) return;
  if (edited) {
    // Show that the tap was seen and the entries are kept.
    mc?.classList.remove('nudge');
    void mc?.offsetWidth;
    mc?.classList.add('nudge');
    return;
  }
  const { onDismiss } = options;
  closeModal();
  onDismiss?.();
}

/** Something was entered in the open dialog by a button rather than a field
 *  (fields count by themselves): a tap outside no longer dismisses it. */
export function markModalEdited(): void {
  edited = true;
}

export function openModal(html: string, opts: ModalOptions = {}): HTMLElement {
  const bg = document.getElementById('modal')!;
  const mc = document.getElementById('mc')!;
  // A dialog that replaces another keeps the first one's way back.
  if (!isOpen()) openedFrom = document.activeElement as HTMLElement | null;
  options = opts;
  edited = false;
  mc.innerHTML = html;
  mc.classList.remove('nudge');
  mc.setAttribute('role', 'dialog');
  mc.setAttribute('aria-modal', 'true');
  mc.setAttribute('aria-label', mc.querySelector('h1,h2,h3')?.textContent?.trim() || 'Dialog');
  mc.tabIndex = -1;
  bg.classList.add('open');
  bg.onclick = (e) => {
    if (e.target === bg) dismiss();
  };
  if (!wired) {
    wired = true;
    const touched = (): void => {
      edited = true;
    };
    mc.addEventListener('input', touched);
    mc.addEventListener('change', touched);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && isOpen()) dismiss();
    });
  }
  mc.focus({ preventScroll: true });
  return mc;
}

export function closeModal(): void {
  const bg = document.getElementById('modal');
  const wasOpen = !!bg?.classList.contains('open');
  if (bg) bg.classList.remove('open');
  edited = false;
  options = {};
  // Back to the control that opened it — a button or link only: putting
  // the focus into a field would bring the iPad keyboard up.
  if (wasOpen && openedFrom?.isConnected && openedFrom.matches('button, a')) {
    openedFrom.focus({ preventScroll: true });
  }
  if (wasOpen) openedFrom = null;
}

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
