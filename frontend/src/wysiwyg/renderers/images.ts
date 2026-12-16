/**
 * Inline image renderer: replaces `![alt](url)` / reference images with a
 * real <figure> preview, editable caption, size info and open-externally
 * control. Local/relative image paths are resolved through the Go backend.
 * Ported from Zettlr's `render-images.ts` (GNU GPL v3).
 */

import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { syntaxTree } from '@codemirror/language';
import { openExternalUrl, readDocumentImage } from '../../api';
import { getEditorConfig } from '../config';
import { parsePandocAttributes, type ParsedPandocAttributes } from '../pandocAttributes';
import clickAndSelect from './clickAndSelect';
import { renderInlineWidgets } from './base';

const IMAGE_HEIGHT_CACHE = new Map<string, number>();
let imageLoadSeq = 0;

function isDataUrl(url: string): boolean {
  return /^data:[a-zA-Z0-9/;=]+(?:;base64){0,1},.+/.exec(url) !== null;
}

function isRemoteUrl(url: string): boolean {
  return /^(?:https?:|blob:|data:)/i.test(url);
}

function normalizeSize(size?: string): string | undefined {
  if (size === undefined || !/[\d.]+(?:cm|mm|in|px|pt|pc|em|ex|ch|rem|vw|vh|vmin|vmax|%)/i.test(size)) {
    return undefined;
  }
  return size.toLowerCase();
}

async function resolveImageSrc(docId: string, source: string): Promise<string> {
  if (isRemoteUrl(source)) return source;
  if (!docId) return source;
  const attempts = [source];
  try {
    const decoded = decodeURIComponent(source);
    if (decoded !== source) attempts.push(decoded);
  } catch {
    /* keep original */
  }
  for (const candidate of attempts) {
    try {
      const dataUrl = await readDocumentImage(docId, candidate);
      if (dataUrl) return dataUrl;
    } catch {
      /* try next candidate */
    }
  }
  return source;
}

class ImageWidget extends WidgetType {
  constructor(
    readonly node: SyntaxNode,
    readonly imageTitle: string,
    readonly imageUrl: string,
    readonly altText: string,
    readonly isReferenceStyleImage: boolean,
    readonly data: ParsedPandocAttributes,
    readonly attributesText: string,
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return (
      this.imageTitle === other.imageTitle &&
      this.imageUrl === other.imageUrl &&
      this.altText === other.altText &&
      this.isReferenceStyleImage === other.isReferenceStyleImage &&
      this.attributesText === other.attributesText
    );
  }

  get estimatedHeight(): number {
    return IMAGE_HEIGHT_CACHE.get(this.imageUrl) ?? -1;
  }

  toDOM(view: EditorView): HTMLElement {
    const figure = document.createElement('figure');
    figure.classList.add('image-preview');
    figure.dataset.attributesText = this.attributesText;

    const normWidth = normalizeSize(this.data.properties?.width);
    const normHeight = normalizeSize(this.data.properties?.height);
    const maxWidth = normWidth !== undefined ? `min(${normWidth}, 100%)` : '100%';
    const maxHeight = normHeight !== undefined ? `min(${normHeight}, 100vh)` : '100vh';
    figure.style.maxWidth = maxWidth;
    figure.style.maxHeight = maxHeight;

    // ── IMG ────────────────────────────────────────────────────────────────
    const img = document.createElement('img');
    img.style.maxWidth = maxWidth;
    img.style.maxHeight = maxHeight;
    img.alt = this.altText;
    img.title = this.imageTitle;
    img.dataset.from = String(this.node.from);
    img.dataset.to = String(this.node.to);
    img.dataset.originalUrl = this.imageUrl;
    img.dataset.title = this.imageTitle;

    // ── CAPTION ────────────────────────────────────────────────────────────
    const caption = document.createElement('figcaption');
    caption.textContent = this.imageTitle.replace(/\\"/g, '"');

    // ── OPEN EXTERNALLY ────────────────────────────────────────────────────
    const openExternally = document.createElement('span');
    openExternally.classList.add('open-externally-button');
    openExternally.title = 'Open image externally';
    openExternally.textContent = '↗';
    openExternally.addEventListener('click', (event) => {
      event.stopPropagation();
      if (isDataUrl(img.dataset.originalUrl ?? '')) return;
      void openExternalUrl(img.dataset.originalUrl ?? '').catch(() => {});
    });

    // ── SIZE ───────────────────────────────────────────────────────────────
    const size = document.createElement('span');
    size.classList.add('image-size-info');

    figure.appendChild(img);
    figure.appendChild(caption);
    figure.appendChild(openExternally);
    figure.appendChild(size);

    const updateCaptionFunction = (event: KeyboardEvent | FocusEvent): void => {
      if (event instanceof KeyboardEvent && event.key !== 'Enter') return;
      const from = Number(img.dataset.from);
      const to = Number(img.dataset.to);
      if (!Number.isFinite(from) || !Number.isFinite(to)) return;
      event.preventDefault();
      event.stopPropagation();
      const newCaption = (caption.textContent ?? '').trim().replace(/"/g, '\\"');
      const newImageTag = `![${newCaption}](${img.dataset.originalUrl ?? ''} "${newCaption}")${this.attributesText}`;
      view.dispatch({ changes: { from, to, insert: newImageTag } });
    };

    if (!this.isReferenceStyleImage) {
      caption.contentEditable = 'true';
      caption.addEventListener('keydown', updateCaptionFunction);
      caption.addEventListener('focusout', updateCaptionFunction);
    } else {
      caption.style.cursor = 'not-allowed';
    }

    const revealControls = (): void => {
      const rect = figure.getBoundingClientRect();
      const show = rect.width >= 256 && rect.height >= 128;
      size.style.display = show ? '' : 'none';
      caption.style.display = show ? '' : 'none';
      openExternally.style.display = show && !isDataUrl(img.dataset.originalUrl ?? '') ? '' : 'none';
    };

    img.addEventListener('click', (event) => {
      clickAndSelect(view)(event);
    });

    img.onerror = () => {
      figure.classList.add('image-error');
      img.style.display = 'none';
      const errorText = figure.querySelector('.image-error-text') ?? document.createElement('span');
      errorText.className = 'image-error-text';
      errorText.textContent = `Image not found: ${img.dataset.originalUrl ?? ''}`;
      if (!errorText.parentElement) figure.insertBefore(errorText, caption);
      caption.contentEditable = 'false';
    };

    img.onload = () => {
      figure.classList.remove('image-error');
      img.style.display = '';
      img.title = `${(img.dataset.title ?? '').replace(/\\"/g, '"')} (${img.naturalWidth}x${img.naturalHeight}px)`;
      size.innerHTML = `${img.naturalWidth}&times;${img.naturalHeight}`;
      revealControls();
      const { width, height } = figure.getBoundingClientRect();
      IMAGE_HEIGHT_CACHE.set(img.dataset.originalUrl ?? this.imageUrl, height);
    };

    // Load the image asynchronously (local paths go through the Go backend).
    const token = ++imageLoadSeq;
    img.dataset.loadToken = String(token);
    const cfg = getEditorConfig(view.state);
    void resolveImageSrc(cfg.docId, this.imageUrl)
      .then((resolved) => {
        if (img.dataset.loadToken !== String(token)) return;
        img.src = resolved;
      })
      .catch(() => {
        img.onerror?.(new Event('error'));
      });

    return figure;
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    try {
      if (dom.dataset.attributesText !== this.attributesText) return false;
      const img = dom.querySelector('img') as HTMLImageElement | null;
      if (!img) return false;
      img.dataset.from = String(this.node.from);
      img.dataset.to = String(this.node.to);
      img.dataset.originalUrl = this.imageUrl;
      img.dataset.title = this.imageTitle;

      const caption = dom.querySelector('figcaption');
      if (caption && caption.textContent !== this.imageTitle.replace(/\\"/g, '"')) {
        caption.textContent = this.imageTitle.replace(/\\"/g, '"');
      }
      const token = ++imageLoadSeq;
      img.dataset.loadToken = String(token);
      const cfg = getEditorConfig(view.state);
      void resolveImageSrc(cfg.docId, this.imageUrl)
        .then((resolved) => {
          if (img.dataset.loadToken !== String(token)) return;
          if (img.src !== resolved) img.src = resolved;
        })
        .catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function shouldHandleNode(node: SyntaxNodeRef): boolean {
  return node.type.name === 'Image';
}

function createWidget(state: EditorState, node: SyntaxNodeRef): ImageWidget | undefined {
  const marks = node.node.getChildren('LinkMark');
  if (marks.length < 2) return undefined;
  const alt = state.sliceDoc(marks[0].to, marks[1].from);
  const labelNode = node.node.getChild('LinkLabel');

  if (labelNode !== null) {
    // Reference-style image: resolve the matching LinkReference URL.
    const label = state.sliceDoc(labelNode.from, labelNode.to).toLowerCase();
    let imageWidget: ImageWidget | undefined;
    syntaxTree(state).iterate({
      enter: (ref) => {
        if (imageWidget !== undefined) return false;
        if (ref.name !== 'LinkReference') return;
        const refLabel = ref.node.getChild('LinkLabel');
        if (refLabel === null) return;
        if (state.sliceDoc(refLabel.from, refLabel.to).toLowerCase() !== label) return;
        const urlNode = ref.node.getChild('URL');
        if (urlNode === null) return;
        const url = state.sliceDoc(urlNode.from, urlNode.to);
        if (url === '<>') return;
        const titleNode = ref.node.getChild('LinkTitle');
        let title = titleNode === null ? alt : state.sliceDoc(titleNode.from, titleNode.to);
        if (titleNode !== null && ((title.startsWith('"') && title.endsWith('"')) || (title.startsWith("'") && title.endsWith("'")))) {
          title = title.substring(1, title.length - 1);
        }
        imageWidget = new ImageWidget(node.node, title, url, alt, true, {}, '');
      },
    });
    return imageWidget;
  }

  // Inline image: the final URL child after the alt text is the image target.
  const urls = node.node.getChildren('URL');
  const urlNode = urls.filter((u) => u.from > marks[1].from).pop();
  if (urlNode === undefined) return undefined;
  if (state.sliceDoc(node.from, node.to).includes('\n')) return undefined;

  const url = state.sliceDoc(urlNode.from, urlNode.to);
  let titleNode = node.node.getChild('LinkTitle');
  let title = titleNode === null ? alt : state.sliceDoc(titleNode.from, titleNode.to);
  if (titleNode !== null && ((title.startsWith('"') && title.endsWith('"')) || (title.startsWith("'") && title.endsWith("'")))) {
    title = title.substring(1, title.length - 1);
  }

  let data: ParsedPandocAttributes = {};
  let attributesText = '';
  const nextSibling = node.node.nextSibling;
  if (nextSibling !== null && nextSibling.name === 'PandocAttribute') {
    attributesText = state.sliceDoc(nextSibling.from, nextSibling.to);
    try {
      data = parsePandocAttributes(attributesText);
    } catch {
      data = {};
      attributesText = '';
    }
  }
  return new ImageWidget(node.node, title, url, alt, false, data, attributesText);
}

export const renderImages = renderInlineWidgets(shouldHandleNode, createWidget);
