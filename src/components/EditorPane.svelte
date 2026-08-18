<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
  import { EditorState, Compartment } from '@codemirror/state';
  import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
  import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
  import { languages } from '@codemirror/language-data';
  import { oneDark } from '@codemirror/theme-one-dark';
  import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
  import { autocompletion, completionKeymap, closeBrackets } from '@codemirror/autocomplete';
  import { currentFileText } from '../stores/content';
  import { theme, editorFontSize, autosave } from '../stores/config';
  import { autosaveActiveFile } from '../lib/file-actions';

  let container: HTMLDivElement | null = $state(null);
  let view: EditorView | null = null;
  let themeCompartment = new Compartment();
  let scroller: HTMLElement | null = null;

  let { onEditorScroll }: { onEditorScroll?: (info: { scrollTop: number; scrollHeight: number; clientHeight: number }) => void } = $props();

  const lightTheme = EditorView.theme({
    '&': { backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' },
    '.cm-content': { fontFamily: 'var(--font-mono)', fontSize: 'var(--editor-font-size)' },
    '.cm-gutters': { backgroundColor: 'var(--bg-secondary)', color: 'var(--text-muted)', border: 'none' },
    '.cm-activeLine': { backgroundColor: 'var(--bg-tertiary)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' },
    '.cm-cursor': { borderLeftColor: 'var(--accent-primary)' },
    '.cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-light)' },
    '&.cm-focused': { outline: 'none' }
  });

  function buildState(): EditorState {
    const isDark = $theme === 'dark';
    return EditorState.create({
      doc: $currentFileText,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        highlightSelectionMatches(),
        closeBrackets(),
        autocompletion(),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...completionKeymap, indentWithTab]),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        themeCompartment.of(isDark ? oneDark : lightTheme),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            currentFileText.set(update.state.doc.toString());
          }
        })
      ]
    });
  }

  onMount(() => {
    if (!container) return;
    view = new EditorView({ state: buildState(), parent: container });

    // Expose the internal scroller for synchronized scrolling.
    scroller = container.querySelector('.cm-scroller');
    if (scroller) {
      scroller.addEventListener('scroll', () => {
        onEditorScroll?.({
          scrollTop: scroller!.scrollTop,
          scrollHeight: scroller!.scrollHeight,
          clientHeight: scroller!.clientHeight
        });
      });
    }

    // Keep the editor in sync when the store changes from outside
    // (tab switch, disk reload, undo of a save, etc.).
    const unsubscribe = currentFileText.subscribe((text) => {
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== text) {
        view.dispatch({ changes: { from: 0, to: current.length, insert: text } });
      }
    });

    return () => {
      unsubscribe();
      view?.destroy();
      view = null;
    };
  });

  // Theme changes (light/dark) swap the CodeMirror theme compartment.
  $effect(() => {
    if (!view) return;
    const isDark = $theme === 'dark';
    view.dispatch({
      effects: themeCompartment.reconfigure(isDark ? oneDark : lightTheme)
    });
  });

  // Editor font size changes re-apply the CSS variable.
  $effect(() => {
    if (!container) return;
    container.style.setProperty('--editor-font-size', `${$editorFontSize}px`);
  });

  // Autosave: persist edits to disk shortly after typing stops.
  let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    const enabled = $autosave;
    if (!enabled) return;
    const unsubscribe = currentFileText.subscribe(() => {
      if (autosaveTimer) clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(() => {
        autosaveActiveFile();
      }, 800);
    });
    return () => {
      if (autosaveTimer) clearTimeout(autosaveTimer);
      unsubscribe();
    };
  });

  export function focusEditor() {
    view?.focus();
  }

  // Open CodeMirror's find panel (Ctrl+F when the editor has focus).
  export function openSearch() {
    if (!view) return;
    import('@codemirror/search').then(({ openSearchPanel }) => {
      openSearchPanel(view!);
      view!.focus();
    });
  }

  // Open the completion popup (Ctrl+Space).
  export function openCompletion() {
    import('@codemirror/autocomplete').then(({ startCompletion }) => {
      startCompletion(view!);
    });
  }

  // Programmatic scroll (from synchronized scrolling in split mode).
  export function scrollToTop(ratio: number) {
    if (!scroller) return;
    scroller.scrollTop = ratio * (scroller.scrollHeight - scroller.clientHeight);
  }

  onDestroy(() => {
    if (autosaveTimer) clearTimeout(autosaveTimer);
  });</script>

<div class="editor-pane" bind:this={container}></div>

<style>
  .editor-pane {
    flex-grow: 1;
    height: 100%;
    overflow: hidden;
    background: var(--bg-primary);
  }

  .editor-pane :global(.cm-editor) {
    height: 100%;
    font-size: var(--editor-font-size, 14px);
  }

  .editor-pane :global(.cm-scroller) {
    font-family: var(--font-mono);
    line-height: 1.6;
  }
</style>
