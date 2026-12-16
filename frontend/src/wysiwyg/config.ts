import { StateEffect, StateField, type EditorState } from '@codemirror/state';

export type RenderingMode = 'preview' | 'raw';

/**
 * Inline Markdown rendering settings, mirroring Zettlr's `display.*` options.
 */
export interface WysiwygOptions {
  renderingMode: RenderingMode;
  previewModeShowSyntaxWhenCursorIsAdjacent: boolean;
  renderHeadings: boolean;
  renderEmphasis: boolean;
  renderLinks: boolean;
  renderImages: boolean;
  renderMath: boolean;
  renderTasks: boolean;
  renderCitations: boolean;
  renderTables: boolean;
  renderIframes: boolean;
  renderPandoc: boolean;
  renderAdmonitions: boolean;
  renderHorizontalRules: boolean;
}

export const DEFAULT_WYSIWYG_OPTIONS: WysiwygOptions = {
  renderingMode: 'preview',
  previewModeShowSyntaxWhenCursorIsAdjacent: true,
  renderHeadings: true,
  renderEmphasis: true,
  renderLinks: true,
  renderImages: true,
  renderMath: true,
  renderTasks: true,
  renderCitations: true,
  renderTables: true,
  renderIframes: true,
  renderPandoc: true,
  renderAdmonitions: true,
  renderHorizontalRules: true,
};

export const WYSIWYG_STORAGE_KEY = 'littera.wysiwyg.v1';

const BOOLEAN_KEYS: (keyof WysiwygOptions)[] = [
  'previewModeShowSyntaxWhenCursorIsAdjacent',
  'renderHeadings',
  'renderEmphasis',
  'renderLinks',
  'renderImages',
  'renderMath',
  'renderTasks',
  'renderCitations',
  'renderTables',
  'renderIframes',
  'renderPandoc',
  'renderAdmonitions',
  'renderHorizontalRules',
];

export function normalizeWysiwygOptions(raw: unknown): WysiwygOptions {
  const next: WysiwygOptions = { ...DEFAULT_WYSIWYG_OPTIONS };
  if (!raw || typeof raw !== 'object') return next;
  const source = raw as Record<string, unknown>;
  if (source.renderingMode === 'preview' || source.renderingMode === 'raw') {
    next.renderingMode = source.renderingMode;
  }
  for (const key of BOOLEAN_KEYS) {
    if (typeof source[key] === 'boolean') {
      (next as unknown as Record<string, boolean>)[key] = source[key] as boolean;
    }
  }
  return next;
}

export function loadWysiwygOptions(): WysiwygOptions {
  try {
    const raw = localStorage.getItem(WYSIWYG_STORAGE_KEY);
    return normalizeWysiwygOptions(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_WYSIWYG_OPTIONS };
  }
}

export function saveWysiwygOptions(options: WysiwygOptions): void {
  try {
    localStorage.setItem(WYSIWYG_STORAGE_KEY, JSON.stringify(options));
  } catch {
    /* storage unavailable: keep for this session only */
  }
}

// ── Editor runtime configuration field ──────────────────────────────────────

export interface EditorRuntimeConfig {
  path: string;
  docId: string;
  dark: boolean;
  citeKeys: string[];
  options: WysiwygOptions;
}

export const updateEditorConfig = StateEffect.define<Partial<EditorRuntimeConfig>>();

const defaultConfig: EditorRuntimeConfig = {
  path: '',
  docId: '',
  dark: false,
  citeKeys: [],
  options: { ...DEFAULT_WYSIWYG_OPTIONS },
};

function mergeConfig(base: EditorRuntimeConfig, patch: Partial<EditorRuntimeConfig>): EditorRuntimeConfig {
  return {
    path: patch.path ?? base.path,
    docId: patch.docId ?? base.docId,
    dark: patch.dark ?? base.dark,
    citeKeys: patch.citeKeys ?? base.citeKeys,
    options: patch.options ? { ...base.options, ...patch.options } : base.options,
  };
}

export const editorConfigField = StateField.define<EditorRuntimeConfig>({
  create: () => defaultConfig,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(updateEditorConfig)) {
        return mergeConfig(value, effect.value);
      }
    }
    return value;
  },
});

export function getEditorConfig(state: EditorState): EditorRuntimeConfig {
  return state.field(editorConfigField, false) ?? defaultConfig;
}
