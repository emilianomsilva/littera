import { createEffect, onCleanup, onMount } from 'solid-js';
import { Compartment, EditorSelection, EditorState, RangeSet, type Extension } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, drawSelection, highlightActiveLine, keymap, type DecorationSet } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import type { ThemeTokens } from '../themes';
import { expandSnippet, type Snippet } from '../snippets';

interface MarkdownEditorPaneProps {
  path: string;
  content: string;
  fontSize: number;
  typewriter: boolean;
  focusMode: boolean;
  theme: ThemeTokens;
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

// Typst overlay highlighting (the shared editor has no native Typst mode).
const typstCommentMatcher = new MatchDecorator({
  regexp: /\/\/[^\n]*/g,
  decoration: () => Decoration.mark({ class: 'cm-typ-comment' }),
});

const typstBlockCommentMatcher = new MatchDecorator({
  regexp: /\/\*[\s\S]*?\*\//g,
  decoration: () => Decoration.mark({ class: 'cm-typ-comment' }),
});

const typstHeadingMatcher = new MatchDecorator({
  regexp: /^=+\s.+$/gm,
  decoration: () => Decoration.mark({ class: 'cm-typ-heading' }),
});

const typstFuncMatcher = new MatchDecorator({
  regexp: /#[A-Za-z][\w-]*/g,
  decoration: () => Decoration.mark({ class: 'cm-typ-func' }),
});

const typstLabelMatcher = new MatchDecorator({
  regexp: /<[\w:-]+>/g,
  decoration: () => Decoration.mark({ class: 'cm-typ-label' }),
});

const typstMathMatcher = new MatchDecorator({
  regexp: /\$[^$\n]+\$/g,
  decoration: () => Decoration.mark({ class: 'cm-typ-math' }),
});

const typstStringMatcher = new MatchDecorator({
  regexp: /"([^"\\\n]|\\.)*"/g,
  decoration: () => Decoration.mark({ class: 'cm-typ-string' }),
});

function typstPlugin(matcher: MatchDecorator): Extension {
  return ViewPlugin.fromClass(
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
  );
}

function buildTypstDecorations(): Extension[] {
  return [
    typstPlugin(typstCommentMatcher),
    typstPlugin(typstBlockCommentMatcher),
    typstPlugin(typstHeadingMatcher),
    typstPlugin(typstFuncMatcher),
    typstPlugin(typstLabelMatcher),
    typstPlugin(typstMathMatcher),
    typstPlugin(typstStringMatcher),
  ];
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
  ]);
}

function wrapSelection(view: EditorView, before: string, after: string) {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  view.dispatch({
    changes: { from, to, insert: `${before}${selected}${after}` },
    selection: { anchor: from + before.length, head: to + before.length },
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
  const syntaxComp = new Compartment();
  const themeComp = new Compartment();
  const spellComp = new Compartment();
  const typstComp = new Compartment();
  const lintComp = new Compartment();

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
      drawSelection(),
      highlightActiveLine(),
      EditorView.lineWrapping,
      markdown(),
      search({ top: true }),
      syntaxComp.of(syntaxHighlighting(buildHighlightStyle(props.theme))),
      themeComp.of(EditorView.theme({}, { dark: props.theme.mode === 'dark' })),
      autocompletion({ override: [editorCompletionSource] }),
      ...buildEditorDecorations(),
      keymap.of([
        { key: 'Mod-s', run: () => { props.onSave(); return true; } },
        { key: 'Mod-b', run: (v) => { wrapSelection(v, '*', '*'); return true; } },
        { key: 'Mod-i', run: (v) => { wrapSelection(v, props.mode === 'typst' ? '_' : '*', props.mode === 'typst' ? '_' : '*'); return true; } },
        { key: 'Escape', run: () => { if (snippetSession) { snippetSession = null; return true; } return false; } },
        { key: 'Tab', run: (v) => snippetTab(v) },
        indentWithTab,
        ...searchKeymap,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      spellComp.of(buildSpellPlugin(props.spellWords ?? {})),
      typstComp.of(props.mode === 'typst' ? buildTypstDecorations() : []),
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
          const target = e.target as HTMLElement | null;
          const wl = target?.closest?.('.cm-zkn-link') as HTMLElement | null;
          if (wl?.dataset?.wl && (e.ctrlKey || e.metaKey || e.altKey)) {
            e.preventDefault();
            props.onOpenWikilink(wl.dataset.wl);
            return true;
          }
          const tagEl = target?.closest?.('.cm-zkn-tag') as HTMLElement | null;
          if (tagEl?.dataset?.tag && (e.ctrlKey || e.metaKey || e.altKey)) {
            e.preventDefault();
            props.onOpenTag(tagEl.dataset.tag);
            return true;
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

    onCleanup(() => {
      if (typewriterRaf !== undefined) cancelAnimationFrame(typewriterRaf);
      window.removeEventListener('littera:insert-text', onInsert);
      window.removeEventListener('littera:goto-line', onGotoLine);
      window.removeEventListener('littera:find', onFind);
      window.removeEventListener('littera:format', onFormat);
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
      applyingExternal = true;
      view.setState(EditorState.create({ doc: nextContent, extensions: buildExtensions() }));
      applyingExternal = false;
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
    view.dispatch({
      effects: [
        syntaxComp.reconfigure(syntaxHighlighting(buildHighlightStyle(t))),
        themeComp.reconfigure(EditorView.theme({}, { dark: t.mode === 'dark' })),
      ],
    });
  });

  // Rebuild spellcheck decorations when the misspelled-word map changes
  createEffect(() => {
    if (!view) return;
    const words = props.spellWords ?? {};
    view.dispatch({ effects: spellComp.reconfigure(buildSpellPlugin(words)) });
  });

  // Typst overlay highlighting (mode-driven)
  createEffect(() => {
    if (!view) return;
    const mode = props.mode;
    view.dispatch({ effects: typstComp.reconfigure(mode === 'typst' ? buildTypstDecorations() : []) });
  });

  // Lint range decorations (updates only when lintIssues or active file changes, never synchronously on every keystroke)
  createEffect(() => {
    if (!view) return;
    const issues = props.lintIssues ?? [];
    void props.path;
    view.dispatch({ effects: lintComp.reconfigure(buildLintDecorations(issues, view.state.doc)) });
  });

  return (
    <div
      ref={hostRef}
      class={`l-cm-container ${props.focusMode ? 'focus-mode' : ''}`}
      style={{ '--editor-font-size': `${props.fontSize}px` }}
    />
  );
}
