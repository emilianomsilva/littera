/**
 * Horizontal rule renderer: replaces `---`, `***`, `___` with an <hr>.
 * Ported from Zettlr's `render-hr.ts`.
 */

import { WidgetType } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { rangeInSelection } from '../rangeInSelection';
import { renderBlockWidgets } from './base';

class RuleWidget extends WidgetType {
  constructor(readonly node: SyntaxNode) {
    super();
  }
  eq(other: RuleWidget): boolean {
    return other.node.from === this.node.from && other.node.to === this.node.to;
  }
  toDOM(): HTMLElement {
    const hr = document.createElement('hr');
    hr.className = 'cm-hr-widget';
    return hr;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  return node.type.name === 'HorizontalRule';
}

function createWidget(state: EditorState, node: SyntaxNodeRef): RuleWidget | undefined {
  // Horizontal rules always reveal their syntax when the cursor is adjacent.
  if (rangeInSelection(state.selection, node.from, node.to, true)) return undefined;
  return new RuleWidget(node.node);
}

export const horizontalRulesBlockWidgets = { shouldHandleNode, createWidget };
export const renderHorizontalRules = [renderBlockWidgets(horizontalRulesBlockWidgets)];
