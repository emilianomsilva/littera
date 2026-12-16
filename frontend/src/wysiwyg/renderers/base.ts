/**
 * Base renderer helpers for inline/block WYSIWYG widgets.
 *
 * Ported from Zettlr's `markdown-editor/renderers/base-renderer.ts`
 * (GNU GPL v3). Widgets are hidden whenever a selection touches their source
 * range, revealing the raw Markdown for editing.
 */

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { SyntaxNodeRef } from '@lezer/common';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
  type WidgetType,
} from '@codemirror/view';
import { editorConfigField, getEditorConfig } from '../config';
import { rangeInSelection } from '../rangeInSelection';

export type ShouldHandleNode = (node: SyntaxNodeRef) => boolean;
export type CreateWidget = (state: EditorState, node: SyntaxNodeRef) => WidgetType | undefined;

function fullSyntaxTree(state: EditorState) {
  return ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
}

function renderWidgets(
  state: EditorState,
  visibleRanges: ReadonlyArray<{ from: number; to: number }>,
  shouldHandleNode: ShouldHandleNode,
  createWidget: CreateWidget,
  ensureFullTree = false,
): DecorationSet {
  const widgets: Range<Decoration>[] = [];
  const config = getEditorConfig(state);
  const includeAdjacent = config.options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;
  let ranges: readonly { from: number; to: number }[] = visibleRanges;
  if (ranges.length === 0) ranges = [{ from: 0, to: state.doc.length }];

  const tree = ensureFullTree ? fullSyntaxTree(state) : syntaxTree(state);
  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (rangeInSelection(state.selection, node.from, node.to, includeAdjacent)) return;
        if (!shouldHandleNode(node)) return;
        const renderedWidget = createWidget(state, node);
        if (renderedWidget === undefined) return;
        widgets.push(
          Decoration.replace({ widget: renderedWidget, inclusive: false }).range(node.from, node.to),
        );
      },
    });
  }
  return Decoration.set(widgets, true);
}

export function configChanged(update: ViewUpdate): boolean {
  return (
    update.startState.field(editorConfigField, false) !==
    update.state.field(editorConfigField, false)
  );
}

/** Inline-only widget plugin (never handles nodes spanning newlines). */
export function renderInlineWidgets(shouldHandleNode: ShouldHandleNode, createWidget: CreateWidget) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = renderWidgets(view.state, view.visibleRanges, shouldHandleNode, createWidget);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
          this.decorations = renderWidgets(update.view.state, update.view.visibleRanges, shouldHandleNode, createWidget);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/** Inline + block widget plugin, recomputed for the whole document. */
export function renderBlockWidgets(shouldHandleNode: ShouldHandleNode, createWidget: CreateWidget) {
  return StateField.define<DecorationSet>({
    create(state) {
      return renderWidgets(state, [], shouldHandleNode, createWidget, true);
    },
    update(_old, tr) {
      return renderWidgets(tr.state, [], shouldHandleNode, createWidget, true);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
