// Progressive enhancement for the Markdown preview:
// - KaTeX for `$...$` inline and `$$...$$` display math in text nodes.
// - Mermaid for fenced ```mermaid blocks (Goldmark and local fallback forms).
//
// Both libraries are loaded through dynamic imports so they stay out of the
// main bundle. All DOM writes are guarded by a generation/doc/text/theme check
// so stale async renders can never overwrite a newer document or theme.

import { parsePandocAttributes } from './wysiwyg/pandocAttributes';

export interface MarkdownEnhanceContext {
  docId: string;
  source: string;
  dark: boolean;
}

export interface MarkdownEnhancer {
  schedule(root: HTMLElement, ctx: MarkdownEnhanceContext): void;
  reset(): void;
}

export type MathSegment =
  | { kind: 'text'; value: string }
  | { kind: 'math'; tex: string; raw: string; display: boolean };

const INLINE_MATH_PLACEHOLDER_START = '\uE000M';

/**
 * Split a text node into plain text and math segments.
 * Escaped `\$` is left untouched; inline math never crosses a newline and
 * follows the common `$...$` whitespace/punctuation conventions so currency
 * such as "$5 and $10" is not turned into math.
 */
export function splitMathSegments(text: string): MathSegment[] {
  const parts: MathSegment[] = [];
  let buffer = '';
  let i = 0;

  const flush = () => {
    if (buffer) {
      parts.push({ kind: 'text', value: buffer });
      buffer = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length && text[i + 1] === '$') {
      buffer += text.slice(i, i + 2);
      i += 2;
      continue;
    }

    if (ch !== '$') {
      buffer += ch;
      i += 1;
      continue;
    }

    if (text[i + 1] === '$') {
      // Display math: $$...$$ (may span lines inside the same text node).
      let j = i + 2;
      let close = -1;
      while (j < text.length - 1) {
        if (text[j] === '\\' && text[j + 1] === '$') {
          j += 2;
          continue;
        }
        if (text[j] === '$' && text[j + 1] === '$') {
          close = j;
          break;
        }
        j += 1;
      }
      if (close !== -1) {
        const raw = text.slice(i + 2, close);
        if (raw.trim() !== '') {
          flush();
          parts.push({ kind: 'math', tex: raw.trim(), raw, display: true });
          i = close + 2;
          continue;
        }
      }
      buffer += '$$';
      i += 2;
      continue;
    }

    // Inline math: $...$ on a single line, not padded with whitespace.
    const next = text[i + 1];
    if (next !== undefined && !/\s/.test(next)) {
      let j = i + 1;
      let close = -1;
      while (j < text.length) {
        const c = text[j];
        if (c === '\n' || c === '\r') break;
        if (c === '\\' && j + 1 < text.length) {
          j += 2;
          continue;
        }
        if (c === '$') {
          if (j > i + 1 && !/\s/.test(text[j - 1])) close = j;
          break;
        }
        j += 1;
      }
      if (close !== -1) {
        const raw = text.slice(i + 1, close);
        flush();
        parts.push({ kind: 'math', tex: raw, raw, display: false });
        i = close + 1;
        continue;
      }
    }

    buffer += '$';
    i += 1;
  }

  flush();
  return parts;
}

export function escapeMathPlaceholder(index: number): string {
  return `${INLINE_MATH_PLACEHOLDER_START}${index}\uE001`;
}

export const MATH_PLACEHOLDER_RE = /\uE000M(\d+)\uE001/g;

let katexPromise: Promise<typeof import('katex')> | null = null;
function loadKatex(): Promise<typeof import('katex')> {
  if (!katexPromise) katexPromise = import('katex');
  return katexPromise;
}

let mermaidPromise: Promise<typeof import('mermaid')> | null = null;
function loadMermaid(): Promise<typeof import('mermaid')> {
  if (!mermaidPromise) mermaidPromise = import('mermaid');
  return mermaidPromise;
}

interface MathPlan {
  node: Text;
  segments: MathSegment[];
}

function collectMathPlans(root: HTMLElement): MathPlan[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = (node as Text).parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (
        parent.closest(
          'pre, code, script, style, textarea, .katex, .katex-display, .md-mermaid',
        )
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }

  const plans: MathPlan[] = [];
  for (const node of textNodes) {
    const text = node.nodeValue ?? '';
    if (!text.includes('$')) continue;
    const segments = splitMathSegments(text);
    if (segments.some((s) => s.kind === 'math')) {
      plans.push({ node, segments });
    }
  }
  return plans;
}

function applyMathPlans(
  plans: MathPlan[],
  renderToString: typeof import('katex').renderToString,
  isCurrent: () => boolean,
): void {
  for (const plan of plans) {
    if (!isCurrent()) return;
    const parent = plan.node.parentNode;
    if (!parent || !plan.node.isConnected) continue;

    const fragment = document.createDocumentFragment();
    for (const segment of plan.segments) {
      if (segment.kind === 'text') {
        fragment.appendChild(document.createTextNode(segment.value));
        continue;
      }
      try {
        const html = renderToString(segment.tex, {
          displayMode: segment.display,
          throwOnError: false,
          strict: 'ignore',
          trust: false,
        });
        const template = document.createElement('template');
        template.innerHTML = html;
        fragment.appendChild(template.content);
      } catch {
        const literal = segment.display ? `$$${segment.raw}$$` : `$${segment.raw}$`;
        fragment.appendChild(document.createTextNode(literal));
      }
    }
    parent.replaceChild(fragment, plan.node);
  }
}

interface MermaidBlock {
  container: HTMLElement;
  source: string;
}

let mermaidRenderSeq = 0;

function hashDocId(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function collectMermaidBlocks(root: HTMLElement, docId: string): MermaidBlock[] {
  const blocks: MermaidBlock[] = [];
  const seen = new Set<HTMLElement>();

  // Containers from a previous enhancement pass (theme change / rerender).
  root.querySelectorAll<HTMLElement>('.md-mermaid').forEach((el) => {
    const source = el.dataset.mermaidSource;
    if (source === undefined) return;
    if (!el.id) el.id = `md-mermaid-${hashDocId(docId)}-${blocks.length}`;
    blocks.push({ container: el, source });
    seen.add(el);
  });

  const rawPres = new Set<HTMLPreElement>();
  root.querySelectorAll<HTMLPreElement>('pre.mermaid').forEach((pre) => rawPres.add(pre));
  root.querySelectorAll<HTMLElement>('pre > code.language-mermaid').forEach((code) => {
    const pre = code.closest('pre');
    if (pre) rawPres.add(pre as HTMLPreElement);
  });

  let index = blocks.length;
  for (const pre of rawPres) {
    const source = pre.textContent ?? '';
    const container = document.createElement('div');
    container.className = 'md-mermaid';
    container.id = `md-mermaid-${hashDocId(docId)}-${index}`;
    index += 1;
    container.dataset.mermaidSource = source;

    const pending = document.createElement('pre');
    pending.className = 'md-mermaid-pending';
    pending.textContent = source;
    container.appendChild(pending);

    pre.replaceWith(container);
    seen.add(container);
    blocks.push({ container, source });
  }

  return blocks;
}

function cleanupMermaidTemp(renderId: string): void {
  // Mermaid creates temporary measurement nodes in the document body. On
  // errors they can be left behind; remove only ids derived from our own
  // render-scoped id (never the persistent .md-mermaid container).
  for (const id of [renderId, `d${renderId}`]) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('md-mermaid')) {
      el.remove();
    }
  }
}

function showMermaidFallback(container: HTMLElement, source: string, message: string): void {
  const pre = document.createElement('pre');
  pre.className = 'md-mermaid-error';
  pre.textContent = message ? `Mermaid diagram error: ${message}\n\n${source}` : source;
  container.replaceChildren(pre);
  container.classList.remove('md-mermaid-rendered');
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

async function renderMermaidBlock(
  mermaid: (typeof import('mermaid'))['default'],
  block: MermaidBlock,
  isCurrent: () => boolean,
): Promise<void> {
  const { container, source } = block;
  if (!source.trim()) {
    if (isCurrent()) showMermaidFallback(container, source, 'Empty diagram');
    return;
  }
  mermaidRenderSeq += 1;
  const renderId = `${container.id}-r${mermaidRenderSeq}`;
  try {
    const result = await mermaid.render(renderId, source);
    cleanupMermaidTemp(renderId);
    if (!isCurrent() || !container.isConnected) return;
    if (!result || typeof result.svg !== 'string' || !result.svg.trim()) {
      throw new Error('Renderer produced empty output');
    }
    container.innerHTML = result.svg;
    container.classList.add('md-mermaid-rendered');
    if (typeof result.bindFunctions === 'function') {
      try {
        result.bindFunctions(container);
      } catch {
        // Optional interaction bindings must not hide a rendered diagram.
      }
    }
  } catch (err) {
    cleanupMermaidTemp(renderId);
    if (!isCurrent() || !container.isConnected) return;
    showMermaidFallback(container, source, errorMessage(err));
  }
}

// ── Structural transforms bringing the preview to editor parity ────────────
// The side preview receives Goldmark HTML, which knows nothing about
// admonitions, Pandoc spans/divs, highlight or citation chips. These DOM
// transforms run on every fresh render (innerHTML is replaced each time), so
// they are naturally idempotent across theme-only re-runs.

function splitTextNodes(
  root: HTMLElement,
  pattern: RegExp,
  makeNode: (m: RegExpExecArray) => Node,
  skip: (el: HTMLElement) => boolean,
): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = (node as Text).parentElement;
      if (!parent || skip(parent)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    nodes.push(current as Text);
    current = walker.nextNode();
  }
  for (const node of nodes) {
    const text = node.nodeValue ?? '';
    pattern.lastIndex = 0;
    if (!pattern.test(text)) continue;
    pattern.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      frag.appendChild(makeNode(m));
      last = m.index + m[0].length;
      if (m[0].length === 0) pattern.lastIndex += 1;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode?.replaceChild(frag, node);
  }
}

const INLINE_SKIP = 'pre, code, script, style, textarea, .katex, .katex-display, .md-mermaid, figure, .citeproc-citation';

function transformInlineText(root: HTMLElement): void {
  const skipBase = (el: HTMLElement) => el.closest(INLINE_SKIP) !== null;
  const skipLink = (el: HTMLElement) => skipBase(el) || el.closest('a') !== null;

  // Bracketed citations [@key, p. 1] -> citation chip
  splitTextNodes(
    root,
    /\[(@[^\]\n]+)\]/g,
    (m) => {
      const span = document.createElement('span');
      span.className = 'citeproc-citation';
      span.textContent = m[0];
      return span;
    },
    skipLink,
  );

  // Pandoc spans [text]{.class #id} -> styled span
  splitTextNodes(
    root,
    /\[([^\]\n]+)\]\{([^{}]+)\}/g,
    (m) => {
      const span = document.createElement('span');
      const classes: string[] = [];
      for (const token of (m[2] ?? '').trim().split(/\s+/)) {
        if (token.startsWith('.') && token.length > 1) classes.push(token.slice(1));
        else if (token.startsWith('#') && token.length > 1) span.id = token.slice(1);
      }
      if (classes.length > 0) span.className = classes.join(' ').trim();
      span.textContent = m[1];
      return span;
    },
    skipLink,
  );

  // Highlight ==text== -> <mark>
  splitTextNodes(
    root,
    /==([^=\n]+)==/g,
    (m) => {
      const mark = document.createElement('mark');
      mark.textContent = m[1];
      return mark;
    },
    skipBase,
  );

  // Inline citations @key -> citation chip
  splitTextNodes(
    root,
    /(?<![\w@.])(@[\w][\w:.#$%&\-+?<>~/]*)/g,
    (m) => {
      const span = document.createElement('span');
      span.className = 'citeproc-citation';
      span.textContent = m[0];
      return span;
    },
    skipLink,
  );
}

const ADMONITION_KEYWORDS = ['note', 'tip', 'important', 'warning', 'caution'];

function transformAdmonitions(root: HTMLElement): void {
  for (const quote of Array.from(root.querySelectorAll('blockquote'))) {
    const firstP = quote.querySelector(':scope > p') ?? quote.querySelector('p');
    if (!firstP) continue;
    const full = firstP.textContent ?? '';
    const m = /^\s*\[!(note|tip|important|warning|caution)\]\s*(.*)$/i.exec(full.split('\n')[0]);
    if (!m) continue;
    const kw = m[1].toLowerCase();
    const customTitle = (m[2] ?? '').trim();
    const title = customTitle || kw.charAt(0).toUpperCase() + kw.slice(1);

    // Strip the marker (and any same-line custom title) from the source.
    const walker = document.createTreeWalker(firstP, NodeFilter.SHOW_TEXT);
    const firstText = walker.nextNode() as Text | null;
    if (firstText) {
      const value = firstText.nodeValue ?? '';
      const strip = /^\s*\[!(?:note|tip|important|warning|caution)\][^\n]*/i.exec(value);
      if (strip) firstText.nodeValue = value.slice(strip[0].length).replace(/^\s+/, '');
    }
    if ((firstP.textContent ?? '').trim() === '') firstP.remove();

    const div = document.createElement('div');
    div.className = `admonition-wrapper ${kw}`;
    const titleSpan = document.createElement('span');
    titleSpan.className = 'cm-admonition-title';
    titleSpan.textContent = title;
    div.appendChild(titleSpan);
    while (quote.firstChild) div.appendChild(quote.firstChild);
    quote.replaceWith(div);
  }
}

interface PandocAttrs {
  id: string;
  classes: string[];
}

function parsePandocAttrs(text: string): PandocAttrs {
  const attrs: PandocAttrs = { id: '', classes: [] };
  let body = text.trim();
  if (body.startsWith('{') && body.endsWith('}')) body = body.slice(1, -1).trim();
  for (const token of body.split(/\s+/)) {
    if (!token) continue;
    if (token.startsWith('.') && token.length > 1) attrs.classes.push(token.slice(1));
    else if (token.startsWith('#') && token.length > 1) attrs.id = token.slice(1);
    else if (/^[\w-]+$/.test(token)) attrs.classes.push(token);
  }
  return attrs;
}

function pandocDivMarker(el: Element): { closing: boolean; attrsText: string } | null {
  if (el.tagName !== 'P') return null;
  const text = el.textContent ?? '';
  const lines = text.split('\n');
  const first = (lines[0] ?? '').trim();
  const m = /^:::\s*(.*)$/.exec(first);
  if (!m) return null;
  const rest = lines.slice(1).join('\n').trim();
  if (rest !== '') return null; // marker must be alone on its line
  const attrsText = (m[1] ?? '').trim();
  return { closing: attrsText === '', attrsText };
}

function transformPandocDivsIn(container: HTMLElement): void {
  let guard = 0;
  let idx = 0;
  while (idx < container.childNodes.length && guard < 1000) {
    guard += 1;
    const child = container.childNodes[idx];
    if (!(child instanceof HTMLElement)) {
      idx += 1;
      continue;
    }
    const marker = pandocDivMarker(child);
    if (!marker || marker.closing) {
      idx += 1;
      continue;
    }
    // Collect following siblings up to the closing ::: paragraph.
    const collected: Node[] = [];
    let j = idx + 1;
    let closingEl: HTMLElement | null = null;
    while (j < container.childNodes.length) {
      const sib = container.childNodes[j];
      if (sib instanceof HTMLElement) {
        const sm = pandocDivMarker(sib);
        if (sm?.closing) {
          closingEl = sib;
          break;
        }
      }
      collected.push(sib);
      j += 1;
    }
    if (!closingEl) {
      idx += 1;
      continue;
    }
    const attrs = parsePandocAttrs(marker.attrsText);
    const div = document.createElement('div');
    if (attrs.id) div.id = attrs.id;
    if (attrs.classes.length > 0) div.className = attrs.classes.join(' ');
    for (const node of collected) div.appendChild(node);
    container.insertBefore(div, child);
    child.remove();
    closingEl.remove();
    transformPandocDivsIn(div);
    idx += 1;
  }
}

function transformPandocDivs(root: HTMLElement): void {
  transformPandocDivsIn(root);
}

// Stamp each rendered heading with its source line number so editor and
// preview can synchronize heading-to-heading (H1 ↔ same H1, in source
// order) at identical screen heights regardless of zoom, font size or
// differing widget heights. Headings are matched by exact normalized text
// in document order — unambiguous unlike free-form block signatures.
function stampHeadingLines(root: HTMLElement, source: string): void {
  const normalize = (s: string): string =>
    s.replace(/[*_`~[\]]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const srcHeads: { line: number; text: string }[] = [];
  let inFence = false;
  const srcLines = source.split('\n');
  for (let i = 0; i < srcLines.length; i += 1) {
    const ln = srcLines[i] ?? '';
    if (/^\s*```/.test(ln)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(ln);
    if (m) srcHeads.push({ line: i + 1, text: normalize(m[1]) });
  }
  if (srcHeads.length === 0) return;
  const htmlHeads = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));
  let si = 0;
  for (const h of htmlHeads) {
    const t = normalize(h.textContent ?? '');
    let found = -1;
    for (let k = si; k < srcHeads.length; k += 1) {
      if (srcHeads[k].text === t) {
        found = k;
        break;
      }
    }
    if (found >= 0) {
      h.dataset.sourceLine = String(srcHeads[found].line);
      si = found + 1;
    }
  }
}

// Pandoc image size attributes ({width=160px}) arrive from Goldmark as a
// literal text node after the <img>. Apply them as sizing and remove the text.
function applyImageAttributes(root: HTMLElement): void {
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    const next = img.nextSibling;
    if (!next || next.nodeType !== Node.TEXT_NODE) continue;
    const text = next.nodeValue ?? '';
    const m = /^\s*\{([^{}]+)\}\s*$/.exec(text);
    if (!m) continue;
    try {
      const attrs = parsePandocAttributes(`{${m[1]}}`);
      const normalizeSize = (size?: string): string | undefined =>
        size !== undefined && /[\d.]+(?:cm|mm|in|px|pt|pc|em|ex|ch|rem|vw|vh|vmin|vmax|%)/i.test(size)
          ? size.toLowerCase()
          : undefined;
      const w = normalizeSize(attrs.properties?.width);
      const h = normalizeSize(attrs.properties?.height);
      if (w !== undefined) img.style.maxWidth = `min(${w}, 100%)`;
      if (h !== undefined) img.style.maxHeight = `min(${h}, 100vh)`;
    } catch {
      /* keep the image as-is */
    }
    next.remove();
  }
}

// ── Local image resolution ──────────────────────────────────────────────────
// Goldmark emits relative <img src="assets/..."> which 404s in the preview
// (the editor resolves the same paths through the backend). Resolve relative
// sources to data URLs via the document-confined image endpoint.

let apiPromise: Promise<typeof import('./api')> | null = null;
function loadApi(): Promise<typeof import('./api')> {
  if (!apiPromise) apiPromise = import('./api');
  return apiPromise;
}

const previewImageCache = new Map<string, string>();
let previewImageCacheDoc = '';

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

async function resolvePreviewImages(
  root: HTMLElement,
  ctx: MarkdownEnhanceContext,
  isCurrent: () => boolean,
): Promise<void> {
  const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img'));
  const missing: HTMLImageElement[] = [];
  for (const img of imgs) {
    const src = img.getAttribute('src') ?? '';
    if (!src || /^(data:|blob:|https?:\/\/|\/)/i.test(src)) continue;
    if (img.dataset.resolvedSrc === src) continue;
    if (previewImageCacheDoc !== ctx.docId) {
      previewImageCacheDoc = ctx.docId;
      previewImageCache.clear();
    }
    const cached = previewImageCache.get(`${ctx.docId}\n${src}`);
    if (cached) {
      img.dataset.resolvedSrc = src;
      img.src = cached;
      continue;
    }
    missing.push(img);
  }
  if (missing.length === 0) return;

  let api: typeof import('./api');
  try {
    api = await loadApi();
  } catch {
    return;
  }

  await Promise.all(
    missing.map(async (img) => {
      if (!isCurrent()) return;
      const src = img.getAttribute('src') ?? '';
      const candidates = [...new Set([safeDecode(src), src])];
      for (const candidate of candidates) {
        try {
          const dataUrl = await api.readDocumentImage(ctx.docId, candidate);
          if (!dataUrl) continue;
          if (!isCurrent()) return;
          previewImageCache.set(`${ctx.docId}\n${src}`, dataUrl);
          img.dataset.resolvedSrc = src;
          img.src = dataUrl;
          return;
        } catch {
          /* try the next candidate */
        }
      }
    }),
  );
}

export function createMarkdownEnhancer(): MarkdownEnhancer {
  let generation = 0;
  let timer: number | undefined;
  let pendingRoot: HTMLElement | null = null;
  let pendingCtx: MarkdownEnhanceContext | null = null;
  let activeCtx: MarkdownEnhanceContext | null = null;
  let activeGen = 0;

  const isCurrentRun = (
    gen: number,
    ctx: MarkdownEnhanceContext,
  ): boolean =>
    activeGen === gen &&
    generation === gen &&
    activeCtx !== null &&
    activeCtx.docId === ctx.docId &&
    activeCtx.source === ctx.source &&
    activeCtx.dark === ctx.dark;

  const runEnhance = async (
    root: HTMLElement,
    ctx: MarkdownEnhanceContext,
    gen: number,
  ): Promise<void> => {
    const isCurrent = () => isCurrentRun(gen, ctx) && root.isConnected;
    if (!isCurrent()) return;

    transformAdmonitions(root);
    transformPandocDivs(root);
    transformInlineText(root);
    applyImageAttributes(root);
    stampHeadingLines(root, ctx.source);
    await resolvePreviewImages(root, ctx, isCurrent);
    if (!isCurrent()) return;

    const mermaidBlocks = collectMermaidBlocks(root, ctx.docId);
    const mathPlans = collectMathPlans(root);

    const katexPromise = mathPlans.length > 0 ? loadKatex() : null;
    const mermaidPromise = mermaidBlocks.length > 0 ? loadMermaid() : null;

    if (katexPromise) {
      try {
        const katex = await katexPromise;
        if (!isCurrent()) return;
        applyMathPlans(mathPlans, katex.renderToString, isCurrent);
      } catch {
        // KaTeX failed to load/render: keep the original math text in place.
      }
    }

    if (mermaidPromise) {
      let mermaid: (typeof import('mermaid'))['default'] | null = null;
      try {
        const mod = await mermaidPromise;
        if (!isCurrent()) return;
        mermaid = mod.default ?? mod;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: ctx.dark ? 'dark' : 'default',
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        });
      } catch (err) {
        if (!isCurrent()) return;
        for (const block of mermaidBlocks) {
          if (!isCurrent() || !block.container.isConnected) return;
          showMermaidFallback(block.container, block.source, errorMessage(err));
        }
        return;
      }

      for (const block of mermaidBlocks) {
        if (!isCurrent()) return;
        if (!block.container.isConnected || !root.contains(block.container)) continue;
        await renderMermaidBlock(mermaid, block, isCurrent);
      }
    }

    // Heights have settled (math/Mermaid/images): let scroll sync re-align
    // the preview to the editor anchor with final measurements.
    if (isCurrent()) {
      window.dispatchEvent(new CustomEvent('littera:preview-settled'));
    }
  };

  const schedule = (root: HTMLElement, ctx: MarkdownEnhanceContext): void => {
    if (timer !== undefined) window.clearTimeout(timer);
    generation += 1;
    const gen = generation;
    pendingRoot = root;
    pendingCtx = { ...ctx };
    activeCtx = pendingCtx;
    activeGen = gen;
    timer = window.setTimeout(() => {
      timer = undefined;
      const runRoot = pendingRoot;
      const runCtx = pendingCtx;
      pendingRoot = null;
      pendingCtx = null;
      if (!runRoot || !runCtx) return;
      void runEnhance(runRoot, runCtx, gen);
    }, 0);
  };

  const reset = (): void => {
    generation += 1;
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    pendingRoot = null;
    pendingCtx = null;
    activeCtx = null;
    activeGen = 0;
  };

  return { schedule, reset };
}
