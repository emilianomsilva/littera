/**
 * Admonition / callout renderer (`> [!NOTE]`, `> [!WARNING]`, ...).
 * Ported from Zettlr's `render-admonitions.ts`.
 */

import { syntaxTree } from '@codemirror/language';
import type { Range, RangeSet } from '@codemirror/state';
import {
  BlockWrapper,
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
} from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { getEditorConfig } from '../config';
import { rangeInSelection } from '../rangeInSelection';
import { validAdmonitionKeywords } from '../parserExtensions';
import { configChanged } from './base';

class AdmonitionTitleWidget extends WidgetType {
  constructor(private readonly title: string) {
    super();
  }
  eq(other: AdmonitionTitleWidget): boolean {
    return other.title === this.title;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-admonition-title';
    span.textContent = this.title;
    return span;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const hiddenDeco = Decoration.replace({});

const GENERIC_TITLES: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

function renderAdmonitionWrappers(view: EditorView): {
  wrappers: RangeSet<BlockWrapper>;
  inlines: RangeSet<Decoration>;
} {
  const wrapperRanges: Range<BlockWrapper>[] = [];
  const inlineRanges: Range<Decoration>[] = [];
  const includeAdjacent = getEditorConfig(view.state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;
  const tree = syntaxTree(view.state);

  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (!node.type.is('Admonition')) return;
        if (rangeInSelection(view.state.selection, node.from, node.to, includeAdjacent)) return;

        const keywordMarker = node.node.getChild('AdmonitionKeyword');
        if (keywordMarker === null) return;
        const keyword = view.state.sliceDoc(keywordMarker.from, keywordMarker.to).toLowerCase();
        if (!validAdmonitionKeywords.includes(keyword)) return;

        let parent: SyntaxNode | null = node.node.parent;
        let parentNode: SyntaxNode | null = null;
        while (parent) {
          if (parent.name === 'Admonition') parentNode = parent;
          parent = parent.parent;
        }
        if (parentNode && rangeInSelection(view.state.selection, parentNode.from, parentNode.to, includeAdjacent)) {
          return;
        }

        const titleMarker = node.node.getChild('AdmonitionTitle');
        if (titleMarker !== null) {
          const widget = new AdmonitionTitleWidget(view.state.sliceDoc(titleMarker.from, titleMarker.to).trim());
          inlineRanges.push(Decoration.replace({ widget }).range(keywordMarker.from, titleMarker.to));
        } else {
          const widget = new AdmonitionTitleWidget(GENERIC_TITLES[keyword] ?? 'Note');
          inlineRanges.push(Decoration.replace({ widget }).range(keywordMarker.from, keywordMarker.to));
        }

        for (const qm of node.node.getChildren('QuoteMark')) {
          inlineRanges.push(hiddenDeco.range(qm.from, qm.to));
        }
        for (const cm of node.node.getChildren('AdmonitionMark')) {
          inlineRanges.push(hiddenDeco.range(cm.from, cm.to));
        }

        const line = view.state.doc.lineAt(node.from);
        const wrapper = BlockWrapper.create({
          tagName: 'admonition-wrapper',
          attributes: { class: ['admonition-wrapper', keyword].join(' ') },
        });
        wrapperRanges.push(wrapper.range(line.from, node.to));
      },
    });
  }
  return { wrappers: BlockWrapper.set(wrapperRanges, true), inlines: Decoration.set(inlineRanges, true) };
}

const admonitionPlugin = ViewPlugin.fromClass(
  class {
    blockWrappers: RangeSet<BlockWrapper>;
    inlines: RangeSet<Decoration>;
    constructor(view: EditorView) {
      const { wrappers, inlines } = renderAdmonitionWrappers(view);
      this.blockWrappers = wrappers;
      this.inlines = inlines;
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
        const { wrappers, inlines } = renderAdmonitionWrappers(update.view);
        this.blockWrappers = wrappers;
        this.inlines = inlines;
      }
    }
  },
  {
    provide: (plugin) => [
      EditorView.blockWrappers.of((view) => view.plugin(plugin)?.blockWrappers ?? BlockWrapper.set([])),
      EditorView.decorations.of((view) => view.plugin(plugin)?.inlines ?? Decoration.none),
    ],
  },
);

export const renderAdmonitions = [admonitionPlugin];
