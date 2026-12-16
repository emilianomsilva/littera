/**
 * Blockquote renderer: wraps blockquote lines in a `blockquote-wrapper`
 * element (left accent bar, dimmed text) while hiding `>` marks in emphasis.
 * Ported from Zettlr's `render-blockquotes.ts`.
 */

import { syntaxTree } from '@codemirror/language';
import type { Range, RangeSet } from '@codemirror/state';
import { BlockWrapper, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { getEditorConfig } from '../config';
import { rangeInSelection } from '../rangeInSelection';
import { configChanged } from './base';

function showBlockquoteWrappers(view: EditorView): RangeSet<BlockWrapper> {
  const ranges: Range<BlockWrapper>[] = [];
  const includeAdjacent = getEditorConfig(view.state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'Blockquote') return;
        if (rangeInSelection(view.state.selection, node.from, node.to, includeAdjacent)) return;

        let parent: SyntaxNode | null = node.node.parent;
        let parentNode: SyntaxNode | null = null;
        while (parent) {
          if (parent.name === 'Blockquote') parentNode = parent;
          parent = parent.parent;
        }
        if (parentNode && rangeInSelection(view.state.selection, parentNode.from, parentNode.to, includeAdjacent)) {
          return;
        }

        const line = view.state.doc.lineAt(node.from);
        const wrapper = BlockWrapper.create({
          tagName: 'blockquote-wrapper',
          attributes: { class: 'blockquote-wrapper' },
        });
        ranges.push(wrapper.range(line.from, node.to));
      },
    });
  }
  return BlockWrapper.set(ranges, true);
}

const blockquotePlugin = ViewPlugin.fromClass(
  class {
    blockWrappers: RangeSet<BlockWrapper>;
    constructor(view: EditorView) {
      this.blockWrappers = showBlockquoteWrappers(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
        this.blockWrappers = showBlockquoteWrappers(update.view);
      }
    }
  },
  {
    provide: (plugin) =>
      EditorView.blockWrappers.of(
        (view) => view.plugin(plugin)?.blockWrappers ?? BlockWrapper.set([]),
      ),
  },
);

export const renderBlockquotes = [blockquotePlugin];
