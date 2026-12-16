/**
 * Pandoc span / fenced-div renderer.
 * Ported from Zettlr's `render-pandoc-div-span.ts`.
 */

import { syntaxTree } from '@codemirror/language';
import type { Range, RangeSet } from '@codemirror/state';
import {
  BlockWrapper,
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { getEditorConfig } from '../config';
import { parsePandocAttributes } from '../pandocAttributes';
import { rangeInSelection } from '../rangeInSelection';
import { configChanged } from './base';

function createSpanDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const includeAdjacent = getEditorConfig(view.state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'PandocSpan') return;
        if (rangeInSelection(view.state.selection, node.from, node.to, includeAdjacent)) return;
        const marks = node.node.getChildren('PandocSpanMark');
        const attrs = node.node.getChild('PandocAttribute');
        if (!attrs || marks.length !== 2) return;
        const contentFrom = marks[0].to;
        const contentTo = marks[1].from;
        if (contentFrom === contentTo) return;

        const attributes = parsePandocAttributes(view.state.sliceDoc(attrs.from, attrs.to));
        const classes = attributes.classes ?? [];
        const attrRecord: Record<string, string> = {
          ...(attributes.id ? { id: attributes.id } : {}),
          ...(classes.length > 0 ? { class: classes.join(' ') } : {}),
          ...(attributes.properties ?? {}),
        };
        const deco = Decoration.mark({ attributes: attrRecord });
        ranges.push(deco.range(contentFrom, contentTo));
      },
    });
  }
  return Decoration.set(ranges, true);
}

const pandocDivMarkWrapper = BlockWrapper.create({ tagName: 'pandoc-div-mark-wrapper' });

function createDivDecorations(view: EditorView): RangeSet<BlockWrapper> {
  const ranges: Range<BlockWrapper>[] = [];
  const includeAdjacent = getEditorConfig(view.state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== 'PandocDiv') return;
        if (rangeInSelection(view.state.selection, node.from, node.to, includeAdjacent)) return;
        const marks = node.node.getChildren('PandocDivMark');
        const attrs = node.node.getChild('PandocAttribute');
        const info = node.node.getChild('PandocDivInfo');
        if (!attrs && !info) return;
        if (marks.length !== 2) return;

        const classes = info ? [view.state.sliceDoc(info.from, info.to)] : [];
        const attributes = attrs ? parsePandocAttributes(view.state.sliceDoc(attrs.from, attrs.to)) : {};
        const id = attributes.id ?? '';
        if (attributes.classes) classes.push(...attributes.classes);

        const attrRecord: Record<string, string> = {
          ...(id ? { id } : {}),
          ...(classes.length > 0 ? { class: classes.join(' ') } : {}),
          ...(attributes.properties ?? {}),
        };
        const wrapper = BlockWrapper.create({ tagName: 'pandoc-div-wrapper', attributes: attrRecord });

        const fromLine = view.state.doc.lineAt(node.from);
        const toLine = view.state.doc.lineAt(node.to);
        ranges.push(pandocDivMarkWrapper.range(fromLine.from, fromLine.to));
        const contentFrom = fromLine.to + 1;
        const contentTo = toLine.from - 1;
        if (contentFrom < contentTo) ranges.push(wrapper.range(contentFrom, contentTo));
        ranges.push(pandocDivMarkWrapper.range(toLine.from, toLine.to));
      },
    });
  }
  return BlockWrapper.set(ranges, true);
}

const pandocDivSpanPlugin = ViewPlugin.fromClass(
  class {
    spanDecorations: DecorationSet;
    divWrappers: RangeSet<BlockWrapper>;
    constructor(view: EditorView) {
      this.spanDecorations = createSpanDecorations(view);
      this.divWrappers = createDivDecorations(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
        this.spanDecorations = createSpanDecorations(update.view);
        this.divWrappers = createDivDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.spanDecorations,
    provide: (plugin) =>
      EditorView.blockWrappers.of((view) => view.plugin(plugin)?.divWrappers ?? BlockWrapper.set([])),
  },
);

export const renderPandoc = [pandocDivSpanPlugin];
