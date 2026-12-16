/**
 * Background layers behind inline code and fenced code blocks.
 * Ported from Zettlr's `markdown-editor/plugins/code-background.ts`.
 */

import { syntaxTree } from '@codemirror/language';
import { EditorSelection, type Extension } from '@codemirror/state';
import { EditorView, RectangleMarker, layer } from '@codemirror/view';

const codeblockBackground = layer({
  above: false,
  class: 'cm-codeBackgroundLayer',
  update(update) {
    return update.docChanged || update.viewportChanged;
  },
  markers(view) {
    const markers: RectangleMarker[] = [];
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from,
        to,
        enter: (node) => {
          if (node.name !== 'CodeText' && node.name !== 'CommentBlock') return;
          let start = node.from;
          let end = node.to;
          if (node.name === 'CodeText') {
            start = view.state.doc.lineAt(node.from).from;
            end = view.state.doc.lineAt(node.to).to + 1;
          }
          const localMarkers = RectangleMarker.forRange(
            view,
            'code-block-line-background',
            EditorSelection.range(start, end),
          )
            .filter((marker) => marker.width !== null && marker.width > 0)
            .map((marker, i, arr) => {
              const classes = ['code', 'code-block-line-background'];
              if (i === 0) classes.push('top');
              if (i === arr.length - 1) classes.push('bottom');
              return new RectangleMarker(classes.join(' '), marker.left, marker.top, marker.width, marker.height);
            });
          markers.push(...localMarkers);
          return false;
        },
      });
    }
    return markers;
  },
});

const inlineCodeBackground = layer({
  above: false,
  class: 'cm-inlineCodeBackgroundLayer',
  update(update) {
    return update.docChanged || update.viewportChanged;
  },
  markers(view) {
    const markers: RectangleMarker[] = [];
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from,
        to,
        enter: (node) => {
          if (node.name !== 'InlineCode' && node.name !== 'Comment') return;
          // Inline math is not code.
          if (view.state.sliceDoc(node.from, node.from + 1) === '$') return false;
          let start = node.from;
          let end = node.to;
          if (node.name === 'InlineCode') {
            start += 1;
            end -= 1;
          }
          if (end <= start) return false;
          const localMarkers = RectangleMarker.forRange(
            view,
            'inline-code-background',
            EditorSelection.range(start, end),
          );
          markers.push(...localMarkers);
          return false;
        },
      });
    }
    return markers;
  },
});

export const codeBackground: Extension[] = [codeblockBackground, inlineCodeBackground, EditorView.baseTheme({})];
