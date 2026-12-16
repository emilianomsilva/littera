/**
 * Persistent style decorations (always active, even in raw mode): inline code
 * font/color and super/subscript styling. Ported from Zettlr.
 */

import type { Extension, Range, RangeSet } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

const codeDecorator = Decoration.mark({ class: 'code' });
const superscriptDecorator = Decoration.mark({ class: 'cm-superscript' });
const subscriptDecorator = Decoration.mark({ class: 'cm-subscript' });

function applyDecorations(view: EditorView): RangeSet<Decoration> {
  const ranges: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'CodeText' || node.name === 'InlineCode') {
          ranges.push(codeDecorator.range(node.from, node.to));
          return false;
        }
        if (node.type.is('Subscript')) {
          ranges.push(subscriptDecorator.range(node.from, node.to));
          return false;
        }
        if (node.type.is('Superscript')) {
          ranges.push(superscriptDecorator.range(node.from, node.to));
          return false;
        }
      },
    });
  }
  return Decoration.set(ranges, true);
}

const renderDecorationsPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = applyDecorations(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = applyDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

export const renderPersistentMarks: Extension[] = [renderDecorationsPlugin];
