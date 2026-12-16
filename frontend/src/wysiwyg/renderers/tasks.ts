/**
 * Task list renderer: replaces `[ ]` / `[x]` with clickable checkboxes that
 * toggle the source marker. Ported from Zettlr's `render-tasks.ts`.
 */

import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { renderInlineWidgets } from './base';

class TaskWidget extends WidgetType {
  constructor(readonly isChecked: boolean, readonly node: SyntaxNode) {
    super();
  }
  eq(other: TaskWidget): boolean {
    return other.isChecked === this.isChecked && other.node.from === this.node.from && other.node.to === this.node.to;
  }
  toDOM(view: EditorView): HTMLElement {
    const elem = document.createElement('input');
    elem.setAttribute('type', 'checkbox');
    elem.checked = this.isChecked;
    elem.setAttribute('aria-label', this.isChecked ? 'Completed task' : 'Incomplete task');
    elem.addEventListener('click', (event) => {
      event.preventDefault();
      const insert = this.isChecked ? '[ ]' : '[x]';
      view.dispatch({ changes: [{ from: this.node.from, to: this.node.to, insert }] });
      view.focus();
    });
    return elem;
  }
  ignoreEvent(event: Event): boolean {
    return event instanceof MouseEvent && event.type === 'mousedown';
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  return node.type.name === 'TaskMarker';
}

function createWidget(state: EditorState, node: SyntaxNodeRef): TaskWidget | undefined {
  const task = state.sliceDoc(node.from, node.to);
  return new TaskWidget(task !== '[ ]', node.node);
}

export const renderTasks = renderInlineWidgets(shouldHandleNode, createWidget);
