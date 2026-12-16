// Marker-based scroll synchronization between the editor and preview panes.
//
// Each pane provides an adapter that can report the first visible document
// marker (source line + pixel offset from the viewport top) and apply an
// anchor from the other pane. Because alignment is expressed as "same source
// block at the same screen height", it holds regardless of zoom, font size
// or differing widget heights between the panes. When an adapter is missing
// on either side, proportional pixel mirroring is used as a fallback.
//
// Programmatic scrolls are suppressed by remembering the exact resulting
// position and matching the echo scroll event against it — however long the
// browser takes to deliver that event under heavy rendering. Panes therefore
// never bounce the scroll back and forth.

export type ScrollPane = 'editor' | 'preview';

export interface ScrollAnchor {
  /** 1-based source line of the anchor block. */
  line: number;
  /** Pixels from the pane viewport top to the anchor block top (>= -block height). */
  offset: number;
}

export interface PaneAdapter {
  getAnchor(): ScrollAnchor | null;
  applyAnchor(anchor: ScrollAnchor): void;
}

interface PaneEntry {
  el: HTMLElement;
  adapter?: PaneAdapter;
}

const panes = new Map<ScrollPane, PaneEntry>();
const expected = new Map<ScrollPane, number>();
let raf = 0;
let pendingSource: ScrollPane | null = null;

function clampRatio(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function fractionOf(el: HTMLElement): number {
  const max = el.scrollHeight - el.clientHeight;
  return max > 0 ? clampRatio(el.scrollTop / max) : 0;
}

function setPaneScroll(pane: ScrollPane, fraction: number): void {
  const el = panes.get(pane)?.el;
  if (!el) return;
  const max = el.scrollHeight - el.clientHeight;
  if (max <= 0) return;
  const target = clampRatio(fraction) * max;
  if (Math.abs(el.scrollTop - target) < 1) return;
  expected.set(pane, target);
  el.scrollTop = target;
}

/** Drive a pane to a document-progress fraction (0 = top, 1 = bottom). */
export function syncScrollFraction(pane: ScrollPane, fraction: number): void {
  setPaneScroll(pane, fraction);
}

/** Drive a pane to an absolute scrollTop, suppressing the echo scroll event. */
export function syncScrollTop(pane: ScrollPane, top: number): void {
  const el = panes.get(pane)?.el;
  if (!el) return;
  const max = el.scrollHeight - el.clientHeight;
  const target = Math.min(Math.max(0, top), Math.max(0, max));
  if (Math.abs(el.scrollTop - target) < 1) return;
  expected.set(pane, target);
  el.scrollTop = target;
}

function handleScroll(pane: ScrollPane): void {
  const entry = panes.get(pane);
  if (!entry) return;
  const el = entry.el;
  const want = expected.get(pane);
  if (want !== undefined) {
    expected.delete(pane);
    if (Math.abs(el.scrollTop - want) < 2) return; // our own programmatic scroll
  }
  pendingSource = pane;
  if (raf) return;
  raf = window.requestAnimationFrame(() => {
    raf = 0;
    const src = pendingSource;
    pendingSource = null;
    if (!src) return;
    const srcEntry = panes.get(src);
    if (!srcEntry) return;
    const other: ScrollPane = src === 'editor' ? 'preview' : 'editor';
    const dstEntry = panes.get(other);
    if (!dstEntry) return;
    if (srcEntry.adapter && dstEntry.adapter) {
      const anchor = srcEntry.adapter.getAnchor();
      if (anchor) {
        dstEntry.adapter.applyAnchor(anchor);
        // Record the resulting position: the echo scroll event is matched
        // against it no matter how long the browser takes to deliver it
        // (heavy renders can delay events well past any time window).
        expected.set(other, dstEntry.el.scrollTop);
        return;
      }
    }
    setPaneScroll(other, fractionOf(srcEntry.el));
  });
}

/**
 * Re-apply the source pane's current anchor to the other pane. Used when
 * async rendering (Mermaid, images) changes pane heights after the fact, so
 * the receiving pane re-aligns to the same marker at the same screen height.
 */
export function resyncFrom(source: ScrollPane): void {
  const srcEntry = panes.get(source);
  if (!srcEntry?.adapter) return;
  const other: ScrollPane = source === 'editor' ? 'preview' : 'editor';
  const dstEntry = panes.get(other);
  if (!dstEntry?.adapter) return;
  const anchor = srcEntry.adapter.getAnchor();
  if (!anchor) return;
  dstEntry.adapter.applyAnchor(anchor);
  expected.set(other, dstEntry.el.scrollTop);
}

export function attachScrollSync(el: HTMLElement, pane: ScrollPane, adapter?: PaneAdapter): () => void {
  panes.set(pane, { el, adapter });
  expected.delete(pane);
  const onScroll = () => handleScroll(pane);
  el.addEventListener('scroll', onScroll, { passive: true });

  return () => {
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
    pendingSource = null;
    el.removeEventListener('scroll', onScroll);
    if (panes.get(pane)?.el === el) panes.delete(pane);
    expected.delete(pane);
  };
}
