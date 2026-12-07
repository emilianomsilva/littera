import type { ThemeTokens } from './themes';

export interface TerminalTheme {
  id: string;
  name: string;
  bg: string;
  fg: string;
  /** Secondary text: placeholder, hints, inactive tabs. */
  muted: string;
  /** Prompt and active tab. */
  accent: string;
  err: string;
  ok: string;
}

/** Id of the entry that follows the active UI theme. */
export const AUTO_TERMINAL_THEME = 'auto';

/** Fixed palettes. Every text colour keeps at least 4.5:1 against `bg`. */
export const TERMINAL_THEMES: TerminalTheme[] = [
  { id: 'littera-dark', name: 'Littera Dark', bg: '#0F1016', fg: '#E2E4F0', muted: '#9496AB', accent: '#9B82FF', err: '#FF7B89', ok: '#4ADE80' },
  { id: 'littera-light', name: 'Littera Light', bg: '#FFFFFF', fg: '#24242E', muted: '#646476', accent: '#5B3FD9', err: '#B91C1C', ok: '#15803D' },
  { id: 'solarized-dark', name: 'Solarized Dark', bg: '#002B36', fg: '#93A1A1', muted: '#839496', accent: '#4BA3E0', err: '#F0605E', ok: '#9DB200' },
  { id: 'solarized-light', name: 'Solarized Light', bg: '#FDF6E3', fg: '#586E75', muted: '#5F747B', accent: '#1F6FA8', err: '#C0231F', ok: '#5C6B00' },
  { id: 'dracula', name: 'Dracula', bg: '#282A36', fg: '#F8F8F2', muted: '#9AA5CE', accent: '#BD93F9', err: '#FF6E6E', ok: '#50FA7B' },
  { id: 'nord', name: 'Nord', bg: '#2E3440', fg: '#D8DEE9', muted: '#97A3BA', accent: '#88C0D0', err: '#E0838D', ok: '#A3BE8C' },
  { id: 'gruvbox-dark', name: 'Gruvbox Dark', bg: '#282828', fg: '#EBDBB2', muted: '#A89984', accent: '#FABD2F', err: '#FF6A55', ok: '#B8BB26' },
  { id: 'one-dark', name: 'One Dark', bg: '#282C34', fg: '#ABB2BF', muted: '#8B93A1', accent: '#61AFEF', err: '#E8808A', ok: '#98C379' },
  { id: 'monokai', name: 'Monokai', bg: '#272822', fg: '#F8F8F2', muted: '#A59F85', accent: '#66D9EF', err: '#FF5C8F', ok: '#A6E22E' },
  { id: 'high-contrast', name: 'High Contrast', bg: '#000000', fg: '#FFFFFF', muted: '#C8C8C8', accent: '#FFFF00', err: '#FF6B6B', ok: '#00FF66' },
];

export function isTerminalThemeId(id: unknown): id is string {
  return id === AUTO_TERMINAL_THEME || TERMINAL_THEMES.some((t) => t.id === id);
}

/** The palette for `id`. `auto` (or an unknown id) takes its colours from the UI theme. */
export function resolveTerminalTheme(id: string, ui: ThemeTokens): TerminalTheme {
  const fixed = TERMINAL_THEMES.find((t) => t.id === id);
  if (fixed) return fixed;
  return {
    id: AUTO_TERMINAL_THEME,
    name: 'Follow UI theme',
    bg: ui.editor,
    fg: ui.text,
    muted: ui.muted,
    accent: ui.accent,
    err: ui.err,
    ok: ui.ok,
  };
}
