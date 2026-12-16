/**
 * Heading renderer: hides `# ` marks when the cursor is not on/adjacent to the
 * heading line. Sizes and weights are applied via CSS line selectors.
 * Ported from Zettlr's `render-headings.ts`.
 */

import type { Range, RangeSet } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { rangeInSelection } from '../rangeInSelection';
import { configChanged } from './base';

function hideHeadingMarks(view: EditorView): RangeSet<Decoration> {
  const ranges: Array<Range<Decoration>> = [];
  const hiddenDeco = Decoration.replace({});
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        if (!node.name.startsWith('ATXHeading')) return;
        // Headings always reveal their syntax when the cursor is adjacent.
        if (rangeInSelection(view.state.selection, node.from, node.to, true)) return;
        const mark = node.node.getChild('HeaderMark');
        if (mark === null) return;
        const span = view.state.sliceDoc(mark.to, node.to);
        let offset = 0;
        while (span.charAt(offset) === ' ') offset++;
        ranges.push(hiddenDeco.range(mark.from, mark.to + offset));
        return false;
      },
    });
  }
  return Decoration.set(ranges, true);
}

export const renderHeadings = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = hideHeadingMarks(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
        this.decorations = hideHeadingMarks(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
