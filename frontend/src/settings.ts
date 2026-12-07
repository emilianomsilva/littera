import { createEffect, createRoot, createSignal } from 'solid-js';
import { AUTO_TERMINAL_THEME, isTerminalThemeId } from './terminalThemes';

const KEY = 'littera.settings.v1';

export const TERMINAL_FONT_MIN = 10;
export const TERMINAL_FONT_MAX = 20;

interface Stored {
  terminalTheme?: unknown;
  terminalFontSize?: unknown;
}

function load(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function clampFont(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 12;
  return Math.min(TERMINAL_FONT_MAX, Math.max(TERMINAL_FONT_MIN, Math.round(n)));
}

/** UI preferences kept across sessions in the webview's local storage. */
export const settings = createRoot(() => {
  const saved = load();
  const [terminalTheme, setTerminalTheme] = createSignal<string>(
    isTerminalThemeId(saved.terminalTheme) ? saved.terminalTheme : AUTO_TERMINAL_THEME,
  );
  const [terminalFontSize, setTerminalFontSizeRaw] = createSignal(clampFont(saved.terminalFontSize ?? 12));

  createEffect(() => {
    const value: Stored = { terminalTheme: terminalTheme(), terminalFontSize: terminalFontSize() };
    try {
      localStorage.setItem(KEY, JSON.stringify(value));
    } catch {
      // Storage unavailable: the preference lasts for this session only.
    }
  });

  return {
    terminalTheme,
    setTerminalTheme,
    terminalFontSize,
    setTerminalFontSize: (value: number) => setTerminalFontSizeRaw(clampFont(value)),
  };
});
