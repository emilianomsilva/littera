import { Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { Compartment, EditorSelection, EditorState, RangeSet, type Extension } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, drawSelection, highlightActiveLine, hoverTooltip, keymap, rectangularSelection, type DecorationSet, type Tooltip } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import type { ThemeTokens } from '../themes';
import { expandSnippet, type Snippet } from '../snippets';
import { codeLanguageFor } from '../codeLanguages';
import { attachScrollSync, syncScrollFraction } from '../scrollSync';
import { typstLanguage } from '../typstLanguage';
import { openExternalUrl, typstLspComplete, typstLspDefinition, typstLspFormat, typstLspHover, typstLspStatus } from '../api';
import TableEditorModal from './TableEditorModal';
import { createEmptyTable, parseTableAtCursor, serializeTable, type MarkdownTable } from '../tableModel';
import {
  editorConfigField,
  updateEditorConfig,
  type EditorRuntimeConfig,
  type WysiwygOptions,
} from '../wysiwyg/config';
import { createWysiwygMarkdownLanguage } from '../wysiwyg/parser';
import { markdownSyntaxHighlighter } from '../wysiwyg/syntax';
import { buildMarkdownRenderExtensions } from '../wysiwyg/renderers';

interface MarkdownEditorPaneProps {
  path: string;
  docId: string;
  content: string;
  fontSize: number;
  typewriter: boolean;
  focusMode: boolean;
  theme: ThemeTokens;
  wysiwyg: WysiwygOptions;
  noteNames: string[];
  tagNames: string[];
  citeKeys: string[];
  spellWords: Record<string, string[]>;
  snippets: Snippet[];
  mode: 'markdown' | 'typst' | 'other';
  lintIssues: { line: number; column: number; length: number; message?: string; severity?: string }[];
  onContentChange: (next: string) => void;
  onSave: () => void;
  onCursorChange: (line: number, col: number) => void;
  onOpenWikilink: (target: string) => void;
  onOpenTag: (tag: string) => void;
}

const zknLinkMatcher = new MatchDecorator({
  regexp: /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g,
  decoration: (match) =>
    Decoration.mark({
      class: 'cm-zkn-link',
      attributes: { 'data-wl': match[1].trim(), title: `Click to open [[${match[1].trim()}]]` },
    }),
});

const zknTagMatcher = new MatchDecorator({
  regexp: /(?:^|[\s(])(#[a-zA-Z0-9_\-/]+)/g,
  decoration: (match) =>
    Decoration.mark({
      class: 'cm-zkn-tag',
      attributes: { 'data-tag': match[1] },
    }),
});

const citekeyMatcher = new MatchDecorator({
  regexp: /\[?@[a-zA-Z0-9_:\-.]+\]?/g,
  decoration: () => Decoration.mark({ class: 'cm-citekey' }),
});

function buildEditorDecorations(): Extension[] {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = zknLinkMatcher.createDeco(view);
        }
        update(update: { docChanged: boolean; viewportChanged: boolean; view: EditorView }) {
          if (update.docChanged || update.viewportChanged) {
            this.decorations = zknLinkMatcher.updateDeco(update as never, this.decorations);
          }
        }
      },
      { decorations: (v) => v.decorations },
    ),
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = zknTagMatcher.createDeco(view);
        }
        update(update: { docChanged: boolean; viewportChanged: boolean; view: EditorView }) {
          if (update.docChanged || update.viewportChanged) {
            this.decorations = zknTagMatcher.updateDeco(update as never, this.decorations);
          }
        }
      },
      { decorations: (v) => v.decorations },
    ),
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = citekeyMatcher.createDeco(view);
        }
        update(update: { docChanged: boolean; viewportChanged: boolean; view: EditorView }) {
          if (update.docChanged || update.viewportChanged) {
            this.decorations = citekeyMatcher.updateDeco(update as never, this.decorations);
          }
        }
      },
      { decorations: (v) => v.decorations },
    ),
  ];
}

const wysiwygMarkdownLanguage = createWysiwygMarkdownLanguage();
const plainMarkdownLanguage = markdown({ codeLanguages: codeLanguageFor });

interface HeadingDoc {
  lines: number;
  line: (n: number) => { text: string; from: number };
}

/** All 1-based heading line numbers in the document, fence-aware. */
function collectAllHeadingLines(doc: HeadingDoc): number[] {
  const out: number[] = [];
  let inFence = false;
  for (let i = 1; i <= doc.lines; i += 1) {
    const text = doc.line(i).text;
    if (/^\s*```/.test(text)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && /^#{1,6}\s/.test(text)) out.push(i);
  }
  return out;
}

function headingAtOrAbove(heads: number[], line: number): number | null {
  let chosen: number | null = null;
  for (const h of heads) {
    if (h <= line) chosen = h;
    else break;
  }
  return chosen;
}

function languageForMode(mode: MarkdownEditorPaneProps['mode']) {
  if (mode === 'typst') return typstLanguage;
  if (mode === 'markdown') return wysiwygMarkdownLanguage;
  return plainMarkdownLanguage;
}

function highlightForMode(mode: MarkdownEditorPaneProps['mode'], theme: ThemeTokens): Extension {
  if (mode === 'markdown') return markdownSyntaxHighlighter();
  return syntaxHighlighting(buildHighlightStyle(theme));
}

// --- Optional tinymist LSP support (Typst files only) ---

function lspCompletionType(kind?: number): string {
  switch (kind) {
    case 1: return 'text';
    case 2: return 'method';
    case 3: return 'function';
    case 4: return 'function';
    case 5: return 'property';
    case 6: return 'variable';
    case 7: return 'class';
    case 8: return 'interface';
    case 9: return 'namespace';
    case 10: return 'property';
    case 12: return 'variable';
    case 13: return 'enum';
    case 14: return 'keyword';
    case 15: return 'text';
    case 21: return 'constant';
    case 22: return 'constant';
    case 23: return 'type';
    default: return 'text';
  }
}

function cleanLspInsertText(raw: string): string {
  return raw
    .replace(/\$\{\d+:([^}]*)\}/g, '$1')
    .replace(/\$\{\d+\}/g, '')
    .replace(/\$\d+/g, '');
}

function lspUriToPath(uri: string): string | null {
  try {
    if (!uri.startsWith('file://')) return null;
    const u = new URL(uri);
    let p = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p;
  } catch {
    return null;
  }
}

function buildLintDecorations(
  ranges: { line: number; column: number; length: number; message?: string; severity?: string }[],
  doc: { lines: number; line: (n: number) => { from: number; to: number } },
): Extension {
  const decos = ranges.flatMap((r) => {
    try {
      const ln = doc.line(Math.min(Math.max(1, r.line), doc.lines));
      const from = Math.min(ln.from + Math.max(0, r.column - 1), ln.to);
      const to = Math.min(from + Math.max(1, r.length), ln.to);
      if (to <= from) return [];
      return [
        Decoration.mark({
          class: r.severity === 'error' ? 'cm-diag-error' : 'cm-lint-error',
          attributes: r.message ? { title: r.message } : undefined,
        }).range(from, to),
      ];
    } catch {
      return [];
    }
  }).sort((a, b) => a.from - b.from);
  return EditorView.decorations.of(RangeSet.of(decos, true));
}

function buildSpellPlugin(wordMap: Record<string, string[]>): Extension[] {
  const keys = Object.keys(wordMap)
    .filter((w) => /^[A-Za-z][A-Za-z'\-]*$/.test(w))
    .sort((a, b) => b.length - a.length)
    .slice(0, 200);
  if (keys.length === 0) return [];
  const lower: Record<string, string[]> = {};
  for (const k of keys) lower[k.toLowerCase()] = wordMap[k];
  const esc = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const matcher = new MatchDecorator({
    regexp: new RegExp(`(?<![\\w/-])(${esc.join('|')})(?![\\w/-])`, 'gi'),
    decoration: (match) => {
      const sug = lower[match[1].toLowerCase()] ?? [];
      return Decoration.mark({
        class: 'cm-spell-error',
        attributes: { title: sug.length > 0 ? `Suggestions: ${sug.join(', ')}` : 'Possible misspelling' },
      });
    },
  });
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = matcher.createDeco(view);
        }
        update(update: { docChanged: boolean; viewportChanged: boolean; view: EditorView }) {
          if (update.docChanged || update.viewportChanged) {
            this.decorations = matcher.updateDeco(update as never, this.decorations);
          }
        }
      },
      { decorations: (v) => v.decorations },
    ),
  ];
}

function buildHighlightStyle(theme: ThemeTokens) {
  return HighlightStyle.define([
    { tag: tags.heading1, fontSize: '1.85em', fontWeight: '700', color: theme.strong },
    { tag: tags.heading2, fontSize: '1.5em', fontWeight: '700', color: theme.strong },
    { tag: tags.heading3, fontSize: '1.25em', fontWeight: '600', color: theme.strong },
    { tag: [tags.heading4, tags.heading5, tags.heading6], fontSize: '1.1em', fontWeight: '600', color: theme.strong },
    { tag: tags.strong, fontWeight: '700', color: theme.strong },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through', color: theme.muted },
    { tag: tags.link, color: theme.link, textDecoration: 'underline' },
    { tag: tags.url, color: theme.link },
    { tag: tags.quote, color: theme.muted, fontStyle: 'italic' },
    { tag: tags.monospace, fontFamily: theme.codeFont, backgroundColor: theme.panel, borderRadius: '3px' },
    { tag: tags.meta, color: theme.muted },
    // Typst and fenced code-block syntax colors (all derived from theme tokens).
    { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: theme.muted, fontStyle: 'italic' },
    {
      tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.operatorKeyword],
      color: theme.accent,
      fontWeight: '600',
    },
    { tag: tags.atom, color: theme.accent },
    { tag: [tags.string, tags.character, tags.regexp], color: theme.ok },
    { tag: tags.special(tags.string), color: theme.ok, fontStyle: 'italic' },
    { tag: [tags.number, tags.bool, tags.null], color: theme.warn },
    { tag: [tags.typeName, tags.className, tags.namespace], color: theme.link },
    { tag: tags.labelName, color: theme.link },
    { tag: tags.function(tags.variableName), color: theme.accent },
    { tag: tags.standard(tags.variableName), color: theme.link },
    { tag: tags.definition(tags.variableName), color: theme.strong },
    { tag: [tags.propertyName, tags.attributeName], color: theme.link },
    { tag: tags.tagName, color: theme.accent },
    { tag: tags.operator, color: theme.muted },
    { tag: tags.escape, color: theme.warn },
    { tag: tags.punctuation, color: theme.muted },
  ]);
}

function wrapSelection(view: EditorView, before: string, after: string) {
  // Apply to every selection range (multi-cursor aware): ranges are sorted
  // ascending and non-overlapping, so dispatch changes back-to-front and
  // shift each new range by the cumulative inserted length.
  const ranges = view.state.selection.ranges;
  const pairLen = before.length + after.length;
  const changes = ranges.map((r) => ({
    from: r.from,
    to: r.to,
    insert: `${before}${view.state.sliceDoc(r.from, r.to)}${after}`,
  }));
  const newRanges = ranges.map((r, i) =>
    EditorSelection.range(
      r.from + i * pairLen + before.length,
      r.to + i * pairLen + before.length,
    ),
  );
  view.dispatch({
    changes: [...changes].reverse(),
    selection: EditorSelection.create(newRanges),
  });
  view.focus();
}

export default function MarkdownEditorPane(props: MarkdownEditorPaneProps) {
  let hostRef!: HTMLDivElement;
  let view: EditorView | undefined;
  let lastPath = '';
  let lastSyncedValue = '';
  let applyingExternal = false;
  let typewriterRaf: number | undefined;
  let appliedMode = props.mode;
  const syntaxComp = new Compartment();
  const themeComp = new Compartment();
  const langComp = new Compartment();
  const renderComp = new Compartment();
  const spellComp = new Compartment();
  const lintComp = new Compartment();
  let lastRuntimeKey = '';
  // Heading-line cache keyed by immutable doc identity: recomputed once per
  // document version, reused by every scroll/caret anchor query.
  let cachedHeadingsDoc: unknown = null;
  let cachedHeadingLines: number[] = [];
  let lastSentAnchorLine = -1;
  function headingLinesFor(doc: HeadingDoc): number[] {
    if (cachedHeadingsDoc !== (doc as unknown)) {
      cachedHeadingLines = collectAllHeadingLines(doc);
      cachedHeadingsDoc = doc as unknown;
      lastSentAnchorLine = -1;
    }
    return cachedHeadingLines;
  }
  let lastRenderKey = '';

  interface SnippetSession {
    stops: { from: number; to: number }[];
    index: number;
  }
  let snippetSession: SnippetSession | null = null;

  function snippetTab(view: EditorView): boolean {
    if (snippetSession) {
      snippetSession.index += 1;
      if (snippetSession.index >= snippetSession.stops.length) {
        snippetSession = null;
        return false;
      }
      const s = snippetSession.stops[snippetSession.index];
      view.dispatch({ selection: EditorSelection.create([EditorSelection.range(s.from, s.to)]), userEvent: 'select' });
      return true;
    }
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const before = line.text.slice(0, head - line.from);
    const m = before.match(/([A-Za-z][A-Za-z0-9_-]*)$/);
    if (!m) return false;
    const snip = props.snippets.find((s) => s.prefix === m[1]);
    if (!snip) return false;
    const fname = props.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? '';
    const exp = expandSnippet(snip.body, { filename: fname });
    const from = head - m[1].length;
    const stops = exp.stops.map((s) => ({ from: from + s.from, to: from + s.to }));
    view.dispatch({
      changes: { from, to: head, insert: exp.text },
      selection: EditorSelection.create([EditorSelection.range(stops[0].from, stops[0].to)]),
    });
    snippetSession = { stops, index: 0 };
    return true;
  }

  const [tableEditorOpen, setTableEditorOpen] = createSignal(false);
  const [tableEditorInitial, setTableEditorInitial] = createSignal<MarkdownTable | null>(null);

  function openTableEditor() {
    const ed = view;
    if (!ed) return;
    const head = ed.state.selection.main.head;
    const lines = ed.state.doc.toString().split('\n');
    const cursorLine = ed.state.doc.lineAt(head).number - 1;
    const parsed = parseTableAtCursor(lines, cursorLine);
    setTableEditorInitial(parsed ?? createEmptyTable(2, 3, -1, -1));
    setTableEditorOpen(true);
  }

  function applyEditedTable(table: MarkdownTable) {
    const ed = view;
    if (!ed) return;
    const text = serializeTable(table);
    const doc = ed.state.doc;
    if (table.startLine >= 0 && table.endLine > table.startLine && table.endLine <= doc.lines) {
      const first = doc.line(table.startLine + 1);
      const last = doc.line(table.endLine);
      ed.dispatch({
        changes: { from: first.from, to: last.to, insert: text },
        selection: { anchor: first.from + text.length },
      });
    } else {
      const head = ed.state.selection.main.head;
      const insert = `\n${text}\n`;
      ed.dispatch({
        changes: { from: head, to: head, insert },
        selection: { anchor: head + insert.length },
      });
    }
    ed.focus();
  }

  let lspChecked = false;
  let lspAvailable = false;
  async function checkTypstLsp(): Promise<boolean> {
    if (lspChecked) return lspAvailable;
    lspChecked = true;
    try {
      const st = await typstLspStatus();
      lspAvailable = !!st.available;
    } catch {
      lspAvailable = false;
    }
    return lspAvailable;
  }

  function lspPosAt(pos: number): { line: number; character: number } | null {
    if (!view) return null;
    const ln = view.state.doc.lineAt(pos);
    return { line: ln.number - 1, character: pos - ln.from };
  }

  async function lspCompletionSource(ctx: CompletionContext): Promise<CompletionResult | null> {
    if (props.mode !== 'typst' || !props.path) return null;
    const ed = ctx.view ?? view;
    if (!ed) return null;
    const word = ctx.matchBefore(/[A-Za-z_#@][\w.-]*$/);
    if (!ctx.explicit && !word) return null;
    if (!ctx.explicit && word && word.text.length < 2) return null;
    // Coalesce quick typing so only the latest request reaches tinymist.
    const delay = ctx.explicit ? 0 : 110;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, delay);
      ctx.addEventListener('abort', finish, { onDocChange: true });
    });
    if (ctx.aborted) return null;
    if (!(await checkTypstLsp())) return null;
    if (ctx.aborted) return null;
    const doc = ed.state.doc;
    const content = doc.toString();
    const ln = doc.lineAt(ctx.pos);
    try {
      const items = await typstLspComplete(props.path, content, ln.number - 1, ctx.pos - ln.from);
      if (!items.length) return null;
      if (ctx.aborted || !view || view.state.doc.toString() !== content) return null;
      const from = word ? word.from : ctx.pos;
      return {
        from,
        options: items.slice(0, 80).map((item) => ({
          label: item.label,
          detail: item.detail || undefined,
          info: item.documentation || undefined,
          type: lspCompletionType(item.kind),
          apply: cleanLspInsertText(item.insertText || item.label),
          sortText: item.sortText || undefined,
        })),
        validFor: /^[\w.-]*$/,
      };
    } catch {
      return null;
    }
  }

  function typstHoverSource(ed: EditorView, pos: number, _side: -1 | 1): Tooltip | Promise<Tooltip | null> | null {
    if (props.mode !== 'typst' || !props.path) return null;
    const doc = ed.state.doc;
    const content = doc.toString();
    const ln = doc.lineAt(pos);
    return (async (): Promise<Tooltip | null> => {
      if (!(await checkTypstLsp())) return null;
      try {
        const text = (await typstLspHover(props.path, content, ln.number - 1, pos - ln.from)).trim();
        if (!text) return null;
        if (!view || view.state.doc.toString() !== content) return null;
        return {
          pos,
          end: pos,
          above: true,
          create() {
            const dom = document.createElement('div');
            dom.className = 'cm-typst-hover';
            dom.textContent = text;
            return { dom };
          },
        };
      } catch {
        return null;
      }
    })();
  }

  async function goToTypstDefinition(ed: EditorView) {
    if (props.mode !== 'typst' || !props.path) return;
    if (!(await checkTypstLsp())) return;
    const pos = ed.state.selection.main.head;
    const doc = ed.state.doc;
    const content = doc.toString();
    const ln = doc.lineAt(pos);
    try {
      const locations = await typstLspDefinition(props.path, content, ln.number - 1, pos - ln.from);
      if (!locations.length || !view || view.state.doc.toString() !== content) return;
      const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/');
      const sameFile = locations.find((loc) => {
        const p = lspUriToPath(loc.uri);
        return p !== null && norm(p) === norm(props.path);
      });
      const chosen = sameFile ?? locations[0];
      const targetPath = lspUriToPath(chosen.uri);
      const targetLine = Math.max(1, chosen.range.start.line + 1);
      const targetChar = Math.max(0, chosen.range.start.character);
      if (targetPath && norm(targetPath) === norm(props.path)) {
        const cur = view.state.doc;
        const lineNo = Math.min(Math.max(1, targetLine), cur.lines);
        const target = cur.line(lineNo);
        const offset = Math.min(target.to, target.from + Math.min(targetChar, target.length));
        view.dispatch({
          selection: { anchor: offset },
          effects: EditorView.scrollIntoView(offset, { y: 'center' }),
        });
        view.focus();
      } else if (targetPath) {
        window.dispatchEvent(new CustomEvent('littera:open-path-line', { detail: { path: targetPath, line: targetLine } }));
      }
    } catch {
      /* LSP unavailable or no definition */
    }
  }

  async function formatWithTypstLsp() {
    const ed = view;
    if (!ed || props.mode !== 'typst' || !props.path) return;
    if (!(await checkTypstLsp())) return;
    const content = ed.state.doc.toString();
    try {
      const formatted = await typstLspFormat(props.path, content);
      if (!formatted || formatted === content) return;
      if (!view || view.state.doc.toString() !== content) return;
      const head = Math.min(view.state.selection.main.head, formatted.length);
      view.dispatch({
        changes: { from: 0, to: content.length, insert: formatted },
        selection: { anchor: head },
      });
    } catch {
      /* formatting unavailable */
    }
  }

  function editorCompletionSource(ctx: CompletionContext) {
    const wikiMatch = ctx.matchBefore(/\[\[[^\]\n]*$/);
    if (wikiMatch) {
      const prefix = wikiMatch.text.slice(2).toLowerCase();
      return {
        from: wikiMatch.from + 2,
        options: props.noteNames
          .filter((n) => n.toLowerCase().includes(prefix))
          .slice(0, 30)
          .map((n) => ({ label: n, apply: `${n}]]`, type: 'text' })),
      };
    }
    const tagMatch = ctx.matchBefore(/#[a-zA-Z0-9_\-/]*$/);
    if (tagMatch) {
      const prefix = tagMatch.text.toLowerCase();
      return {
        from: tagMatch.from,
        options: props.tagNames
          .filter((t) => t.toLowerCase().startsWith(prefix))
          .slice(0, 30)
          .map((t) => ({ label: t, apply: t, type: 'keyword' })),
      };
    }
    const citeMatch = ctx.matchBefore(/@[\w:.\-]*$/);
    if (citeMatch) {
      const prefix = citeMatch.text.slice(1).toLowerCase();
      return {
        from: citeMatch.from + 1,
        options: props.citeKeys
          .filter((k) => k.toLowerCase().includes(prefix))
          .slice(0, 30)
          .map((k) => ({ label: `@${k}`, apply: k, type: 'variable' })),
      };
    }
    return null;
  }

  function buildExtensions() {
    return [
      history(),
      // Multiple cursors: Ctrl/Cmd+click adds a cursor, Ctrl/Cmd+Alt+↑/↓ adds
      // above/below (defaultKeymap), Alt+drag makes a rectangular selection.
      EditorState.allowMultipleSelections.of(true),
      rectangularSelection(),
      drawSelection(),
      highlightActiveLine(),
      EditorView.lineWrapping,
      langComp.of(languageForMode(props.mode)),
      search({ top: true }),
      syntaxComp.of(highlightForMode(props.mode, props.theme)),
      themeComp.of(EditorView.theme({}, { dark: props.theme.mode === 'dark' })),
      editorConfigField.init(() => ({
        path: props.path,
        docId: props.docId,
        dark: props.theme.mode === 'dark',
        citeKeys: props.citeKeys ?? [],
        options: props.wysiwyg,
      })),
      renderComp.of(props.mode === 'markdown' ? buildMarkdownRenderExtensions(props.wysiwyg) : []),
      autocompletion({ override: [editorCompletionSource, lspCompletionSource] }),
      hoverTooltip(typstHoverSource, { hoverTime: 350 }),
      ...buildEditorDecorations(),
      keymap.of([
        { key: 'Mod-s', run: () => { props.onSave(); return true; } },
        { key: 'Mod-b', run: (v) => { wrapSelection(v, '*', '*'); return true; } },
        { key: 'Mod-i', run: (v) => { wrapSelection(v, props.mode === 'typst' ? '_' : '*', props.mode === 'typst' ? '_' : '*'); return true; } },
        ...(props.mode === 'typst' ? [
          { key: 'F12', run: (v: EditorView) => { void goToTypstDefinition(v); return true; } },
          { key: 'Shift-Alt-f', run: () => { void formatWithTypstLsp(); return true; } },
          { key: 'Mod-Shift-f', run: () => { void formatWithTypstLsp(); return true; } },
        ] : []),
        { key: 'Escape', run: () => { if (snippetSession) { snippetSession = null; return true; } return false; } },
        { key: 'Tab', run: (v) => snippetTab(v) },
        indentWithTab,
        ...searchKeymap,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      spellComp.of(buildSpellPlugin(props.spellWords ?? {})),
      lintComp.of([]),
      EditorView.updateListener.of((u) => {
        if (snippetSession && u.docChanged) {
          try {
            const preLen = u.changes.length;
            const clampPos = (p: number) => Math.max(0, Math.min(p, preLen));
            snippetSession.stops = snippetSession.stops.map((s) => ({
              from: u.changes.mapPos(clampPos(s.from), 1),
              to: u.changes.mapPos(clampPos(s.to), -1),
            }));
          } catch {
            snippetSession = null;
          }
        } else if (snippetSession && u.selectionSet) {
          const head = u.state.selection.main.head;
          const activeStop = snippetSession.stops[snippetSession.index];
          if (!activeStop || head < activeStop.from || head > activeStop.to) {
            snippetSession = null;
          }
        }
        if (applyingExternal) return;
        if (u.docChanged) {
          const next = u.state.doc.toString();
          lastSyncedValue = next;
          props.onContentChange(next);
        }
        if (u.selectionSet || u.docChanged) {
          const head = u.state.selection.main.head;
          const ln = u.state.doc.lineAt(head);
          props.onCursorChange(ln.number, head - ln.from + 1);
          // Keep the preview on the same document progress as the caret.
          // Line-based fractions stay in sync even though widget heights
          // (images, Mermaid, math) differ between editor and preview.
          const totalLines = u.state.doc.lines;
          if (totalLines > 1) {
            syncScrollFraction('preview', (ln.number - 1) / (totalLines - 1));
          }
          // Anchor the preview heading-to-heading: send the heading at/above
          // the caret (or the first heading) and its editor viewport offset.
          // Only dispatch when the anchor heading changes — typing inside a
          // section must not re-drive the preview on every keystroke.
          const docState = u.state.doc;
          const heads = headingLinesFor(docState);
          const anchorLine = headingAtOrAbove(heads, ln.number) ?? heads[0] ?? ln.number;
          if (anchorLine !== lastSentAnchorLine) {
            lastSentAnchorLine = anchorLine;
            const anchorPos = docState.line(anchorLine).from;
            const anchorCoords = view?.coordsAtPos(anchorPos);
            const editorRect = view?.scrollDOM.getBoundingClientRect();
            const anchorOffset = anchorCoords && editorRect ? anchorCoords.top - editorRect.top : 0;
            window.dispatchEvent(
              new CustomEvent('littera:editor-line', { detail: { line: anchorLine, offset: anchorOffset } }),
            );
          }
          if (props.typewriter) {
            if (typewriterRaf !== undefined) cancelAnimationFrame(typewriterRaf);
            typewriterRaf = requestAnimationFrame(() => {
              typewriterRaf = undefined;
              view?.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) });
            });
          }
        }
      }),
      EditorView.domEventHandlers({
        mousedown(e) {
          if (!(e.ctrlKey || e.metaKey || e.altKey)) return false;
          const target = e.target as HTMLElement | null;
          const wl = target?.closest?.('.cm-zkn-link') as HTMLElement | null;
          if (wl?.dataset?.wl) {
            e.preventDefault();
            props.onOpenWikilink(wl.dataset.wl);
            return true;
          }
          const tagEl = target?.closest?.('.cm-zkn-tag') as HTMLElement | null;
          if (tagEl?.dataset?.tag) {
            e.preventDefault();
            props.onOpenTag(tagEl.dataset.tag);
            return true;
          }

          // Resolve wikilinks/tags/links from the syntax tree as well: in
          // WYSIWYG preview the syntax marks are hidden via decorations, so
          // regex-based DOM classes may not cover the visible label.
          const ed = view;
          if (!ed) return false;
          const pos = ed.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos === null) return false;
          let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(ed.state).resolveInner(pos, 0);
          while (node) {
            if (node.name === 'ZknLink') {
              const content = node.getChild('ZknLinkContent');
              const targetText = content
                ? ed.state.sliceDoc(content.from, content.to).trim()
                : ed.state.sliceDoc(node.from, node.to).replace(/^\[\[|\]\]$/g, '').split('|')[0].trim();
              if (targetText) {
                e.preventDefault();
                props.onOpenWikilink(targetText);
                return true;
              }
            } else if (node.name === 'ZknTag') {
              const tagName = ed.state.sliceDoc(node.from, node.to).replace(/^#+/, '').replace(/#$/, '');
              if (tagName) {
                e.preventDefault();
                props.onOpenTag(tagName);
                return true;
              }
            } else if (node.name === 'Link' || node.name === 'Autolink' || node.name === 'URL') {
              const urlNode = node.name === 'URL' ? node : node.getChild('URL');
              const rawUrl = urlNode
                ? ed.state.sliceDoc(urlNode.from, urlNode.to).trim().replace(/^<|>$/g, '')
                : ed.state.sliceDoc(node.from, node.to).trim().replace(/^<|>$/g, '');
              if (/^(https?:|mailto:)/i.test(rawUrl)) {
                e.preventDefault();
                void openExternalUrl(rawUrl).catch(() => {});
                return true;
              }
            }
            node = node.parent;
          }
          return false;
        },
      }),
    ];
  }

  onMount(() => {
    const startState = EditorState.create({
      doc: props.content,
      extensions: buildExtensions(),
    });

    view = new EditorView({ state: startState, parent: hostRef });
    lastPath = props.path;
    lastSyncedValue = props.content;
    appliedMode = props.mode;
    lastRuntimeKey = JSON.stringify({
      path: props.path,
      docId: props.docId,
      dark: props.theme.mode === 'dark',
      citeKeys: props.citeKeys ?? [],
      options: props.wysiwyg,
    });
    lastRenderKey = JSON.stringify([props.mode, props.wysiwyg]);
    let anchorApplyToken = 0;
    const detachScrollSync = attachScrollSync(view.scrollDOM, 'editor', {
      getAnchor() {
        const ed = view;
        if (!ed) return null;
        const sc = ed.scrollDOM;
        const rect = sc.getBoundingClientRect();
        const pos = ed.posAtCoords({ x: rect.left + 24, y: rect.top + 2 });
        if (pos === null) return null;
        const doc = ed.state.doc;
        const firstVisible = doc.lineAt(pos).number;
        const heads = headingLinesFor(doc);
        const anchorLine = headingAtOrAbove(heads, firstVisible) ?? heads[0] ?? firstVisible;
        const coords = ed.coordsAtPos(doc.line(anchorLine).from);
        if (!coords) return null;
        return { line: anchorLine, offset: coords.top - rect.top };
      },
      applyAnchor(anchor) {
        const ed = view;
        if (!ed) return;
        const doc = ed.state.doc;
        const lineNo = Math.min(Math.max(1, anchor.line), doc.lines);
        const pos = doc.line(lineNo).from;
        const token = ++anchorApplyToken;
        const adjust = (): number => {
          const coords = ed.coordsAtPos(pos);
          if (!coords) return 0;
          const rect = ed.scrollDOM.getBoundingClientRect();
          const delta = coords.top - rect.top - anchor.offset;
          if (Math.abs(delta) < 2) return 0;
          ed.scrollDOM.scrollTop += delta;
          return Math.abs(delta);
        };
        const initial = ed.coordsAtPos(pos);
        const rect0 = ed.scrollDOM.getBoundingClientRect();
        const initialDelta = initial ? Math.abs(initial.top - rect0.top - anchor.offset) : Infinity;
        if (initialDelta > 250) {
          // Target is off-screen (or far from it): render/measure its region
          // first so coordinates are real, not height-map estimates (which
          // diverge badly around Mermaid/image widgets).
          ed.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start' }) });
        }
        adjust();
        // Re-measure after CodeMirror settles widget heights; bounded tries
        // and superseded by any newer anchor application.
        let tries = 0;
        const settle = () => {
          if (token !== anchorApplyToken || tries++ >= 5) return;
          if (adjust() < 4) return;
          requestAnimationFrame(settle);
        };
        requestAnimationFrame(settle);
      },
    });

    const onInsert = (e: Event) => {
      if (!view) return;
      const text = (e as CustomEvent<string>).detail ?? '';
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
      view.focus();
    };

    const onGotoLine = (e: Event) => {
      if (!view) return;
      const num = Math.max(1, Math.min(view.state.doc.lines, Number((e as CustomEvent<number>).detail) || 1));
      const ln = view.state.doc.line(num);
      view.dispatch({
        selection: { anchor: ln.from },
        effects: EditorView.scrollIntoView(ln.from, { y: 'center' }),
      });
      view.focus();
    };

    const onFind = () => {
      if (!view) return;
      openSearchPanel(view);
    };

    const onFormatDocument = () => {
      void formatWithTypstLsp();
    };

    const onEditTable = () => {
      openTableEditor();
    };

    const onFormat = (e: Event) => {
      if (!view) return;
      const kind = (e as CustomEvent<string>).detail;
      const isTyp = props.mode === 'typst';
      if (kind === 'bold') wrapSelection(view, isTyp ? '*' : '**', isTyp ? '*' : '**');
      else if (kind === 'italic') wrapSelection(view, isTyp ? '_' : '*', isTyp ? '_' : '*');
      else if (kind === 'comment') wrapSelection(view, isTyp ? '/* ' : '<!-- ', isTyp ? ' */' : ' -->');
      else if (kind === 'link') wrapSelection(view, isTyp ? '#link("' : '[', isTyp ? '")[text]' : '](https://)');
      else if (kind === 'image') wrapSelection(view, isTyp ? '#image("' : '![alt](', isTyp ? '")' : ')');
      else if (kind === 'wikilink') wrapSelection(view, '[[', ']]');
      else if (kind === 'citation') wrapSelection(view, isTyp ? '@' : '[@', isTyp ? '' : ']');
      else if (kind === 'task') {
        const { from } = view.state.selection.main;
        const txt = isTyp ? '\n/ [ ] ' : '\n- [ ] ';
        view.dispatch({ changes: { from, insert: txt }, selection: { anchor: from + txt.length } });
        view.focus();
      } else if (kind === 'footnote') {
        const { from } = view.state.selection.main;
        const txt = isTyp ? '#footnote[]' : '[^1]';
        view.dispatch({ changes: { from, insert: txt }, selection: { anchor: from + (isTyp ? txt.length - 1 : txt.length) } });
        view.focus();
      }
    };

    window.addEventListener('littera:insert-text', onInsert);
    window.addEventListener('littera:goto-line', onGotoLine);
    window.addEventListener('littera:find', onFind);
    window.addEventListener('littera:format', onFormat);
    window.addEventListener('littera:format-document', onFormatDocument);
    window.addEventListener('littera:edit-table', onEditTable);

    onCleanup(() => {
      if (typewriterRaf !== undefined) cancelAnimationFrame(typewriterRaf);
      detachScrollSync();
      window.removeEventListener('littera:insert-text', onInsert);
      window.removeEventListener('littera:goto-line', onGotoLine);
      window.removeEventListener('littera:find', onFind);
      window.removeEventListener('littera:format', onFormat);
      window.removeEventListener('littera:format-document', onFormatDocument);
      window.removeEventListener('littera:edit-table', onEditTable);
      view?.destroy();
    });
  });

  // Update document when switching tabs (fresh EditorState for clean undo) or external reload
  createEffect(() => {
    if (!view) return;
    const nextPath = props.path;
    const nextContent = props.content;
    if (nextPath !== lastPath) {
      lastPath = nextPath;
      lastSyncedValue = nextContent;
      snippetSession = null;
      appliedMode = props.mode;
      applyingExternal = true;
      view.setState(EditorState.create({ doc: nextContent, extensions: buildExtensions() }));
      applyingExternal = false;
      lastRuntimeKey = JSON.stringify({
        path: props.path,
        docId: props.docId,
        dark: props.theme.mode === 'dark',
        citeKeys: props.citeKeys ?? [],
        options: props.wysiwyg,
      });
      lastRenderKey = JSON.stringify([props.mode, props.wysiwyg]);
      return;
    }
    if (nextContent === lastSyncedValue) return;
    const current = view.state.doc.toString();
    lastSyncedValue = nextContent;
    if (nextContent !== current) {
      snippetSession = null;
      applyingExternal = true;
      const prevHead = view.state.selection.main.head;
      const safeHead = Math.max(0, Math.min(prevHead, nextContent.length));
      view.dispatch({
        changes: { from: 0, to: current.length, insert: nextContent },
        selection: { anchor: safeHead },
      });
      applyingExternal = false;
    }
  });

  // Re-apply theme syntax when theme changes
  createEffect(() => {
    if (!view) return;
    const t = props.theme;
    const mode = props.mode;
    view.dispatch({
      effects: [
        syntaxComp.reconfigure(highlightForMode(mode, t)),
        themeComp.reconfigure(EditorView.theme({}, { dark: t.mode === 'dark' })),
      ],
    });
  });

  // Keep the WYSIWYG runtime configuration (path, dark mode, cite keys,
  // rendering options) in sync and reconfigure renderers when options change.
  createEffect(() => {
    if (!view) return;
    const cfg: EditorRuntimeConfig = {
      path: props.path,
      docId: props.docId,
      dark: props.theme.mode === 'dark',
      citeKeys: props.citeKeys ?? [],
      options: props.wysiwyg,
    };
    const runtimeKey = JSON.stringify(cfg);
    const renderKey = JSON.stringify([props.mode, props.wysiwyg]);
    const runtimeChanged = runtimeKey !== lastRuntimeKey;
    const renderChanged = renderKey !== lastRenderKey;
    if (!runtimeChanged && !renderChanged) return;
    lastRuntimeKey = runtimeKey;
    lastRenderKey = renderKey;
    const effects = [];
    if (runtimeChanged) effects.push(updateEditorConfig.of(cfg));
    if (renderChanged) {
      effects.push(
        renderComp.reconfigure(
          props.mode === 'markdown' ? buildMarkdownRenderExtensions(props.wysiwyg) : [],
        ),
      );
    }
    if (effects.length > 0) view.dispatch({ effects });
  });

  // Rebuild spellcheck decorations when the misspelled-word map changes
  createEffect(() => {
    if (!view) return;
    const words = props.spellWords ?? {};
    view.dispatch({ effects: spellComp.reconfigure(buildSpellPlugin(words)) });
  });

  // Switch between Markdown (with fenced code highlighting) and Typst grammars.
  createEffect(() => {
    const mode = props.mode;
    if (!view || mode === appliedMode) return;
    appliedMode = mode;
    view.dispatch({
      effects: [
        langComp.reconfigure(languageForMode(mode)),
        syntaxComp.reconfigure(highlightForMode(mode, props.theme)),
      ],
    });
  });

  // Lint range decorations (updates only when lintIssues or active file changes, never synchronously on every keystroke)
  createEffect(() => {
    if (!view) return;
    const issues = props.lintIssues ?? [];
    void props.path;
    view.dispatch({ effects: lintComp.reconfigure(buildLintDecorations(issues, view.state.doc)) });
  });

  return (
    <>
      <div
        ref={hostRef}
        class={`l-cm-container ${props.focusMode ? 'focus-mode' : ''}`}
        style={{ '--editor-font-size': `${props.fontSize}px` }}
      />
      <Show when={tableEditorOpen()}>
        <TableEditorModal
          open={tableEditorOpen()}
          initial={tableEditorInitial()}
          onClose={() => setTableEditorOpen(false)}
          onApply={applyEditedTable}
        />
      </Show>
    </>
  );
}
