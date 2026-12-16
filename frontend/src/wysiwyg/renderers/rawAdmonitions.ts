/**
 * Raw-mode admonition coloring: keeps the Markdown syntax visible while
 * coloring lines by callout type. Ported from Zettlr's `admonitions-raw.ts`.
 */

import { syntaxTree } from '@codemirror/language';
import type { Range, RangeSet } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';

function renderAdmonitionRaw(view: EditorView): RangeSet<Decoration> {
  const ranges: Range<Decoration>[] = [];
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (!node.type.is('Admonition')) return;
        const keywordNode = node.node.getChild('AdmonitionKeyword');
        if (keywordNode === null) return false;
        const deco = Decoration.mark({
          class: view.state.sliceDoc(keywordNode.from, keywordNode.to).toLowerCase(),
        });
        ranges.push(deco.range(node.from, node.to));
      },
    });
  }
  return Decoration.set(ranges, true);
}

const admonitionRawPlugin = ViewPlugin.fromClass(
  class {
    inlines: RangeSet<Decoration>;
    constructor(view: EditorView) {
      this.inlines = renderAdmonitionRaw(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.inlines = renderAdmonitionRaw(update.view);
      }
    }
  },
  {
    provide: (plugin) => [
      EditorView.decorations.of((view) => view.plugin(plugin)?.inlines ?? Decoration.none),
    ],
  },
);

export const renderRawAdmonitions = [admonitionRawPlugin];
