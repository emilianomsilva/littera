/**
 * Citation renderer: replaces `[@key]` and `@key` clusters with a styled
 * citation chip (clicking selects the source). Keys that are not present in
 * the workspace bibliography receive an error style, like Zettlr's fallback.
 */

import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { getEditorConfig } from '../config';
import clickAndSelect from './clickAndSelect';
import { renderInlineWidgets } from './base';

class CitationWidget extends WidgetType {
  constructor(
    readonly rawCitation: string,
    readonly missing: boolean,
    readonly node: SyntaxNode,
  ) {
    super();
  }
  eq(other: CitationWidget): boolean {
    return (
      other.rawCitation === this.rawCitation &&
      other.missing === this.missing &&
      other.node.from === this.node.from &&
      other.node.to === this.node.to
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const elem = document.createElement('span');
    elem.classList.add('citeproc-citation');
    if (this.missing) elem.classList.add('error');
    elem.textContent = this.rawCitation;
    elem.title = this.missing ? 'Citation key not found in bibliography' : 'Citation';
    elem.addEventListener('click', clickAndSelect(view));
    return elem;
  }
  ignoreEvent(event: Event): boolean {
    return event instanceof MouseEvent;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  return node.type.name === 'Citation';
}

function createWidget(state: EditorState, node: SyntaxNodeRef): CitationWidget | undefined {
  const raw = state.sliceDoc(node.from, node.to);
  if (!raw) return undefined;
  const config = getEditorConfig(state);
  const keys = Array.from(raw.matchAll(/@\{?([\w:.#$%&\-+?<>~/]+)\}?/g), (m) => m[1]);
  if (keys.length === 0) return undefined;
  const known = new Set(config.citeKeys);
  const missing = config.citeKeys.length > 0 && keys.some((k) => !known.has(k));
  return new CitationWidget(raw, missing, node.node);
}

export const renderCitations = renderInlineWidgets(shouldHandleNode, createWidget);
