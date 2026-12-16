/**
 * Emphasis / formatting-mark renderer. Hides Markdown formatting characters
 * (`**`, `*`, `~~`, `==`, backticks, `>` quotes, escape backslashes) unless a
 * selection touches the enclosing node, and renders bullet list markers as `•`.
 * Ported from Zettlr's `render-emphasis.ts`.
 */

import { syntaxTree } from '@codemirror/language';
import type { Range, RangeSet } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { getEditorConfig } from '../config';
import { rangeInSelection } from '../rangeInSelection';
import { configChanged } from './base';

class BulletWidget extends WidgetType {
  constructor(readonly node: SyntaxNode) {
    super();
  }
  eq(other: BulletWidget): boolean {
    return other.node.from === this.node.from && other.node.to === this.node.to;
  }
  toDOM(): HTMLElement {
    const elem = document.createElement('span');
    elem.innerHTML = '&bull;';
    elem.classList.add('rendered-bullet');
    return elem;
  }
}

function hideFormattingCharacters(view: EditorView): RangeSet<Decoration> {
  const ranges: Array<Range<Decoration>> = [];
  const hiddenDeco = Decoration.replace({});
  const includeAdjacent = getEditorConfig(view.state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        if (rangeInSelection(view.state.selection, node.from, node.to, includeAdjacent)) return;
        if (node.name === 'PandocAttribute') {
          // Hide Pandoc attributes in Preview mode (e.g. image `{width=…}` or
          // heading `{#id}` attributes) unless the cursor is on them.
          ranges.push(hiddenDeco.range(node.from, node.to));
          return false;
        }

        switch (node.name) {
          case 'Escape':
            ranges.push(hiddenDeco.range(node.from, node.from + 1));
            break;
          case 'Strikethrough': {
            for (const mark of node.node.getChildren('StrikethroughMark')) {
              ranges.push(hiddenDeco.range(mark.from, mark.to));
            }
            break;
          }
          case 'Subscript':
          case 'Superscript': {
            const marks = [
              ...node.node.getChildren('SuperscriptMark'),
              ...node.node.getChildren('SubscriptMark'),
            ];
            for (const mark of marks) ranges.push(hiddenDeco.range(mark.from, mark.to));
            break;
          }
          case 'StrongEmphasis':
          case 'Emphasis': {
            for (const mark of node.node.getChildren('EmphasisMark')) {
              ranges.push(hiddenDeco.range(mark.from, mark.to));
            }
            break;
          }
          case 'HighlightContent': {
            for (const mark of node.node.getChildren('HighlightMark')) {
              ranges.push(hiddenDeco.range(mark.from, mark.to));
            }
            break;
          }
          case 'InlineCode':
          case 'FencedCode': {
            const marks = node.node.getChildren('CodeMark');
            const infos = node.node.getChildren('CodeInfo');
            for (const mark of marks.concat(infos)) {
              ranges.push(hiddenDeco.range(mark.from, mark.to));
            }
            break;
          }
          case 'PandocSpan': {
            const marks = node.node.getChildren('PandocSpanMark');
            const attrs = node.node.getChildren('PandocAttribute');
            for (const mark of marks.concat(attrs)) {
              ranges.push(hiddenDeco.range(mark.from, mark.to));
            }
            break;
          }
          case 'Footnote':
          case 'FootnoteRefLabel': {
            const isRef = node.name === 'FootnoteRefLabel';
            ranges.push(hiddenDeco.range(node.from, node.from + 2));
            ranges.push(hiddenDeco.range(node.to - (isRef ? 2 : 1), node.to));
            break;
          }
          case 'QuoteMark': {
            let parent: SyntaxNode | null = node.node.parent;
            let parentNode: SyntaxNode | null = null;
            while (parent) {
              if (parent.name === 'Blockquote') parentNode = parent;
              parent = parent.parent;
            }
            if (parentNode && !rangeInSelection(view.state.selection, parentNode.from, parentNode.to, includeAdjacent)) {
              const match = /^(\>[ ]{0,3})/.exec(view.state.sliceDoc(node.from, node.from + 3));
              const end = match ? node.from + match[1].length : node.to;
              if (end > node.from) ranges.push(hiddenDeco.range(node.from, end));
            }
            break;
          }
          case 'ListItem': {
            if (node.node.parent?.name === 'OrderedList') break;
            for (const mark of node.node.getChildren('ListMark')) {
              ranges.push(
                Decoration.replace({ widget: new BulletWidget(mark.node) }).range(mark.from, mark.to),
              );
            }
            break;
          }
        }
      },
    });
  }
  return Decoration.set(ranges, true);
}

export const renderEmphasis = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = hideFormattingCharacters(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
        this.decorations = hideFormattingCharacters(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
