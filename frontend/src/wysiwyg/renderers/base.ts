/**
 * Base renderer helpers for inline/block WYSIWYG widgets.
 *
 * Ported from Zettlr's `markdown-editor/renderers/base-renderer.ts`
 * (GNU GPL v3). Widgets are hidden whenever a selection touches their source
 * range, revealing the raw Markdown for editing.
 */

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { SyntaxNodeRef } from '@lezer/common';
import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type Transaction,
} from '@codemirror/state';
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

export interface BlockWidgetHandler {
  shouldHandleNode: ShouldHandleNode;
  createWidget: CreateWidget;
}

function fullSyntaxTree(state: EditorState) {
  // Keep the synchronous parse budget short: block widgets used to request a
  // fresh 200 ms full-document parse from each of their state fields on every
  // transaction, which could block the UI for up to ~1 s while typing.
  const budget = state.doc.length > 256 * 1024 ? 8 : 25;
  return ensureSyntaxTree(state, state.doc.length, budget) ?? syntaxTree(state);
}

function renderWidgets(
  state: EditorState,
  visibleRanges: ReadonlyArray<{ from: number; to: number }>,
  handlers: readonly BlockWidgetHandler[],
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
        let renderedWidget: WidgetType | undefined;
        for (const handler of handlers) {
          if (!handler.shouldHandleNode(node)) continue;
          renderedWidget = handler.createWidget(state, node);
          if (renderedWidget !== undefined) break;
        }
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

function transactionConfigChanged(tr: Transaction): boolean {
  return (
    tr.startState.field(editorConfigField, false) !==
    tr.state.field(editorConfigField, false)
  );
}

/** Inline-only widget plugin (never handles nodes spanning newlines). */
export function renderInlineWidgets(shouldHandleNode: ShouldHandleNode, createWidget: CreateWidget) {
  const handlers: readonly BlockWidgetHandler[] = [{ shouldHandleNode, createWidget }];
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = renderWidgets(view.state, view.visibleRanges, handlers);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || update.selectionSet || configChanged(update)) {
          this.decorations = renderWidgets(update.view.state, update.view.visibleRanges, handlers);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/** Inline + block widget field, recomputed only for relevant transactions. */
export function renderBlockWidgets(shouldHandleNode: ShouldHandleNode, createWidget: CreateWidget): Extension;
export function renderBlockWidgets(handler: BlockWidgetHandler): Extension;
export function renderBlockWidgets(handlers: readonly BlockWidgetHandler[]): Extension;
export function renderBlockWidgets(
  handlersOrShould: ShouldHandleNode | BlockWidgetHandler | readonly BlockWidgetHandler[],
  maybeCreate?: CreateWidget,
): Extension {
  const handlers: readonly BlockWidgetHandler[] =
    typeof handlersOrShould === 'function'
      ? [{ shouldHandleNode: handlersOrShould, createWidget: maybeCreate! }]
      : Array.isArray(handlersOrShould)
        ? handlersOrShould
        : [handlersOrShould as BlockWidgetHandler];
  return StateField.define<DecorationSet>({
    create(state) {
      return renderWidgets(state, [], handlers, true);
    },
    update(old, tr) {
      if (
        !tr.docChanged &&
        tr.startState.selection === tr.state.selection &&
        !transactionConfigChanged(tr)
      ) {
        return old;
      }
      return renderWidgets(tr.state, [], handlers, true);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
