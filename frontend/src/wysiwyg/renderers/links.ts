/**
 * Link renderer: shows the label of `[label](url)` links (hiding the bracketed
 * URL) and the alias/target of `[[wikilinks]]`, unless a selection touches the
 * node. Ported from Zettlr's `render-links.ts`.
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
import { getEditorConfig } from '../config';
import { rangeInSelection } from '../rangeInSelection';
import { configChanged } from './base';

function hideLinkMarkers(view: EditorView): RangeSet<Decoration> {
  const ranges: Array<Range<Decoration>> = [];
  const hiddenDeco = Decoration.replace({});
  const includeAdjacent = getEditorConfig(view.state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        if (node.name !== 'Link' && node.name !== 'ZknLink') return;
        if (rangeInSelection(view.state.selection, node.from, node.to, includeAdjacent)) return false;

        if (node.name === 'ZknLink') {
          const contentNode = node.node.getChild('ZknLinkContent');
          const titleNode = node.node.getChild('ZknLinkTitle');
          const pipeNode = node.node.getChild('ZknLinkPipe');
          const marks = node.node.getChildren('ZknLinkMark');
          // Hide `[[` and `]]` and, when an alias exists, hide `target|`.
          for (const mark of marks) ranges.push(hiddenDeco.range(mark.from, mark.to));
          if (contentNode !== null && titleNode !== null && pipeNode !== null) {
            ranges.push(hiddenDeco.range(contentNode.from, contentNode.to));
            ranges.push(hiddenDeco.range(pipeNode.from, pipeNode.to));
          }
          return;
        }

        // Regular Markdown link
        const marks = node.node.getChildren('LinkMark');
        const label = node.node.getChild('LinkLabel');
        if (marks.length < 3 && !label) return false;
        if (marks.length >= 2 && marks[0].to === marks[1].from) return false;

        ranges.push(hiddenDeco.range(marks[0].from, marks[0].to));
        if (marks.length >= 2) {
          const end = label ? label.to : marks[marks.length - 1].to;
          if (end > marks[1].from) ranges.push(hiddenDeco.range(marks[1].from, end));
        }
        return false;
      },
    });
  }
  return Decoration.set(ranges, true);
}

export const renderLinks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = hideLinkMarkers(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
        this.decorations = hideLinkMarkers(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
