/**
 * Math renderer: replaces `$...$` and `$$...$$` with KaTeX output in place.
 * Ported from Zettlr's `render-math.ts`, using Littera's lazy-loaded KaTeX.
 */

import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { getEditorConfig } from '../config';
import { rangeInSelection } from '../rangeInSelection';
import clickAndSelect from './clickAndSelect';
import { renderBlockWidgets } from './base';

let katexPromise: Promise<typeof import('katex')> | null = null;
function loadKatex(): Promise<typeof import('katex')> {
  if (!katexPromise) katexPromise = import('katex');
  return katexPromise;
}

function literalMath(equation: string, displayMode: boolean): string {
  return displayMode ? `$$${equation}$$` : `$${equation}$`;
}

function renderMathInto(elem: HTMLElement, equation: string, displayMode: boolean): void {
  elem.dataset.equation = equation;
  elem.dataset.displayMode = String(displayMode);
  elem.classList.toggle('preview-math-display', displayMode);
  elem.classList.remove('error');
  elem.textContent = literalMath(equation, displayMode);

  loadKatex()
    .then((katex) => {
      if (elem.dataset.equation !== equation) return;
      try {
        katex.render(equation, elem, {
          displayMode,
          throwOnError: false,
          strict: 'ignore',
          trust: false,
        });
      } catch {
        elem.textContent = literalMath(equation, displayMode);
        elem.classList.add('error');
      }
    })
    .catch(() => {
      if (elem.dataset.equation === equation) {
        elem.textContent = literalMath(equation, displayMode);
        elem.classList.add('error');
      }
    });
}

class MathWidget extends WidgetType {
  constructor(readonly equation: string, readonly displayMode: boolean, readonly node: SyntaxNode) {
    super();
  }
  eq(other: MathWidget): boolean {
    return (
      other.equation === this.equation &&
      other.displayMode === this.displayMode &&
      other.node.from === this.node.from &&
      other.node.to === this.node.to
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const elem = document.createElement('span');
    elem.classList.add('preview-math');
    elem.title = 'Click to edit equation';
    renderMathInto(elem, this.equation, this.displayMode);
    elem.addEventListener('click', clickAndSelect(view));
    return elem;
  }
  updateDOM(dom: HTMLElement): boolean {
    if (dom.dataset.equation === this.equation && dom.dataset.displayMode === String(this.displayMode)) {
      return true;
    }
    renderMathInto(dom, this.equation, this.displayMode);
    return true;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  if (node.name !== 'InlineCode' && node.name !== 'FencedCode') return false;
  const firstChild = node.node.firstChild;
  if (firstChild === null || firstChild.type.name !== 'CodeMark') return false;
  const markSpan = firstChild.to - firstChild.from;
  if (markSpan !== 2 && node.name === 'FencedCode') return false;
  return true;
}

function createWidget(state: EditorState, node: SyntaxNodeRef): MathWidget | undefined {
  const includeAdjacent = getEditorConfig(state).options.previewModeShowSyntaxWhenCursorIsAdjacent ?? true;
  if (rangeInSelection(state.selection, node.from, node.to, includeAdjacent)) return undefined;

  const nodeText = state.sliceDoc(node.from, node.to);
  if (!nodeText.startsWith('$')) return undefined;
  const displayMode = nodeText.startsWith('$$');
  const match = /^\$\$?(.+?)\$\$?$/s.exec(nodeText);
  if (!match) return undefined;
  const equation = match[1];
  return new MathWidget(equation, displayMode, node.node);
}

export const mathBlockWidgets = { shouldHandleNode, createWidget };
export const renderMath = [renderBlockWidgets(mathBlockWidgets)];
