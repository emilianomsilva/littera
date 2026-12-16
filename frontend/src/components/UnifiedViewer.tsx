import { For, Show, createEffect, onCleanup, onMount, untrack } from 'solid-js';
import { BookOpen, List, Moon, ZoomIn, ZoomOut, Image as ImageIcon } from 'lucide-solid';
import type { DocFile } from '../data';
import type { ThemeTokens } from '../themes';
import { openExternalUrl, renderMarkdown } from '../api';
import { attachScrollSync, resyncFrom, syncScrollFraction, syncScrollTop } from '../scrollSync';
import {
  createMarkdownEnhancer,
  escapeMathPlaceholder,
  MATH_PLACEHOLDER_RE,
  splitMathSegments,
  type MarkdownEnhanceContext,
} from '../markdownEnhance';

interface UnifiedViewerProps {
  doc: DocFile | null;
  theme: ThemeTokens;
  zoom: number;
  darkPage: boolean;
  readingMode: boolean;
  typstSvg?: string | null;
  typstCompiling?: boolean;
  typstDiags?: { line: number; column: number; message: string; severity: string }[];
  onGotoLine?: (line: number) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenTag?: (tag: string) => void;
  onZoomChange: (next: number) => void;
  onToggleDarkPage: () => void;
  onToggleReadingMode: () => void;
  onOpenToc: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:text/html')) {
    return '#';
  }
  return escapeHtml(trimmed);
}

function sanitizeHtml(dirty: string): string {
  if (typeof DOMParser === 'undefined') return dirty;
  const parser = new DOMParser();
  const doc = parser.parseFromString(dirty, 'text/html');
  const blockedTags = ['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form'];
  for (const tag of blockedTags) {
    doc.querySelectorAll(tag).forEach((el) => el.remove());
  }
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === 'href' || name === 'src' || name === 'xlink:href') &&
          (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))) {
        el.setAttribute(attr.name, '#');
      }
    }
  });
  return doc.body.innerHTML;
}

// ── YAML frontmatter -> metadata card (mirrors backend-go/pkg/markdown) ────

interface FmPair { key: string; value: string }
interface FmItem { text: string; pairs: FmPair[] }
interface FmEntry { key: string; kind: 'scalar' | 'list' | 'map'; scalar: string; items: FmItem[]; pairs: FmPair[] }

function fmIndent(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 2;
    else break;
  }
  return n;
}

function fmParseKV(s: string): { key: string; val: string } | null {
  const idx = s.indexOf(':');
  if (idx <= 0) return null;
  if (idx + 1 < s.length && s[idx + 1] !== ' ' && s[idx + 1] !== '\t') return null;
  const key = s.slice(0, idx).trim();
  if (!key) return null;
  return { key, val: s.slice(idx + 1).trim() };
}

function fmStripComment(s: string): string {
  const i = s.indexOf(' #');
  return i >= 0 ? s.slice(0, i).trim() : s.trim();
}

function fmUnquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return fmStripComment(t);
}

function fmSplitInlineList(s: string): string[] {
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let escaped = false;
  for (const ch of inner) {
    if (escaped) { cur += ch; escaped = false; continue; }
    if (ch === '\\' && quote === '"') { cur += ch; escaped = true; continue; }
    if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ',') { out.push(fmUnquote(cur)); cur = ''; continue; }
    cur += ch;
  }
  out.push(fmUnquote(cur));
  return out;
}

function parseFrontmatterLines(rawLines: string[]): FmEntry[] {
  const lines = rawLines.map((l) => l.replace(/\r$/, ''));
  const entries: FmEntry[] = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) { i += 1; continue; }
    const kv = fmParseKV(trimmed);
    if (fmIndent(raw) > 3 || !kv) {
      const last = entries[entries.length - 1];
      if (last?.kind === 'scalar' && last.scalar) last.scalar += ' ' + fmStripComment(trimmed);
      i += 1;
      continue;
    }
    const entry: FmEntry = { key: kv.key, kind: 'scalar', scalar: '', items: [], pairs: [] };
    const val = kv.val;
    i += 1;

    if (/^[>|][+-]?$/.test(val)) {
      const folded = val.startsWith('>');
      const parts: string[] = [];
      let blockIndent = -1;
      while (i < lines.length) {
        const lraw = lines[i];
        const lt = lraw.trim();
        if (lt === '') { parts.push(''); i += 1; continue; }
        const ind = fmIndent(lraw);
        if (blockIndent < 0) blockIndent = ind;
        if (ind < blockIndent) break;
        parts.push(lraw.slice(Math.min(blockIndent, lraw.length)).trimEnd());
        i += 1;
      }
      while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
      entry.scalar = folded ? parts.filter(Boolean).join(' ') : parts.join('\n');
      entries.push(entry);
      continue;
    }

    if (val.startsWith('[') && val.endsWith(']')) {
      entry.kind = 'list';
      entry.items = fmSplitInlineList(val).map((text) => ({ text, pairs: [] }));
      entries.push(entry);
      continue;
    }

    if (val !== '') {
      entry.scalar = fmUnquote(val);
      entries.push(entry);
      continue;
    }

    let j = i;
    while (j < lines.length) {
      const t = lines[j].trim();
      if (t === '' || t.startsWith('#')) { j += 1; continue; }
      break;
    }
    if (j >= lines.length || fmIndent(lines[j]) === 0) {
      entries.push(entry);
      continue;
    }
    const firstTrimmed = lines[j].trim();
    if (firstTrimmed === '-' || firstTrimmed.startsWith('- ') || firstTrimmed.startsWith('-\t')) {
      entry.kind = 'list';
      const itemIndent = fmIndent(lines[j]);
      while (i < lines.length) {
        const lraw = lines[i];
        const lt = lraw.trim();
        if (lt === '' || lt.startsWith('#')) { i += 1; continue; }
        const ind = fmIndent(lraw);
        if (ind <= 0 || ind < itemIndent) break;
        if (ind === itemIndent && (lt === '-' || lt.startsWith('- ') || lt.startsWith('-\t'))) {
          const content = lt.slice(1).trim();
          const item: FmItem = { text: '', pairs: [] };
          const ikv = fmParseKV(content);
          if (ikv) item.pairs.push({ key: ikv.key, value: fmUnquote(ikv.val) });
          else item.text = fmUnquote(content);
          entry.items.push(item);
          i += 1;
          continue;
        }
        if (ind === itemIndent) break;
        const item = entry.items[entry.items.length - 1];
        if (!item) { i += 1; continue; }
        const ikv = fmParseKV(lt);
        if (ikv && item.pairs.length > 0) item.pairs.push({ key: ikv.key, value: fmUnquote(ikv.val) });
        else if (item.pairs.length > 0) {
          const last = item.pairs[item.pairs.length - 1];
          last.value = `${last.value} ${fmStripComment(lt)}`.trim();
        } else item.text = `${item.text} ${fmStripComment(lt)}`.trim();
        i += 1;
      }
      entries.push(entry);
      continue;
    }
    if (fmParseKV(firstTrimmed)) {
      entry.kind = 'map';
      while (i < lines.length) {
        const lraw = lines[i];
        const lt = lraw.trim();
        if (lt === '' || lt.startsWith('#')) { i += 1; continue; }
        if (fmIndent(lraw) === 0) break;
        const mkv = fmParseKV(lt);
        if (mkv) entry.pairs.push({ key: mkv.key, value: fmUnquote(mkv.val) });
        else if (entry.pairs.length > 0) {
          const last = entry.pairs[entry.pairs.length - 1];
          last.value = `${last.value} ${fmStripComment(lt)}`.trim();
        }
        i += 1;
      }
      entries.push(entry);
      continue;
    }
    entries.push(entry);
  }
  return entries;
}

function fmIsTagKey(key: string): boolean {
  return ['tag', 'tags', 'keyword', 'keywords'].includes(key.trim().toLowerCase());
}

function fmItemText(item: FmItem): string {
  if (item.pairs.length > 0) {
    const vals = item.pairs.map((p) => p.value).filter(Boolean);
    return vals.length > 0 ? vals.join(' · ') : item.pairs.map((p) => p.key).join(' · ');
  }
  return item.text;
}

function renderFrontmatterCard(entries: FmEntry[]): string {
  if (entries.length === 0) return '';
  const label = entries.length === 1 ? '1 field' : `${entries.length} fields`;
  let out = `<aside class="md-frontmatter" aria-label="Document metadata">`;
  out += `<div class="md-frontmatter-head"><span class="md-frontmatter-badge">YAML</span>`;
  out += `<span class="md-frontmatter-count">${escapeHtml(label)}</span></div>`;
  out += `<dl class="md-frontmatter-list">`;
  for (const e of entries) {
    out += `<div class="md-frontmatter-row"><dt>${escapeHtml(e.key)}</dt><dd>`;
    if (e.kind === 'list') {
      out += `<span class="md-frontmatter-chips">`;
      for (const item of e.items) {
        const text = fmItemText(item);
        out += fmIsTagKey(e.key)
          ? `<a class="tag" data-tag="${escapeHtml(text)}" href="#">${escapeHtml(text)}</a>`
          : `<span class="md-frontmatter-chip">${escapeHtml(text)}</span>`;
      }
      out += `</span>`;
    } else if (e.kind === 'map') {
      out += `<dl class="md-frontmatter-sub">`;
      for (const p of e.pairs) {
        out += `<div class="md-frontmatter-row"><dt>${escapeHtml(p.key)}</dt><dd>${
          p.value ? escapeHtml(p.value) : `<span class="md-frontmatter-empty">—</span>`
        }</dd></div>`;
      }
      out += `</dl>`;
    } else if (!e.scalar) {
      out += `<span class="md-frontmatter-empty">—</span>`;
    } else if (fmIsTagKey(e.key)) {
      out += `<a class="tag" data-tag="${escapeHtml(e.scalar)}" href="#">${escapeHtml(e.scalar)}</a>`;
    } else {
      out += escapeHtml(e.scalar);
    }
    out += `</dd></div>`;
  }
  out += `</dl></aside>`;
  return out;
}

function extractFrontmatter(text: string): { cardHtml: string; rest: string } | null {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = body.split('\n');
  if (lines.length === 0 || (lines[0] ?? '').trim().replace(/\r$/, '') !== '---') return null;
  let closeIdx = -1;
  const limit = Math.min(lines.length, 512);
  for (let i = 1; i < limit; i += 1) {
    const t = (lines[i] ?? '').trim().replace(/\r$/, '');
    if (t === '---' || t === '...') { closeIdx = i; break; }
  }
  if (closeIdx < 0) return null;
  const block = lines.slice(1, closeIdx);
  const entries = parseFrontmatterLines(block);
  const empty = block.every((l) => {
    const t = l.trim();
    return t === '' || t.startsWith('#');
  });
  if (entries.length === 0 && !empty) return null;
  return { cardHtml: renderFrontmatterCard(entries), rest: lines.slice(closeIdx + 1).join('\n') };
}

// Fallback Markdown -> HTML renderer when backend is unreachable.
function parseMarkdown(text: string): string {
  const fm = extractFrontmatter(text);
  const lines = (fm ? fm.rest : text).split('\n');
  const html: string[] = [];
  if (fm?.cardHtml) html.push(fm.cardHtml);
  let inCodeBlock = false;
  let listType: 'ul' | 'ol' | null = null;
  let inTable = false;
  let codeContent = '';
  let codeLang = '';

  const closeList = () => {
    if (listType) {
      html.push(listType === 'ul' ? '</ul>' : '</ol>');
      listType = null;
    }
  };
  const closeTable = () => {
    if (inTable) {
      html.push('</tbody></table>');
      inTable = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      closeList();
      closeTable();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLang = trimmed.slice(3).trim();
        codeContent = '';
      } else {
        if (codeLang === 'mermaid') {
          html.push(`<pre class="mermaid">${escapeHtml(codeContent)}</pre>`);
        } else {
          html.push(`<pre class="code-block" data-lang="${escapeHtml(codeLang)}"><code>${escapeHtml(codeContent)}</code></pre>`);
        }
        inCodeBlock = false;
      }
      continue;
    }

    if (inCodeBlock) {
      codeContent += line + '\n';
      continue;
    }

    if (trimmed.startsWith('$$') &&
        (trimmed === '$$' || (trimmed.endsWith('$$') && trimmed.length >= 4))) {
      closeList();
      closeTable();
      let math = line;
      while (!(math.trim().length >= 4 && math.trim().endsWith('$$'))) {
        if (i + 1 >= lines.length) break;
        i += 1;
        math += '\n' + lines[i];
      }
      html.push(`<p>${escapeHtml(math)}</p>`);
      continue;
    }

    if (trimmed.startsWith('|')) {
      closeList();
      const cols = trimmed.split('|').slice(1, -1).map((c) => c.trim());
      if (cols.length > 0 && cols.every((c) => /^:?-+:?$/.test(c))) {
        continue;
      }
      if (!inTable) {
        html.push('<table><tbody>');
        inTable = true;
      }
      html.push('<tr>' + cols.map((c) => `<td>${renderInline(c)}</td>`).join('') + '</tr>');
      continue;
    }
    closeTable();

    if (trimmed.startsWith('# ')) {
      closeList();
      html.push(`<h1>${renderInline(trimmed.slice(2))}</h1>`);
    } else if (trimmed.startsWith('## ')) {
      closeList();
      html.push(`<h2>${renderInline(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith('### ')) {
      closeList();
      html.push(`<h3>${renderInline(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith('#### ')) {
      closeList();
      html.push(`<h4>${renderInline(trimmed.slice(5))}</h4>`);
    } else if (trimmed.startsWith('> ')) {
      closeList();
      html.push(`<blockquote>${renderInline(trimmed.slice(2))}</blockquote>`);
    } else if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      closeList();
      html.push('<hr/>');
    } else if (/^[-*]\s/.test(trimmed)) {
      if (listType !== 'ul') {
        closeList();
        html.push('<ul>');
        listType = 'ul';
      }
      html.push(`<li>${renderInline(trimmed.slice(2))}</li>`);
    } else if (/^\d+\.\s/.test(trimmed)) {
      if (listType !== 'ol') {
        closeList();
        html.push('<ol>');
        listType = 'ol';
      }
      html.push(`<li>${renderInline(trimmed.replace(/^\d+\.\s/, ''))}</li>`);
    } else if (trimmed === '') {
      closeList();
    } else {
      closeList();
      html.push(`<p>${renderInline(line)}</p>`);
    }
  }

  closeList();
  closeTable();
  if (inCodeBlock) {
    html.push(`<pre class="code-block" data-lang="${escapeHtml(codeLang)}"><code>${escapeHtml(codeContent)}</code></pre>`);
  }
  return html.join('\n');
}

function renderInline(text: string): string {
  // Protect math spans from inline formatting regexes (e.g. `_` or `*` inside
  // TeX) while keeping the raw `$...$` / `$$...$$` text for the DOM enhancer.
  const mathParts: string[] = [];
  let protectedText = '';
  for (const segment of splitMathSegments(text)) {
    if (segment.kind === 'text') {
      protectedText += segment.value;
    } else {
      const index = mathParts.length;
      mathParts.push(segment.display ? `$$${segment.raw}$$` : `$${segment.raw}$`);
      protectedText += escapeMathPlaceholder(index);
    }
  }

  let html = escapeHtml(protectedText);
  html = html.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) => `<img src="${safeUrl(src)}" alt="${alt}" class="md-image"/>`);
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => `<a href="${safeUrl(href)}" class="md-link">${label}</a>`);
  html = html.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) =>
    `<a class="wl" data-target="${escapeHtml(target.trim())}" href="#">${escapeHtml((alias ?? target).trim())}</a>`);
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/_([^_]+)_/g, '<em>$1</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  MATH_PLACEHOLDER_RE.lastIndex = 0;
  html = html.replace(MATH_PLACEHOLDER_RE, (_m, index: string) => escapeHtml(mathParts[Number(index)] ?? ''));
  return html;
}

export default function UnifiedViewer(props: UnifiedViewerProps) {
  let markdownRef: HTMLDivElement | undefined;
  let typstRef: HTMLDivElement | undefined;
  let contentRef: HTMLDivElement | undefined;

  onMount(() => {
    if (!contentRef) return;
    const stampedBlocks = (): HTMLElement[] =>
      markdownRef ? Array.from(markdownRef.querySelectorAll<HTMLElement>('[data-source-line]')) : [];
    const detach = attachScrollSync(contentRef, 'preview', {
      getAnchor() {
        if (!markdownRef || !contentRef) return null;
        const sRect = contentRef.getBoundingClientRect();
        const blocks = stampedBlocks();
        if (blocks.length === 0) return null;
        // Heading at/above the viewport top defines the anchor (its offset
        // may be far above the viewport inside a long section).
        let chosen: HTMLElement = blocks[0];
        for (const el of blocks) {
          const r = el.getBoundingClientRect();
          if (r.top <= sRect.top + 2) chosen = el;
          else break;
        }
        const r = chosen.getBoundingClientRect();
        return { line: Number(chosen.dataset.sourceLine), offset: r.top - sRect.top };
      },
      applyAnchor(anchor) {
        if (!markdownRef || !contentRef) return;
        const blocks = stampedBlocks();
        if (blocks.length === 0) return;
        let target: HTMLElement = blocks[0];
        for (const el of blocks) {
          if (Number(el.dataset.sourceLine) <= anchor.line) target = el;
          else break;
        }
        const sRect = contentRef.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const delta = tRect.top - sRect.top - anchor.offset;
        if (Math.abs(delta) < 2) return;
        syncScrollTop('preview', contentRef.scrollTop + delta);
      },
    });
    // Caret-driven sync: align the block at/above the caret to the same
    // screen height it occupies in the editor, whatever the zoom/fonts.
    const onEditorLine = (e: Event) => {
      const detail = (e as CustomEvent<number | { line: number; offset?: number }>).detail;
      const line = typeof detail === 'number' ? detail : detail?.line;
      const offset = typeof detail === 'number' ? 16 : (detail?.offset ?? 16);
      if (typeof line !== 'number' || !markdownRef || !contentRef) return;
      const blocks = stampedBlocks();
      if (blocks.length > 0) {
        let target: HTMLElement = blocks[0];
        for (const el of blocks) {
          if (Number(el.dataset.sourceLine) <= line) target = el;
          else break;
        }
        const sRect = contentRef.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const delta = tRect.top - sRect.top - offset;
        if (Math.abs(delta) >= 2) {
          syncScrollTop('preview', contentRef.scrollTop + delta);
        }
        return;
      }
      const total = (props.doc?.content ?? '').split('\n').length;
      if (total > 1) syncScrollFraction('preview', (line - 1) / (total - 1));
    };
    window.addEventListener('littera:editor-line', onEditorLine);
    // After async preview rendering settles (heights changed), re-align the
    // preview to the editor anchor with final measurements — same parity as
    // the editor's own settle corrections.
    const onPreviewSettled = () => resyncFrom('editor');
    window.addEventListener('littera:preview-settled', onPreviewSettled);
    onCleanup(() => {
      detach();
      window.removeEventListener('littera:editor-line', onEditorLine);
      window.removeEventListener('littera:preview-settled', onPreviewSettled);
    });
  });

  const docKind = () => props.doc?.kind || 'markdown';
  const content = () => props.doc?.content || '';
  const isDarkPage = () => props.darkPage || props.theme.mode === 'dark';

  // Render markdown onto markdownRef only (never overwriting parent Solid <Show> nodes).
  // Local render is immediate on document switch and debounced while typing;
  // the backend render is debounced harder and stale responses are dropped.
  let mdTimer: number | undefined;
  let lastMdDocId: string | null = null;
  let lastBackendDocId: string | null = null;
  let lastBackendText = '';
  let lastAppliedMdHtml: string | null = null;
  let lastAppliedMdDocId: string | null = null;
  let currentEnhanceCtx: MarkdownEnhanceContext | null = null;
  const enhancer = createMarkdownEnhancer();
  const applyMarkdownHtml = (docId: string, html: string, sourceText: string) => {
    if (!markdownRef) return;
    if (lastAppliedMdDocId === docId && lastAppliedMdHtml === html) return;
    markdownRef.innerHTML = html;
    lastAppliedMdHtml = html;
    lastAppliedMdDocId = docId;
    // untrack so theme changes don't re-run the markdown-render effect (and
    // re-arm its backend debounce); the dedicated theme effect handles them.
    currentEnhanceCtx = { docId, source: sourceText, dark: untrack(isDarkPage) };
    enhancer.schedule(markdownRef, currentEnhanceCtx);
  };
  createEffect(() => {
    const doc = props.doc;
    window.clearTimeout(mdTimer);
    if (!doc || doc.kind !== 'markdown') {
      lastMdDocId = null;
      lastBackendDocId = null;
      lastBackendText = '';
      lastAppliedMdHtml = null;
      lastAppliedMdDocId = null;
      currentEnhanceCtx = null;
      enhancer.reset();
      return;
    }
    const text = doc.content;
    const docId = doc.id;
    const switched = lastMdDocId !== docId;
    if (switched) {
      lastAppliedMdHtml = null;
      lastAppliedMdDocId = null;
      enhancer.reset();
    }
    lastMdDocId = docId;
    if (switched && markdownRef) {
      applyMarkdownHtml(docId, sanitizeHtml(parseMarkdown(text)), text);
    }
    mdTimer = window.setTimeout(async () => {
      if (docId === lastBackendDocId && text === lastBackendText) return;
      try {
        const html = await renderMarkdown(text);
        if (props.doc?.id === docId && props.doc?.content === text && markdownRef) {
          lastBackendDocId = docId;
          lastBackendText = text;
          applyMarkdownHtml(docId, sanitizeHtml(html), text);
        }
      } catch {
        // Backend unreachable (plain browser preview): keep the last render.
        if (props.doc?.id === docId && props.doc?.content === text && markdownRef &&
            (docId !== lastBackendDocId || lastBackendText !== text)) {
          applyMarkdownHtml(docId, sanitizeHtml(parseMarkdown(text)), text);
        }
      }
    }, switched ? 400 : 600);
  });
  createEffect(() => {
    const dark = props.darkPage || props.theme.mode === 'dark';
    if (docKind() !== 'markdown') return;
    if (!markdownRef || !currentEnhanceCtx) return;
    if (currentEnhanceCtx.dark === dark) return;
    currentEnhanceCtx = { ...currentEnhanceCtx, dark };
    enhancer.schedule(markdownRef, currentEnhanceCtx);
  });
  onCleanup(() => {
    window.clearTimeout(mdTimer);
    enhancer.reset();
  });

  // Render sanitized Typst SVG output once typstRef is mounted.
  let lastAppliedTypstSvg = '';
  let lastTypstSvgDocId: string | null = null;
  createEffect(() => {
    const svg = props.typstSvg;
    const kind = docKind();
    const docId = props.doc?.id ?? null;
    if (kind !== 'typst') {
      lastAppliedTypstSvg = '';
      lastTypstSvgDocId = null;
      return;
    }
    if (lastTypstSvgDocId !== docId) {
      lastTypstSvgDocId = docId;
      lastAppliedTypstSvg = '';
    }
    if (!typstRef) return;
    const html = svg ? sanitizeHtml(svg) : '';
    if (lastAppliedTypstSvg === html) return;
    typstRef.innerHTML = html;
    lastAppliedTypstSvg = html;
  });

  return (
    <div
      style={{
        display: 'flex',
        'flex-direction': 'column',
        flex: 1,
        'min-width': 0,
        'min-height': 0,
        background: props.darkPage ? '#161624' : props.theme.surface,
        color: props.darkPage ? '#E4E4F0' : props.theme.text,
      }}
    >
      {/* Toolbar */}
      <div
        style={{
          height: '34px',
          background: props.darkPage ? '#12121E' : props.theme.panel,
          'border-bottom': `1px solid ${props.darkPage ? 'rgba(255,255,255,0.1)' : props.theme.border}`,
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'space-between',
          padding: '0 12px',
          'font-size': '12px',
          color: props.darkPage ? '#A0A0B8' : props.theme.muted,
        }}
      >
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
          <BookOpen size={14} />
          <span style={{ 'font-weight': 600, color: props.darkPage ? '#FFFFFF' : props.theme.strong }}>Preview</span>
          <Show when={props.doc}>
            <span
              style={{
                padding: '2px 6px',
                'border-radius': '3px',
                'font-size': '10px',
                background: props.darkPage ? 'rgba(138,170,255,0.18)' : props.theme.accentSoft,
                color: props.darkPage ? '#9EC0FF' : props.theme.accent,
              }}
            >
              {docKind().toUpperCase()}
            </span>
          </Show>
        </div>

        <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
          <button
            type="button"
            title="Table of Contents"
            aria-label="Table of Contents"
            onClick={props.onOpenToc}
            style={{
              padding: '4px 6px',
              background: 'transparent',
              border: `1px solid ${props.darkPage ? 'rgba(255,255,255,0.12)' : props.theme.border}`,
              'border-radius': '4px',
              cursor: 'pointer',
              color: 'inherit',
              display: 'inline-flex',
              'align-items': 'center',
            }}
          >
            <List size={12} />
          </button>
          <button
            type="button"
            title="Zoom Out"
            aria-label="Zoom Out"
            onClick={() => props.onZoomChange(Math.max(50, props.zoom - 10))}
            style={{ padding: '4px', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
          >
            <ZoomOut size={14} />
          </button>
          <span style={{ 'font-size': '11px', 'min-width': '40px', 'text-align': 'center' }}>{props.zoom}%</span>
          <button
            type="button"
            title="Zoom In"
            aria-label="Zoom In"
            onClick={() => props.onZoomChange(Math.min(200, props.zoom + 10))}
            style={{ padding: '4px', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
          >
            <ZoomIn size={14} />
          </button>

          <button
            type="button"
            title="Toggle Dark Page"
            aria-label="Toggle Dark Page"
            onClick={props.onToggleDarkPage}
            style={{
              'margin-left': '8px',
              padding: '4px 8px',
              background: props.darkPage ? props.theme.accent : 'transparent',
              border: `1px solid ${props.darkPage ? props.theme.accent : props.theme.border}`,
              'border-radius': '4px',
              cursor: 'pointer',
              color: props.darkPage ? '#111118' : 'inherit',
              'font-size': '11px',
            }}
          >
            <Moon size={12} />
          </button>

          <button
            type="button"
            title="Toggle Reading Mode"
            aria-label="Toggle Reading Mode"
            onClick={props.onToggleReadingMode}
            style={{
              'margin-left': '4px',
              padding: '4px 8px',
              background: props.readingMode ? props.theme.accent : 'transparent',
              border: `1px solid ${props.readingMode ? props.theme.accent : props.theme.border}`,
              'border-radius': '4px',
              cursor: 'pointer',
              color: props.readingMode ? '#FFFFFF' : 'inherit',
              'font-size': '11px',
            }}
          >
            <BookOpen size={12} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div
        ref={contentRef}
        onClick={(e) => {
          const targetEl = e.target as HTMLElement;
          const wl = targetEl.closest?.('a.wl') as HTMLElement | null;
          if (wl?.dataset?.target && props.onOpenWikilink) {
            e.preventDefault();
            props.onOpenWikilink(wl.dataset.target);
            return;
          }
          const tagEl = targetEl.closest?.('a.tag') as HTMLElement | null;
          if (tagEl?.dataset?.tag && props.onOpenTag) {
            e.preventDefault();
            props.onOpenTag(tagEl.dataset.tag);
            return;
          }
          const link = targetEl.closest?.('a[href]') as HTMLAnchorElement | null;
          if (link) {
            const href = link.getAttribute('href') || '';
            e.preventDefault();
            if (/^https?:\/\//i.test(href)) {
              void openExternalUrl(href).catch(() => {});
            }
          }
        }}
        style={{
          flex: 1,
          'overflow-y': 'auto',
          padding: '24px',
          'font-size': `${(15 * props.zoom) / 100}px`,
          'line-height': 1.7,
        }}
      >
        <Show when={props.doc}>
          <Show when={docKind() === 'markdown'}>
            <div
              ref={markdownRef}
              class={`markdown-content${isDarkPage() ? ' md-dark' : ''}`}
              style={{
                'max-width': '72ch',
                margin: '0 auto',
                'font-family': 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              }}
            />
          </Show>

          <Show when={docKind() === 'typst'}>
            {(() => {
              const diags = () => props.typstDiags ?? [];
              const hasErrors = () => diags().some((d) => d.severity === 'error');
              return (
                <div
                  style={{
                    'max-width': '72ch',
                    margin: '0 auto',
                    'font-family': '"New Computer Modern", "Latin Modern", serif',
                  }}
                >
                  <Show when={props.typstCompiling}>
                    <div style={{ color: props.theme.muted, 'font-size': '13px', padding: '8px 0' }}>Compiling Typst…</div>
                  </Show>
                  <Show when={diags().length > 0}>
                    <div class="typst-error-box" role="alert">
                      <div class="typst-error-title">
                        {hasErrors() ? 'Typst compilation failed' : 'Typst warnings'} ({diags().length})
                      </div>
                      <For each={diags()}>
                        {(d) => (
                          <button
                            type="button"
                            class={`typst-error-item ${d.line > 0 ? 'clickable' : ''}`}
                            style={{ color: d.severity === 'warning' ? props.theme.warn : props.theme.err }}
                            onClick={() => { if (d.line > 0) props.onGotoLine?.(d.line); }}
                          >
                            {d.severity}{d.line > 0 ? `:${d.line}:${d.column}` : ''} — {d.message}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={props.typstSvg}>
                    <div
                      ref={typstRef}
                      class="typst-svg-pages"
                      style={{
                        background: '#ffffff',
                        'border-radius': '6px',
                        padding: '12px',
                        opacity: hasErrors() ? 0.45 : 1,
                        filter: props.darkPage ? 'invert(0.92) hue-rotate(180deg)' : undefined,
                      }}
                    />
                  </Show>
                  <Show when={!props.typstCompiling && !props.typstSvg && diags().length === 0}>
                    <pre style={{ 'white-space': 'pre-wrap', 'font-family': 'inherit' }}>{content()}</pre>
                    <div style={{ color: props.theme.muted, 'font-size': '12px', 'margin-top': '8px' }}>
                      Live SVG preview unavailable — check the Diagnostics tab.
                    </div>
                  </Show>
                </div>
              );
            })()}
          </Show>

          <Show when={docKind() === 'pdf'}>
            <div
              style={{
                display: 'flex',
                'flex-direction': 'column',
                'align-items': 'center',
                'justify-content': 'center',
                height: '100%',
                color: props.theme.muted,
                gap: '12px',
              }}
            >
              <ImageIcon size={48} />
              <span>PDF Preview</span>
              <span style={{ 'font-size': '12px' }}>Use Export to generate a PDF</span>
            </div>
          </Show>

          <Show when={docKind() === 'bib' || docKind() === 'plain'}>
            <pre style={{ 'font-size': '13px', 'white-space': 'pre-wrap', 'font-family': 'var(--code-font)', 'max-width': '72ch', margin: '0 auto' }}>
              {content()}
            </pre>
          </Show>
        </Show>
      </div>

      {/* Status bar */}
      <Show when={props.doc}>
        <div
          style={{
            padding: '4px 12px',
            'border-top': `1px solid ${props.darkPage ? 'rgba(255,255,255,0.1)' : props.theme.border}`,
            'font-size': '11px',
            color: props.darkPage ? '#A0A0B8' : props.theme.muted,
            display: 'flex',
            'justify-content': 'space-between',
          }}
        >
          <span>{props.doc?.name}</span>
          <span>{content().split('\n').length} lines</span>
        </div>
      </Show>
    </div>
  );
}
