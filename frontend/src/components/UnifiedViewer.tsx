import { For, Show, createEffect, onCleanup } from 'solid-js';
import { BookOpen, List, Moon, ZoomIn, ZoomOut, Image as ImageIcon } from 'lucide-solid';
import type { DocFile } from '../data';
import type { ThemeTokens } from '../themes';
import { openExternalUrl, renderMarkdown } from '../api';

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

// Fallback Markdown -> HTML renderer when backend is unreachable.
function parseMarkdown(text: string): string {
  const lines = text.split('\n');
  const html: string[] = [];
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
  let html = escapeHtml(text);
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
  html = html.replace(/\$([^$]+)\$/g, '<span class="math">$1</span>');
  return html;
}

export default function UnifiedViewer(props: UnifiedViewerProps) {
  let markdownRef: HTMLDivElement | undefined;
  let typstRef: HTMLDivElement | undefined;

  const docKind = () => props.doc?.kind || 'markdown';
  const content = () => props.doc?.content || '';

  // Render markdown onto markdownRef only (never overwriting parent Solid <Show> nodes).
  // Local render is immediate on document switch and debounced while typing;
  // the backend render is debounced harder and stale responses are dropped.
  let mdTimer: number | undefined;
  let lastMdDocId: string | null = null;
  let lastBackendDocId: string | null = null;
  let lastBackendText = '';
  createEffect(() => {
    const doc = props.doc;
    if (!doc || doc.kind !== 'markdown') {
      lastMdDocId = null;
      lastBackendDocId = null;
      lastBackendText = '';
      return;
    }
    const text = doc.content;
    const docId = doc.id;
    const switched = lastMdDocId !== docId;
    lastMdDocId = docId;
    window.clearTimeout(mdTimer);
    if (switched && markdownRef) {
      markdownRef.innerHTML = sanitizeHtml(parseMarkdown(text));
    }
    mdTimer = window.setTimeout(async () => {
      if (docId === lastBackendDocId && text === lastBackendText) return;
      try {
        const html = await renderMarkdown(text);
        if (props.doc?.id === docId && props.doc?.content === text && markdownRef) {
          lastBackendDocId = docId;
          lastBackendText = text;
          markdownRef.innerHTML = sanitizeHtml(html);
        }
      } catch {
        // Backend unreachable (plain browser preview): keep the last render.
        if (markdownRef && (docId !== lastBackendDocId || lastBackendText !== text)) {
          markdownRef.innerHTML = sanitizeHtml(parseMarkdown(text));
        }
      }
    }, switched ? 400 : 300);
  });
  onCleanup(() => window.clearTimeout(mdTimer));

  // Render sanitized Typst SVG output once typstRef is mounted.
  createEffect(() => {
    const svg = props.typstSvg;
    if (docKind() === 'typst' && typstRef) {
      typstRef.innerHTML = svg ? sanitizeHtml(svg) : '';
    }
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
              class="markdown-content"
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
