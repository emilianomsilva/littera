/**
 * Mermaid renderer: replaces fenced ```mermaid blocks with rendered SVG.
 * Ported from Zettlr's `render-mermaid.ts` with Littera's lazy-loaded Mermaid
 * and stale-render guards.
 */

import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { getEditorConfig } from '../config';
import clickAndSelect from './clickAndSelect';
import { renderBlockWidgets } from './base';

let mermaidPromise: Promise<typeof import('mermaid')> | null = null;
function loadMermaid(): Promise<typeof import('mermaid')> {
  if (!mermaidPromise) mermaidPromise = import('mermaid');
  return mermaidPromise;
}

let mermaidSeq = 0;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function cleanupMermaidTemp(renderId: string): void {
  for (const id of [renderId, `d${renderId}`]) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('mermaid-chart')) el.remove();
  }
}

function showMermaidError(elem: HTMLElement, graph: string, message: string): void {
  elem.classList.add('error');
  elem.textContent = `Could not render Graph:\n\n${message}\n\n${graph}`;
}

function renderGraphInto(elem: HTMLElement, graph: string, dark: boolean): void {
  elem.dataset.graph = graph;
  elem.dataset.darkTheme = String(dark);
  elem.classList.remove('error');
  elem.textContent = 'Rendering mermaid graph …';

  if (!graph.trim()) {
    showMermaidError(elem, graph, 'Empty diagram');
    return;
  }

  mermaidSeq += 1;
  const renderId = `littera-mermaid-${mermaidSeq}`;
  loadMermaid()
    .then(async (mod) => {
      const mermaid = mod.default ?? mod;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        theme: dark ? 'dark' : 'default',
        layout: 'dagre',
        suppressErrorRendering: true,
      });
      if (elem.dataset.graph !== graph) return;
      const result = await mermaid.render(renderId, graph);
      cleanupMermaidTemp(renderId);
      if (elem.dataset.graph !== graph) return;
      if (!result || typeof result.svg !== 'string' || !result.svg.trim()) {
        throw new Error('Renderer produced empty output');
      }
      elem.innerHTML = result.svg;
      if (typeof result.bindFunctions === 'function') {
        try {
          result.bindFunctions(elem);
        } catch {
          /* optional interaction bindings must not hide a rendered diagram */
        }
      }
    })
    .catch((err) => {
      cleanupMermaidTemp(renderId);
      if (elem.dataset.graph !== graph) return;
      showMermaidError(elem, graph, errorMessage(err));
    });
}

class MermaidWidget extends WidgetType {
  constructor(readonly graph: string, readonly node: SyntaxNode, readonly darkMode: boolean) {
    super();
  }
  eq(other: MermaidWidget): boolean {
    return (
      other.graph === this.graph &&
      other.node.from === this.node.from &&
      other.node.to === this.node.to &&
      other.darkMode === this.darkMode
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const elem = document.createElement('span');
    elem.classList.add('mermaid-chart');
    elem.title = 'Click to edit diagram';
    renderGraphInto(elem, this.graph, this.darkMode);
    elem.addEventListener('click', clickAndSelect(view));
    return elem;
  }
  updateDOM(dom: HTMLElement): boolean {
    if (dom.dataset.graph === this.graph && dom.dataset.darkTheme === String(this.darkMode)) return true;
    renderGraphInto(dom, this.graph, this.darkMode);
    return true;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  if (node.name !== 'FencedCode') return false;
  const codeInfo = node.node.getChild('CodeInfo');
  if (codeInfo === null) return false;
  if (codeInfo.to - codeInfo.from < 7) return false;
  return true;
}

function createWidget(state: EditorState, node: SyntaxNodeRef): MermaidWidget | undefined {
  const codeInfo = node.node.getChild('CodeInfo');
  if (codeInfo === null) return undefined;
  const infoString = state.sliceDoc(codeInfo.from, codeInfo.to);
  if (infoString !== 'mermaid' && !/^{.*\.mermaid.*}$/i.test(infoString)) return undefined;
  const codeText = node.node.getChild('CodeText');
  if (codeText === null) return undefined;
  const graph = state.sliceDoc(codeText.from, codeText.to);
  const dark = getEditorConfig(state).dark;
  return new MermaidWidget(graph, node.node, dark);
}

export const mermaidBlockWidgets = { shouldHandleNode, createWidget };
export const renderMermaid = [renderBlockWidgets(mermaidBlockWidgets)];
