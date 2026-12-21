/**
 * Safe HTML iframe renderer: shows a click-to-render placeholder (sandboxed)
 * instead of loading arbitrary remote frames automatically.
 * Adapted from Zettlr's `render-iframes.ts`.
 */

import { WidgetType } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { renderBlockWidgets } from './base';

class IFrameWidget extends WidgetType {
  constructor(readonly source: string, readonly node: SyntaxNode) {
    super();
  }
  eq(other: IFrameWidget): boolean {
    return other.source === this.source;
  }
  toDOM(): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'iframe-wrapper';
    let url: URL;
    try {
      url = new URL(this.source);
    } catch {
      const info = document.createElement('p');
      info.textContent = `Cannot show iframe: Invalid URL — ${this.source}`;
      wrapper.appendChild(info);
      return wrapper;
    }
    if (!['http:', 'https:'].includes(url.protocol.toLowerCase())) {
      const info = document.createElement('p');
      info.textContent = `Cannot show iframe: Unsupported protocol — ${this.source}`;
      wrapper.appendChild(info);
      return wrapper;
    }
    const info = document.createElement('p');
    info.textContent = `Embedded iframe from ${url.hostname}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Render this time only';
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const iframe = document.createElement('iframe');
      iframe.sandbox = 'allow-scripts';
      iframe.src = this.source;
      wrapper.replaceChildren(iframe);
    });
    wrapper.appendChild(info);
    wrapper.appendChild(button);
    return wrapper;
  }
  ignoreEvent(event: Event): boolean {
    return event instanceof MouseEvent;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  return node.type.name === 'HTMLBlock';
}

function createWidget(state: EditorState, node: SyntaxNodeRef): IFrameWidget | undefined {
  const block = state.sliceDoc(node.from, node.to);
  const match = /^<iframe\b.*?src="([^"]+)".*?>.*?<\/iframe>$/is.exec(block);
  if (match === null) return undefined;
  return new IFrameWidget(match[1], node.node);
}

export const iframesBlockWidgets = { shouldHandleNode, createWidget };
export const renderIframes = [renderBlockWidgets(iframesBlockWidgets)];
