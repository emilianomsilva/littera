/**
 * Table renderer: replaces GFM pipe tables with a styled HTML table widget.
 * Clicking selects the table source for editing; the existing "Edit Table"
 * command opens the full grid editor.
 */

import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNodeRef } from '@lezer/common';
import { parseTableAtCursor, type MarkdownTable } from '../../tableModel';
import clickAndSelect from './clickAndSelect';
import { renderBlockWidgets } from './base';

function buildTableElement(table: MarkdownTable): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'cm-table-widget-wrapper';
  const el = document.createElement('table');
  el.className = 'cm-table-widget';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  table.headers.forEach((cell, col) => {
    const th = document.createElement('th');
    th.textContent = cell;
    const align = table.aligns[col];
    if (align === 'center' || align === 'right' || align === 'left') th.style.textAlign = align;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  el.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const row of table.rows) {
    const tr = document.createElement('tr');
    for (let col = 0; col < table.headers.length; col++) {
      const td = document.createElement('td');
      td.textContent = row[col] ?? '';
      const align = table.aligns[col];
      if (align === 'center' || align === 'right' || align === 'left') td.style.textAlign = align;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  el.appendChild(tbody);
  wrapper.appendChild(el);
  return wrapper;
}

class TableWidget extends WidgetType {
  constructor(
    readonly table: MarkdownTable,
    readonly source: string,
    readonly from: number,
    readonly to: number,
  ) {
    super();
  }
  eq(other: TableWidget): boolean {
    return other.source === this.source && other.from === this.from && other.to === this.to;
  }
  get estimatedHeight(): number {
    return Math.max(1, this.table.rows.length + 1) * 34 + 20;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrapper = buildTableElement(this.table);
    wrapper.title = 'Click to edit table source';
    wrapper.addEventListener('click', clickAndSelect(view));
    return wrapper;
  }
  ignoreEvent(event: Event): boolean {
    return event instanceof MouseEvent;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  return node.type.name === 'Table';
}

function createWidget(state: EditorState, node: SyntaxNodeRef): TableWidget | undefined {
  const source = state.sliceDoc(node.from, node.to);
  if (!source.includes('\n')) return undefined;
  const line = state.doc.lineAt(node.from);
  const lines = state.doc.toString().split('\n');
  const table = parseTableAtCursor(lines, line.number - 1);
  if (!table) return undefined;
  return new TableWidget(table, source, node.from, node.to);
}

export const renderTables = [renderBlockWidgets(shouldHandleNode, createWidget)];
