export type ThemeMode = 'light' | 'dark';

export interface ThemeTokens {
  id: string;
  name: string;
  description: string;
  mode: ThemeMode;
  menubarBg: string;
  menubarText: string;
  toolbarBg: string;
  toolbarText: string;
  toolbarHover: string;
  tabbarBg: string;
  tabActiveBg: string;
  tabHoverBg: string;
  sidebarBg: string;
  panel: string;
  editor: string;
  surface: string;
  text: string;
  strong: string;
  muted: string;
  accent: string;
  accentSoft: string;
  selection: string;
  border: string;
  rowHover: string;
  rowSelected: string;
  editorFont: string;
  codeFont: string;
  ok: string;
  warn: string;
  err: string;
  link: string;
}

const SANS_FONT = '-apple-system, BlinkMacSystemFont, "Avenir Next", Avenir, "Helvetica Neue", Helvetica, Ubuntu, Roboto, Noto, "Segoe UI", Arial, sans-serif';
const MONO_FONT = 'Inconsolata, monospace';

// Exact editor themes from the reference application source
// (source/common/modules/markdown-editor/theme/themes/*.ts and
// source/win-preferences/schema/appearance.ts): Berlin, Frankfurt,
// Bielefeld, Karl-Marx-Stadt and Bordeaux, each with Light/Dark variants.
const CITY_THEMES = [
  {
    key: 'berlin',
    name: 'Berlin',
    description:
      'An all-time classic: This theme has been part of the reference editor since the very beginning. A modern theme featuring the signatory green color and a sans-serif font.',
    primary: '#1cb27e',
    secondary: '#1cb27e',
    selectionLight: '#b4f0aacc',
    selectionDark: '#5aaa50cc',
    font: SANS_FONT,
    codeFont: MONO_FONT,
  },
  {
    key: 'frankfurt',
    name: 'Frankfurt',
    description:
      'In line with the spirit of the time-honoured Frankfurt School, this theme features a mature serif font paired with royal blue.',
    primary: '#1d75b3',
    secondary: '#1d75b3',
    selectionLight: '#c8dcf0cc',
    selectionDark: '#1d3786cc',
    font: 'Crimson, serif',
    codeFont: MONO_FONT,
  },
  {
    key: 'bielefeld',
    name: 'Bielefeld',
    description:
      "With its mellow orange and a monospaced font, this theme gets you as reminiscent of Niklas Luhmann's heyday as possible.",
    primary: '#ffb46c',
    secondary: '#ffb46c',
    selectionLight: '#cdcdaa',
    selectionDark: '#464650',
    font: '"Liberation Mono", monospace',
    codeFont: '"Liberation Mono", monospace',
  },
  {
    key: 'bordeaux',
    name: 'Bordeaux',
    description:
      "Design made in France: Enjoy writing with this theme's unagitated colors and beautiful monospaced font.",
    primary: '#1bd4e9',
    secondary: '#d02325',
    selectionLight: '#b8f0f6cc',
    selectionDark: '#0c616acc',
    font: MONO_FONT,
    codeFont: MONO_FONT,
  },
  {
    key: 'karl-marx-stadt',
    name: 'Karl-Marx-Stadt',
    description:
      "City names change, but their spirit remains: A forceful red complements this theme's progressive appeal and sans-serif font.",
    primary: '#dc2d2d',
    secondary: '#dc2d2d',
    selectionLight: '#fbceb1',
    selectionDark: '#a32323b3',
    font: SANS_FONT,
    codeFont: MONO_FONT,
  },
];

export const THEMES: ThemeTokens[] = CITY_THEMES.flatMap((p) => [
  {
    id: `${p.key}-light`,
    name: `${p.name} (Light)`,
    description: p.description,
    mode: 'light' as const,
    menubarBg: '#f0f0f0',
    menubarText: '#464650',
    toolbarBg: '#f5f5f5',
    toolbarText: '#55555e',
    toolbarHover: '#e6e6e6',
    tabbarBg: '#ebebeb',
    tabActiveBg: '#ffffff',
    tabHoverBg: '#dcdcdc',
    sidebarBg: '#f0f0f0',
    panel: '#f5f5f5',
    editor: '#ffffff',
    surface: '#fafafa',
    text: '#2c2c34',
    strong: '#141418',
    muted: '#787882',
    accent: p.primary,
    accentSoft: `${p.primary}1F`,
    selection: p.selectionLight,
    border: '#d5d5d8',
    rowHover: '#e2e2e6',
    rowSelected: p.primary,
    editorFont: p.font,
    codeFont: p.codeFont,
    ok: '#1cb27e',
    warn: '#d97706',
    err: '#dc2626',
    link: '#3c58c9',
  },
  {
    id: `${p.key}-dark`,
    name: `${p.name} (Dark)`,
    description: p.description,
    mode: 'dark' as const,
    menubarBg: '#2b2b30',
    menubarText: '#e6e6eb',
    toolbarBg: '#333333',
    toolbarText: '#c8c8d0',
    toolbarHover: '#424248',
    tabbarBg: '#161616',
    tabActiveBg: '#323232',
    tabHoverBg: '#26262a',
    sidebarBg: '#1e1e20',
    panel: '#28282c',
    editor: '#1b1b1e',
    surface: '#232328',
    text: '#dcdce2',
    strong: '#ffffff',
    muted: '#8e8e98',
    accent: p.primary,
    accentSoft: `${p.primary}2E`,
    selection: p.selectionDark,
    border: '#3e3e46',
    rowHover: '#2e2e36',
    rowSelected: p.primary,
    editorFont: p.font,
    codeFont: p.codeFont,
    ok: '#34d399',
    warn: '#fbbf24',
    err: '#f87171',
    link: '#7c96ff',
  },
]);

export function resolveTheme(id: string | null | undefined): ThemeTokens {
  if (!id) return THEMES[0];
  const exact = THEMES.find((t) => t.id === id);
  if (exact) return exact;
  // Backward compatibility if an old Littera theme id was persisted in session-v1.json
  if (id.startsWith('dark-')) return THEMES.find((t) => t.id === 'berlin-dark') ?? THEMES[1];
  return THEMES[0];
}
