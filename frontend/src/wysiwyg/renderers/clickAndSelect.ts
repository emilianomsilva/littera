import type { EditorView } from '@codemirror/view';

/**
 * Returns a click handler that selects the Markdown source behind a rendered
 * widget, which immediately reveals it (widgets hide while their node is in a
 * selection). Ported from Zettlr's `renderers/click-and-select.ts`.
 */
export default function clickAndSelect(view: EditorView): (event: MouseEvent) => void {
  return function (event: MouseEvent) {
    const { target } = event;
    if (!(target instanceof HTMLElement)) return;

    const rects = Array.from(target.getClientRects());
    if (rects.length === 0) return;

    const first = rects[0];
    const last = rects[rects.length - 1];
    const fromPos = view.posAtCoords({ x: first.left, y: first.top });
    const toPos = view.posAtCoords({ x: last.right, y: last.bottom });

    if (fromPos === null || toPos === null) return;
    event.stopPropagation();
    event.preventDefault();
    view.dispatch({ selection: { anchor: fromPos, head: toPos } });
  };
}
