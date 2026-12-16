import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import {
  BarChart3,
  BookOpen,
  CheckSquare,
  Code2,
  Columns2,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  Footprints,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Moon,
  PanelRight,
  Pilcrow,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Table,
  Tag,
  Terminal,
  Timer,
  Upload,
  X,
} from 'lucide-solid';
import type { ThemeTokens } from '../themes';
import { t } from '../i18n';
import type { TagCountDto } from '../api';
import type { ConvertOptionsDto } from '../api';
import type { DocKind } from '../data';
import type { Snippet } from '../snippets';
import type { WysiwygOptions } from '../wysiwyg/config';
import { TERMINAL_FONT_MAX, TERMINAL_FONT_MIN } from '../settings';

export type LeftPaneMode = 'fileManager' | 'globalSearch' | null;
export type PopoverKind = 'export' | 'stats' | 'tags' | 'table' | 'docInfo' | 'pomodoro' | null;

export interface PomodoroState {
  running: boolean;
  phase: 'work' | 'short' | 'long';
  remainingSec: number;
  totalSec: number;
  completed: number;
}

interface MenubarProps {
  hasDoc: boolean;
  darkMode: boolean;
  leftMode: LeftPaneMode;
  sidebarOpen: boolean;
  viewerOpen: boolean;
  drawerOpen: boolean;
  distractionFree: boolean;
  typewriter: boolean;
  focusMode: boolean;
  wysiwygPreview: boolean;
  onToggleWysiwyg: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onOpenFolder: () => void;
  onSave: () => void;
  onCloseTab: () => void;
  onPrint: () => void;
  onImport: () => void;
  onOpenExport: () => void;
  onPalette: () => void;
  onFindInDoc: () => void;
  onToggleLeft: (mode: 'fileManager' | 'globalSearch') => void;
  onToggleSidebar: () => void;
  onToggleViewer: () => void;
  onToggleDrawer: () => void;
  onToggleDistractionFree: () => void;
  onToggleTypewriter: () => void;
  onToggleFocus: () => void;
  onToggleDark: () => void;
  onOpenPreferences: () => void;
  onInsertMarkdown: (kind: string) => void;
  onOpenDoi: () => void;
  onRefreshTree: () => void;
}

export function AppMenubar(props: MenubarProps) {
  const [openMenu, setOpenMenu] = createSignal<string | null>(null);

  onMount(() => {
    const close = () => setOpenMenu(null);
    window.addEventListener('click', close);
    onCleanup(() => window.removeEventListener('click', close));
  });

  const menus = createMemo<{
    id: string;
    label: string;
    items: ({ sep: true } | { label: string; shortcut?: string; disabled?: () => boolean; run: () => void })[];
  }[]>(() => [
    {
      id: 'file',
      label: t('menu.file'),
      items: [
        { label: t('file.new'), shortcut: 'Ctrl+N', run: props.onNewFile },
        { label: t('file.newFolder'), run: props.onNewFolder },
        { label: t('file.openWs'), shortcut: 'Ctrl+O', run: props.onOpenFolder },
        { sep: true },
        { label: t('file.save'), shortcut: 'Ctrl+S', disabled: () => !props.hasDoc, run: props.onSave },
        { label: t('file.closeTab'), shortcut: 'Ctrl+W', disabled: () => !props.hasDoc, run: props.onCloseTab },
        { sep: true },
        { label: t('file.import'), run: props.onImport },
        { label: t('file.export'), shortcut: 'Ctrl+E', disabled: () => !props.hasDoc, run: props.onOpenExport },
        { label: t('file.print'), shortcut: 'Ctrl+P', disabled: () => !props.hasDoc, run: props.onPrint },
        { sep: true },
        { label: t('file.quickOpen'), shortcut: 'Ctrl+K', run: props.onPalette },
      ],
    },
    {
      id: 'edit',
      label: t('menu.edit'),
      items: [
        { label: t('edit.find'), shortcut: 'Ctrl+F', disabled: () => !props.hasDoc, run: props.onFindInDoc },
        { label: t('edit.searchAll'), shortcut: 'Ctrl+Shift+F', run: () => props.onToggleLeft('globalSearch') },
        { sep: true },
        { label: t('edit.bold'), shortcut: 'Ctrl+B', disabled: () => !props.hasDoc, run: () => props.onInsertMarkdown('bold') },
        { label: t('edit.italic'), shortcut: 'Ctrl+I', disabled: () => !props.hasDoc, run: () => props.onInsertMarkdown('italic') },
        { label: t('edit.link'), disabled: () => !props.hasDoc, run: () => props.onInsertMarkdown('link') },
        { label: t('edit.wikilink'), disabled: () => !props.hasDoc, run: () => props.onInsertMarkdown('wikilink') },
        { label: t('edit.cite'), disabled: () => !props.hasDoc, run: () => props.onInsertMarkdown('citation') },
        { label: t('edit.doi'), disabled: () => !props.hasDoc, run: props.onOpenDoi },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      items: [
        {
          label: props.leftMode === 'fileManager' ? t('view.hideFm') : t('view.showFm'),
          shortcut: 'Ctrl+!',
          run: () => props.onToggleLeft('fileManager'),
        },
        {
          label: props.sidebarOpen ? t('view.hideSidebar') : t('view.showSidebar'),
          run: props.onToggleSidebar,
        },
        {
          label: props.viewerOpen ? t('view.hidePreview') : t('view.showPreview'),
          run: props.onToggleViewer,
        },
        {
          label: `${props.wysiwygPreview ? '✓ ' : ''}${t('view.wysiwyg')}`,
          run: props.onToggleWysiwyg,
        },
        {
          label: props.drawerOpen ? t('view.hidePanel') : t('view.showPanel'),
          shortcut: 'Ctrl+J',
          run: props.onToggleDrawer,
        },
        { sep: true },
        { label: `${props.distractionFree ? '✓ ' : ''}${t('view.zen')}`, shortcut: 'F10', run: props.onToggleDistractionFree },
        { label: `${props.typewriter ? '✓ ' : ''}${t('view.typewriter')}`, shortcut: 'F8', run: props.onToggleTypewriter },
        { label: `${props.focusMode ? '✓ ' : ''}${t('view.focus')}`, shortcut: 'F7', run: props.onToggleFocus },
        { sep: true },
        { label: props.darkMode ? t('view.toLight') : t('view.toDark'), run: props.onToggleDark },
      ],
    },
    {
      id: 'workspaces',
      label: t('menu.workspaces'),
      items: [
        { label: t('ws.openFolder'), run: props.onOpenFolder },
        { label: t('ws.rescan'), run: props.onRefreshTree },
        { sep: true },
        { label: t('ws.prefs'), shortcut: 'Ctrl+,', run: props.onOpenPreferences },
      ],
    },
  ]);

  return (
    <div class="l-menubar" onClick={(e) => e.stopPropagation()}>
      <div class="l-menubar-items">
        <span style={{ 'font-weight': 700, padding: '0 8px 0 4px', color: 'var(--accent)', 'letter-spacing': '0.01em' }}>
          Littera
        </span>
        <For each={menus()}>
          {(menu) => (
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                class={`l-menu-trigger ${openMenu() === menu.id ? 'open' : ''}`}
                onClick={() => setOpenMenu((m) => (m === menu.id ? null : menu.id))}
                onMouseEnter={() => { if (openMenu() !== null) setOpenMenu(menu.id); }}
              >
                {menu.label}
              </button>
              <Show when={openMenu() === menu.id}>
                <div class="l-menu-dropdown" style={{ left: '0px' }}>
                  <For each={menu.items}>
                    {(item) =>
                      'sep' in item ? (
                        <div class="l-menu-sep" />
                      ) : (
                        <button
                          type="button"
                          class="l-menu-item"
                          disabled={item.disabled?.() ?? false}
                          onClick={() => {
                            setOpenMenu(null);
                            item.run();
                          }}
                        >
                          <span>{item.label}</span>
                          <Show when={item.shortcut}>
                            <span class="l-shortcut">{item.shortcut}</span>
                          </Show>
                        </button>
                      )
                    }
                  </For>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '0 6px', color: 'var(--muted)', 'font-size': '11.5px' }}>
        <button
          type="button"
          class="l-icon-btn"
          title={props.darkMode ? 'Light Mode' : 'Dark Mode'}
          aria-label="Toggle Light/Dark Mode"
          onClick={props.onToggleDark}
        >
          {props.darkMode ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </div>
    </div>
  );
}

interface ToolbarProps {
  theme: ThemeTokens;
  leftMode: LeftPaneMode;
  sidebarOpen: boolean;
  viewerOpen: boolean;
  drawerOpen: boolean;
  popover: PopoverKind;
  wordCount: number;
  charCount: number;
  pomodoro: PomodoroState;
  hasDoc: boolean;
  canToggleWysiwyg: boolean;
  wysiwygPreview: boolean;
  onToggleWysiwyg: () => void;
  onToggleLeft: (mode: 'fileManager' | 'globalSearch') => void;
  onOpenFolder: () => void;
  onNewFile: () => void;
  onImport: () => void;
  onTogglePopover: (p: Exclude<PopoverKind, null>) => void;
  onOpenPreferences: () => void;
  onToggleSidebar: () => void;
  onToggleViewer: () => void;
  onToggleDrawer: () => void;
  onInsertMarkdown: (kind: string) => void;
  onOpenDoi: () => void;
  onOpenPreview: () => void;
}

export function AppToolbar(props: ToolbarProps) {
  const ringPct = () => {
    const p = props.pomodoro;
    if (p.totalSec <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round(((p.totalSec - p.remainingSec) / p.totalSec) * 100)));
  };

  return (
    <div class="l-toolbar" role="toolbar" aria-label="Main toolbar">
      {/* Three-way toggle: File Manager | Global Search */}
      <div class="l-three-toggle" role="group" aria-label="Left panel switcher">
        <button
          type="button"
          class={props.leftMode === 'fileManager' ? 'active' : ''}
          title={`${t('tb.fm')} (Ctrl+!)`}
          aria-label={t('tb.fm')}
          onClick={() => props.onToggleLeft('fileManager')}
        >
          <HardDrive size={15} />
        </button>
        <button
          type="button"
          class={props.leftMode === 'globalSearch' ? 'active' : ''}
          title={`${t('tb.search')} (Ctrl+Shift+F)`}
          aria-label={t('tb.search')}
          onClick={() => props.onToggleLeft('globalSearch')}
        >
          <Search size={15} />
        </button>
      </div>

      <button type="button" class="l-tb-btn" title={t('tb.openWs')} onClick={props.onOpenFolder}>
        <FolderOpen size={16} />
      </button>
      <button
        type="button"
        class={`l-tb-btn ${props.popover === 'stats' ? 'active' : ''}`}
        title={t('tb.stats')}
        onClick={() => props.onTogglePopover('stats')}
      >
        <BarChart3 size={16} />
      </button>
      <button
        type="button"
        class={`l-tb-btn ${props.popover === 'tags' ? 'active' : ''}`}
        title={t('tb.tags')}
        onClick={() => props.onTogglePopover('tags')}
      >
        <Tag size={16} />
      </button>
      <button type="button" class="l-tb-btn" title={`${t('tb.prefs')} (Ctrl+,)`} onClick={props.onOpenPreferences}>
        <Settings size={16} />
      </button>
      <button type="button" class="l-tb-btn" title={`${t('tb.newFile')} (Ctrl+N)`} onClick={props.onNewFile}>
        <FilePlus2 size={16} />
      </button>

      <div class="l-tb-spacer" />

      <button
        type="button"
        class={`l-tb-btn ${props.popover === 'export' ? 'active' : ''}`}
        title={t('tb.export')}
        onClick={() => props.onTogglePopover('export')}
      >
        <Upload size={16} />
      </button>
      <button type="button" class="l-tb-btn" title={t('tb.import')} onClick={props.onImport}>
        <Download size={16} />
      </button>

      <div class="l-tb-divider" />

      <button type="button" class="l-tb-btn" title={t('tb.comment')} onClick={() => props.onInsertMarkdown('comment')}>
        <Code2 size={15} />
      </button>
      <button type="button" class="l-tb-btn" title={t('tb.link')} onClick={() => props.onInsertMarkdown('link')}>
        <Link2 size={15} />
      </button>
      <button type="button" class="l-tb-btn" title={t('tb.image')} onClick={() => props.onInsertMarkdown('image')}>
        <ImageIcon size={15} />
      </button>
      <button type="button" class="l-tb-btn" title={t('tb.task')} onClick={() => props.onInsertMarkdown('task')}>
        <CheckSquare size={15} />
      </button>
      <button
        type="button"
        class={`l-tb-btn ${props.popover === 'table' ? 'active' : ''}`}
        title={t('tb.table')}
        onClick={() => props.onTogglePopover('table')}
      >
        <Table size={15} />
      </button>
      <button type="button" class="l-tb-btn" title={t('tb.footnote')} onClick={() => props.onInsertMarkdown('footnote')}>
        <Footprints size={15} />
      </button>
      <button type="button" class="l-tb-btn" title={t('tb.doi')} onClick={props.onOpenDoi}>
        <Sparkles size={15} />
      </button>
      <Show when={props.hasDoc}>
        <button type="button" class="l-tb-btn" title={t('tb.preview')} onClick={props.onOpenPreview}>
          <Eye size={15} />
        </button>
      </Show>
      <Show when={props.canToggleWysiwyg}>
        <button
          type="button"
          class={`l-tb-btn ${props.wysiwygPreview ? 'active' : ''}`}
          title={t('tb.wysiwyg')}
          aria-label={t('tb.wysiwyg')}
          onClick={props.onToggleWysiwyg}
        >
          <Pilcrow size={15} />
        </button>
      </Show>
      <button
        type="button"
        class={`l-tb-btn ${props.viewerOpen ? 'active' : ''}`}
        title={t('tb.viewer')}
        aria-label={t('tb.viewer')}
        onClick={props.onToggleViewer}
      >
        <Columns2 size={16} />
      </button>
      <button
        type="button"
        class={`l-tb-btn ${props.drawerOpen ? 'active' : ''}`}
        title={`${t('tb.drawer')} (Ctrl+J)`}
        aria-label={t('tb.drawer')}
        onClick={props.onToggleDrawer}
      >
        <Terminal size={15} />
      </button>

      <div class="l-tb-spacer" />

      <button
        type="button"
        class="l-doc-info"
        title={t('tb.docInfo')}
        onClick={() => props.onTogglePopover('docInfo')}
      >
        <Show when={props.hasDoc} fallback={t('tb.noFile')}>
          {props.wordCount.toLocaleString()} {t('common.words')} · {props.charCount.toLocaleString()} {t('common.chars')}
        </Show>
      </button>

      <button
        type="button"
        class={`l-tb-btn ${props.popover === 'pomodoro' ? 'active' : ''}`}
        title={t('tb.pomodoro')}
        onClick={() => props.onTogglePopover('pomodoro')}
      >
        <Timer size={16} color={props.pomodoro.running ? props.theme.accent : undefined} />
        <Show when={props.pomodoro.running}>
          <span style={{ 'font-size': '11px', color: props.theme.accent, 'font-weight': 600 }}>
            {Math.floor(props.pomodoro.remainingSec / 60)}:{String(props.pomodoro.remainingSec % 60).padStart(2, '0')} ({ringPct()}%)
          </span>
        </Show>
      </button>

      <button
        type="button"
        class={`l-tb-btn ${props.sidebarOpen ? 'active' : ''}`}
        title={t('tb.sidebar')}
        aria-label={t('tb.sidebar')}
        onClick={props.onToggleSidebar}
      >
        <PanelRight size={16} />
      </button>
    </div>
  );
}

interface PopoversProps {
  popover: PopoverKind;
  onClose: () => void;
  hasDoc: boolean;
  docName: string;
  wordCount: number;
  charCount: number;
  lineCount: number;
  writingGoal: number;
  onGoalChange: (n: number) => void;
  readability: { words: number; sentences: number; flesch: number; grade: number } | null;
  tags: TagCountDto[];
  onPickTag: (tag: string) => void;
  onManageTags: () => void;
  engines: Record<string, boolean>;
  bibFiles: string[];
  projectTitle: string | null;
  projectChapters: number | null;
  docKind?: DocKind;
  onExportTypstPdf?: () => void;
  onExportTypstSvg?: () => void;
  onExportTypstPng?: (ppi: number) => void;
  onExportFormat: (fmt: 'html' | 'docx' | 'odt' | 'epub' | 'tex') => void;
  onExportAdvanced: (fmt: 'docx' | 'odt' | 'epub' | 'tex' | 'pdf', opts: ConvertOptionsDto, useProject: boolean) => void;
  onPickFile: () => Promise<string | null>;
  onInsertTable: (rows: number, cols: number) => void;
  onEditTable?: () => void;
  pomodoro: PomodoroState;
  onPomodoroStart: (minutes: number, phase: 'work' | 'short' | 'long') => void;
  onPomodoroStop: () => void;
}

export function AppPopovers(props: PopoversProps) {
  const [hoverCell, setHoverCell] = createSignal<[number, number]>([3, 3]);
  const [pdfEngine, setPdfEngine] = createSignal('pdflatex');
  const [bibSel, setBibSel] = createSignal('');
  const [templatePath, setTemplatePath] = createSignal('');
  const [defaultsPath, setDefaultsPath] = createSignal('');
  const [pngPpi, setPngPpi] = createSignal(144);

  const availableEngines = () => {
    const names = Object.entries(props.engines).filter(([, ok]) => ok).map(([n]) => n);
    return names.length > 0 ? names : ['pdflatex'];
  };

  const advOpts = (): ConvertOptionsDto => ({
    pdfEngine: pdfEngine() || undefined,
    bibliography: bibSel() ? [bibSel()] : undefined,
    template: templatePath().trim() || undefined,
    defaults: defaultsPath().trim() || undefined,
  });

  return (
    <Show when={props.popover}>
      <div class="l-popover-backdrop" onClick={props.onClose}>
        <Show when={props.popover === 'export'}>
          <div class="l-popover" style={{ left: '50%', transform: 'translateX(-50%)', width: '330px' }} onClick={(e) => e.stopPropagation()}>
            <h3>{t('ex.title')} "{props.docName || 'Document'}"</h3>
            <Show when={props.hasDoc} fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('ex.none')}</div>}>
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                <Show when={props.docKind === 'typst'}>
                  <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '6px' }}>
                    <Show when={props.onExportTypstPdf}>
                      <button type="button" class="l-btn primary" style={{ 'grid-column': '1 / -1' }} onClick={() => props.onExportTypstPdf?.()}>
                        Export Typst PDF (.pdf)
                      </button>
                    </Show>
                    <button type="button" class="l-btn" disabled={!props.onExportTypstSvg} onClick={() => props.onExportTypstSvg?.()}>
                      SVG pages (.svg)
                    </button>
                    <div style={{ display: 'flex', gap: '4px', 'min-width': 0 }}>
                      <select
                        class="l-select"
                        style={{ width: '76px', flex: '0 0 auto' }}
                        title="PNG resolution"
                        value={pngPpi()}
                        onChange={(e) => setPngPpi(Number(e.currentTarget.value) || 144)}
                      >
                        <option value="96">96</option>
                        <option value="144">144</option>
                        <option value="300">300</option>
                      </select>
                      <button
                        type="button"
                        class="l-btn"
                        style={{ flex: 1, 'min-width': 0 }}
                        disabled={!props.onExportTypstPng}
                        title="Export PNG pages at the selected DPI"
                        onClick={() => props.onExportTypstPng?.(pngPpi())}
                      >
                        PNG
                      </button>
                    </div>
                  </div>
                </Show>
                <button type="button" class={props.docKind === 'typst' ? 'l-btn' : 'l-btn primary'} onClick={() => props.onExportFormat('html')}>
                  {t('ex.html')}
                </button>
                <Show when={props.projectTitle}>
                  <div style={{ 'font-size': '11px', color: 'var(--muted)', 'margin-top': '4px' }}>
                    Project "{props.projectTitle}"{props.projectChapters !== null ? ` (${props.projectChapters} ${t('ex.chapters')})` : ''}
                  </div>
                  <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '6px' }}>
                    <For each={(['docx', 'odt', 'epub', 'tex', 'pdf'] as const)}>
                      {(fmt) => (
                        <button type="button" class="l-btn" onClick={() => props.onExportAdvanced(fmt, advOpts(), true)}>
                          Project .{fmt}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
                <div style={{ 'font-size': '11px', color: 'var(--muted)', 'margin-top': '4px' }}>{t('ex.via')}</div>
                <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '6px' }}>
                  <button type="button" class="l-btn" onClick={() => props.onExportAdvanced('docx', advOpts(), false)}>Word (.docx)</button>
                  <button type="button" class="l-btn" onClick={() => props.onExportAdvanced('odt', advOpts(), false)}>LibreOffice (.odt)</button>
                  <button type="button" class="l-btn" onClick={() => props.onExportAdvanced('epub', advOpts(), false)}>EPUB Book (.epub)</button>
                  <button type="button" class="l-btn" onClick={() => props.onExportAdvanced('tex', advOpts(), false)}>LaTeX (.tex)</button>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <select
                    class="l-select"
                    style={{ flex: 1 }}
                    value={pdfEngine()}
                    onChange={(e) => setPdfEngine(e.currentTarget.value)}
                    title="PDF engine"
                  >
                    <For each={availableEngines()}>{(n) => <option value={n}>{n}</option>}</For>
                  </select>
                  <button type="button" class="l-btn primary" style={{ flex: 1 }} onClick={() => props.onExportAdvanced('pdf', advOpts(), false)}>
                    {t('ex.pdf')}
                  </button>
                </div>
                <Show when={props.engines && Object.values(props.engines).every((v) => !v)}>
                  <div style={{ 'font-size': '11px', color: 'var(--warn)' }}>{t('ex.noEngine')}</div>
                </Show>
                <Show when={props.bibFiles.length > 0}>
                  <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-size': '11.5px', color: 'var(--muted)' }}>
                    {t('ex.bib')}
                    <select class="l-select" value={bibSel()} onChange={(e) => setBibSel(e.currentTarget.value)}>
                      <option value="">{t('ex.noneOpt')}</option>
                      <For each={props.bibFiles}>{(f) => <option value={f}>{f.split(/[\\/]/).pop()}</option>}</For>
                    </select>
                  </label>
                </Show>
                <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-size': '11.5px', color: 'var(--muted)' }}>
                  {t('ex.template')}
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      class="l-input"
                      style={{ flex: 1 }}
                      placeholder={t('ex.templatePh')}
                      value={templatePath()}
                      onInput={(e) => setTemplatePath(e.currentTarget.value)}
                    />
                    <button
                      type="button"
                      class="l-btn"
                      onClick={() => { void props.onPickFile().then((p) => { if (p) setTemplatePath(p); }); }}
                    >
                      {t('ex.browse')}
                    </button>
                  </div>
                </label>
                <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-size': '11.5px', color: 'var(--muted)' }}>
                  {t('ex.defaults')}
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      class="l-input"
                      style={{ flex: 1 }}
                      placeholder={t('ex.defaultsPh')}
                      value={defaultsPath()}
                      onInput={(e) => setDefaultsPath(e.currentTarget.value)}
                    />
                    <button
                      type="button"
                      class="l-btn"
                      onClick={() => { void props.onPickFile().then((p) => { if (p) setDefaultsPath(p); }); }}
                    >
                      {t('ex.browse')}
                    </button>
                  </div>
                </label>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={props.popover === 'stats'}>
          <div class="l-popover" style={{ left: 'clamp(8px, 110px, calc(100vw - 320px))' }} onClick={(e) => e.stopPropagation()}>
            <h3>{t('po.statsTitle')}</h3>
            <div class="l-card">
              <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
                <span>{t('po.docTitle')}</span>
                <strong>{props.wordCount.toLocaleString()} / {props.writingGoal.toLocaleString()} words</strong>
              </div>
              <div style={{ height: '6px', background: 'var(--panel)', 'border-radius': '999px', overflow: 'hidden', border: '1px solid var(--border)' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${Math.min(100, Math.round((props.wordCount / Math.max(1, props.writingGoal)) * 100))}%`,
                    background: 'var(--accent)',
                  }}
                />
              </div>
            </div>
            <label style={{ 'font-size': '11.5px', color: 'var(--muted)', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
              {t('po.dailyTarget', { n: props.writingGoal })}
              <input
                type="range"
                min="200"
                max="5000"
                step="100"
                value={props.writingGoal}
                onInput={(e) => props.onGoalChange(Number(e.currentTarget.value))}
              />
            </label>
            <div class="l-card">
              <div><strong>{t('po.readability')}</strong></div>
              <Show when={props.readability} fallback={
                <div style={{ color: 'var(--muted)' }}>{t('po.noReadability')}</div>
              }>
                <div>{t('po.sentences')}: {props.readability!.sentences.toLocaleString()}</div>
                <div>{t('po.flesch')}: {props.readability!.flesch} / 100 ({props.readability!.flesch >= 60 ? t('po.plain') : props.readability!.flesch >= 30 ? t('po.difficult') : t('po.veryDifficult')})</div>
                <div>{t('po.grade')}: {props.readability!.grade}</div>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={props.popover === 'tags'}>
          <div class="l-popover" style={{ left: 'clamp(8px, 145px, calc(100vw - 320px))' }} onClick={(e) => e.stopPropagation()}>
            <h3>{t('po.tagsTitle')} ({props.tags.length})</h3>
            <Show
              when={props.tags.length > 0}
              fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('tm.empty')}</div>}
            >
              <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
                <For each={props.tags.slice(0, 60)}>
                  {(t) => (
                    <button
                      type="button"
                      class="rb-small"
                      onClick={() => {
                        props.onClose();
                        props.onPickTag(t.tag);
                      }}
                    >
                      <span>{t.tag}</span>
                      <span style={{ color: 'var(--muted)', 'font-size': '10.5px' }}>({t.count})</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <div style={{ display: 'flex', 'justify-content': 'flex-end' }}>
              <button
                type="button"
                class="l-btn"
                onClick={() => {
                  props.onClose();
                  props.onManageTags();
                }}
              >
                {t('po.manage')}
              </button>
            </div>
          </div>
        </Show>

        <Show when={props.popover === 'table'}>
          <div class="l-popover" style={{ left: '52%', transform: 'translateX(-50%)', width: '210px' }} onClick={(e) => e.stopPropagation()}>
            <h3>{t('po.tableTitle')} ({hoverCell()[0]}×{hoverCell()[1]})</h3>
            <div style={{ display: 'grid', 'grid-template-columns': 'repeat(6, 24px)', gap: '4px', 'justify-content': 'center' }}>
              <For each={Array.from({ length: 36 }, (_, i) => [Math.floor(i / 6) + 1, (i % 6) + 1] as [number, number])}>
                {([r, c]) => {
                  const active = () => r <= hoverCell()[0] && c <= hoverCell()[1];
                  return (
                    <button
                      type="button"
                      aria-label={`${r} by ${c} table`}
                      style={{
                        width: '24px',
                        height: '24px',
                        border: `1px solid ${active() ? 'var(--accent)' : 'var(--border)'}`,
                        'border-radius': '3px',
                        background: active() ? 'var(--accent-soft)' : 'var(--editor)',
                        cursor: 'pointer',
                      }}
                      onMouseEnter={() => setHoverCell([r, c])}
                      onClick={() => {
                        props.onInsertTable(r, c);
                        props.onClose();
                      }}
                    />
                  );
                }}
              </For>
            </div>
            <Show when={props.onEditTable}>
              <button
                type="button"
                class="l-btn"
                style={{ 'margin-top': '8px', width: '100%' }}
                onClick={() => {
                  props.onEditTable?.();
                  props.onClose();
                }}
              >
                Edit table at cursor…
              </button>
            </Show>
          </div>
        </Show>

        <Show when={props.popover === 'docInfo'}>
          <div class="l-popover" style={{ right: '80px' }} onClick={(e) => e.stopPropagation()}>
            <h3>{t('po.docTitle')}</h3>
            <div class="l-card">
              <div><strong>{t('po.file')}:</strong> {props.docName || '—'}</div>
              <div><strong>{t('po.words')}:</strong> {props.wordCount.toLocaleString()}</div>
              <div><strong>{t('po.chars')}:</strong> {props.charCount.toLocaleString()}</div>
              <div><strong>{t('po.lines')}:</strong> {props.lineCount.toLocaleString()}</div>
              <div><strong>{t('po.readTime')}:</strong> {Math.max(1, Math.ceil(props.wordCount / 220))} min</div>
            </div>
          </div>
        </Show>

        <Show when={props.popover === 'pomodoro'}>
          <div class="l-popover" style={{ right: '32px' }} onClick={(e) => e.stopPropagation()}>
            <h3>{t('po.pomoTitle')}</h3>
            <div style={{ 'font-size': '26px', 'font-weight': 700, 'text-align': 'center', color: 'var(--strong)', 'font-variant-numeric': 'tabular-nums' }}>
              {Math.floor(props.pomodoro.remainingSec / 60)}:{String(props.pomodoro.remainingSec % 60).padStart(2, '0')}
            </div>
            <div style={{ 'text-align': 'center', 'font-size': '11.5px', color: 'var(--muted)' }}>
              Phase: {props.pomodoro.phase === 'work' ? t('po.phaseWork') : props.pomodoro.phase === 'short' ? t('po.phaseShort') : t('po.phaseLong')} · {t('po.completed')}: {props.pomodoro.completed}
            </div>
            <div style={{ display: 'flex', gap: '6px', 'justify-content': 'center' }}>
              <Show
                when={props.pomodoro.running}
                fallback={
                  <>
                    <button type="button" class="l-btn primary" onClick={() => props.onPomodoroStart(25, 'work')}>{t('po.start25')}</button>
                    <button type="button" class="l-btn" onClick={() => props.onPomodoroStart(5, 'short')}>{t('po.start5')}</button>
                    <button type="button" class="l-btn" onClick={() => props.onPomodoroStart(15, 'long')}>{t('po.start15')}</button>
                  </>
                }
              >
                <button type="button" class="l-btn" onClick={props.onPomodoroStop}>{t('po.stop')}</button>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}

interface PreferencesModalProps {
  open: boolean;
  themes: ThemeTokens[];
  themeId: string;
  editorFontSize: number;
  editorMaxWidth: number;
  cslStyle: string;
  cslStyles: string[];
  languageCode: string;
  languages: { code: string; name: string }[];
  typewriter: boolean;
  focusMode: boolean;
  showStatusbar: boolean;
  wysiwyg: WysiwygOptions;
  onWysiwyg: (next: WysiwygOptions) => void;
  onTheme: (id: string) => void;
  onFontSize: (n: number) => void;
  onMaxWidth: (n: number) => void;
  onCsl: (s: string) => void;
  onLanguage: (code: string) => void;
  onTypewriter: (v: boolean) => void;
  onFocusMode: (v: boolean) => void;
  onShowStatusbar: (v: boolean) => void;
  mdLint: boolean;
  typstLint: boolean;
  proofingEnabled: boolean;
  proofLang: string;
  snippets: Snippet[];
  customSnippets: Snippet[];
  onAddSnippet: (prefix: string, body: string) => void;
  onDeleteSnippet: (prefix: string) => void;
  onToggleMdLint: (v: boolean) => void;
  onToggleTypstLint: (v: boolean) => void;
  onToggleProofing: (v: boolean) => void;
  onProofLang: (code: string) => void;
  terminalThemes?: { id: string; name: string }[];
  terminalTheme?: string;
  terminalFontSize?: number;
  onTerminalTheme?: (id: string) => void;
  onTerminalFontSize?: (n: number) => void;
  onClose: () => void;
}

const PROOF_LANGS: [string, string][] = [
  ['en', 'English'],
  ['pt', 'Português'],
  ['es', 'Español'],
  ['de', 'Deutsch'],
  ['fr', 'Français'],
  ['it', 'Italiano'],
];

export function PreferencesModal(props: PreferencesModalProps) {
  const [tab, setTab] = createSignal<'general' | 'editor' | 'citations' | 'appearance' | 'snippets'>('appearance');
  const [newPrefix, setNewPrefix] = createSignal('');
  const [newBody, setNewBody] = createSignal('');

  return (
    <Show when={props.open}>
      <div class="l-modal-backdrop" role="dialog" aria-modal="true" aria-label="Preferences" onClick={props.onClose}>
        <div class="l-modal" onClick={(e) => e.stopPropagation()}>
          <div class="l-modal-header">
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px' }}>
              <SlidersHorizontal size={16} /> Preferences
            </span>
            <button type="button" class="l-btn" onClick={props.onClose}>Close</button>
          </div>

          <div style={{ display: 'flex', gap: '4px', padding: '8px 16px', 'border-bottom': '1px solid var(--border)', background: 'var(--sidebar-bg)' }}>
            <For each={[
              ['appearance', t('pf.appearance')],
              ['editor', t('pf.editor')],
              ['citations', t('pf.citations')],
              ['snippets', t('pf.snippets')],
              ['general', t('pf.general')],
            ] as const}>
              {([id, label]) => (
                <button type="button" class={`rb-small ${tab() === id ? 'on' : ''}`} onClick={() => setTab(id)}>
                  {label}
                </button>
              )}
            </For>
          </div>

          <div class="l-modal-body">
            <Show when={tab() === 'appearance'}>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>{t('pf.theme')}</strong>
                <select class="l-select" value={props.themeId} onChange={(e) => props.onTheme(e.currentTarget.value)}>
                  <For each={props.themes}>{(t) => <option value={t.id}>{t.name}</option>}</For>
                </select>
                <span style={{ color: 'var(--muted)', 'font-size': '11.5px' }}>
                  {props.themes.find((t) => t.id === props.themeId)?.description ?? ''}
                </span>
              </label>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input type="checkbox" checked={props.showStatusbar} onChange={(e) => props.onShowStatusbar(e.currentTarget.checked)} />
                {t('pf.statusbar')}
              </label>
              <Show when={props.terminalThemes && props.onTerminalTheme}>
                <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                  <strong>Terminal Theme</strong>
                  <select
                    class="l-select"
                    value={props.terminalTheme ?? 'auto'}
                    onChange={(e) => props.onTerminalTheme?.(e.currentTarget.value)}
                  >
                    <For each={props.terminalThemes}>{(th) => <option value={th.id}>{th.name}</option>}</For>
                  </select>
                </label>
              </Show>
              <Show when={props.onTerminalFontSize}>
                <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                  <strong>Terminal Font Size ({props.terminalFontSize ?? 12} px)</strong>
                  <input
                    type="range"
                    min={TERMINAL_FONT_MIN}
                    max={TERMINAL_FONT_MAX}
                    step="1"
                    value={props.terminalFontSize ?? 12}
                    onInput={(e) => props.onTerminalFontSize?.(Number(e.currentTarget.value))}
                  />
                </label>
              </Show>
            </Show>

            <Show when={tab() === 'editor'}>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>{t('pf.fontSize')} ({props.editorFontSize} px)</strong>
                <input
                  type="range"
                  min="12"
                  max="26"
                  step="1"
                  value={props.editorFontSize}
                  onInput={(e) => props.onFontSize(Number(e.currentTarget.value))}
                />
              </label>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>{t('pf.textWidth')} ({props.editorMaxWidth} px)</strong>
                <input
                  type="range"
                  min="600"
                  max="1200"
                  step="20"
                  value={props.editorMaxWidth}
                  onInput={(e) => props.onMaxWidth(Number(e.currentTarget.value))}
                />
              </label>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input type="checkbox" checked={props.typewriter} onChange={(e) => props.onTypewriter(e.currentTarget.checked)} />
                Typewriter Mode (center active line — F8)
              </label>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input type="checkbox" checked={props.focusMode} onChange={(e) => props.onFocusMode(e.currentTarget.checked)} />
                Focus Mode (dim non-active lines — F7)
              </label>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>{t('pf.markdownRendering')}</strong>
                <select
                  class="l-select"
                  value={props.wysiwyg.renderingMode}
                  onChange={(e) =>
                    props.onWysiwyg({
                      ...props.wysiwyg,
                      renderingMode: e.currentTarget.value === 'raw' ? 'raw' : 'preview',
                    })
                  }
                >
                  <option value="preview">{t('pf.wysiwygPreview')}</option>
                  <option value="raw">{t('pf.wysiwygRaw')}</option>
                </select>
              </label>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input
                  type="checkbox"
                  checked={props.wysiwyg.previewModeShowSyntaxWhenCursorIsAdjacent}
                  onChange={(e) =>
                    props.onWysiwyg({ ...props.wysiwyg, previewModeShowSyntaxWhenCursorIsAdjacent: e.currentTarget.checked })
                  }
                />
                {t('pf.showSyntaxAdjacent')}
              </label>
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px', opacity: props.wysiwyg.renderingMode === 'raw' ? 0.5 : 1 }}>
                <strong>{t('pf.wysiwygElements')}</strong>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderHeadings} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderHeadings: e.currentTarget.checked })} />
                  {t('pf.renderHeadings')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderEmphasis} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderEmphasis: e.currentTarget.checked })} />
                  {t('pf.renderEmphasis')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderLinks} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderLinks: e.currentTarget.checked })} />
                  {t('pf.renderLinks')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderImages} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderImages: e.currentTarget.checked })} />
                  {t('pf.renderImages')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderMath} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderMath: e.currentTarget.checked })} />
                  {t('pf.renderMath')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderTasks} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderTasks: e.currentTarget.checked })} />
                  {t('pf.renderTasks')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderCitations} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderCitations: e.currentTarget.checked })} />
                  {t('pf.renderCitations')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderTables} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderTables: e.currentTarget.checked })} />
                  {t('pf.renderTables')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderAdmonitions} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderAdmonitions: e.currentTarget.checked })} />
                  {t('pf.renderAdmonitions')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderHorizontalRules} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderHorizontalRules: e.currentTarget.checked })} />
                  {t('pf.renderHorizontalRules')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderPandoc} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderPandoc: e.currentTarget.checked })} />
                  {t('pf.renderPandoc')}
                </label>
                <label style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                  <input type="checkbox" disabled={props.wysiwyg.renderingMode === 'raw'} checked={props.wysiwyg.renderIframes} onChange={(e) => props.onWysiwyg({ ...props.wysiwyg, renderIframes: e.currentTarget.checked })} />
                  {t('pf.renderIframes')}
                </label>
              </div>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input type="checkbox" checked={props.mdLint} onChange={(e) => props.onToggleMdLint(e.currentTarget.checked)} />
                {t('pf.mdLint')}
              </label>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input type="checkbox" checked={props.typstLint} onChange={(e) => props.onToggleTypstLint(e.currentTarget.checked)} />
                {t('pf.typstLint')}
              </label>
              <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '12.5px' }}>
                <input type="checkbox" checked={props.proofingEnabled} onChange={(e) => props.onToggleProofing(e.currentTarget.checked)} />
                {t('pf.proofing')}
              </label>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>{t('pf.proofLang')}</strong>
                <select class="l-select" value={props.proofLang} onChange={(e) => props.onProofLang(e.currentTarget.value)}>
                  <option value="">{t('pf.proofingAuto')}</option>
                  <For each={PROOF_LANGS}>{([code, name]) => <option value={code}>{name}</option>}</For>
                </select>
              </label>
            </Show>

            <Show when={tab() === 'citations'}>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>{t('pf.csl')}</strong>
                <select class="l-select" value={props.cslStyle} onChange={(e) => props.onCsl(e.currentTarget.value)}>
                  <For each={props.cslStyles}>{(s) => <option value={s}>{s}</option>}</For>
                </select>
              </label>
            </Show>

            <Show when={tab() === 'snippets'}>
              <div style={{ 'font-size': '12px', color: 'var(--muted)' }}>
                Type a prefix and press <strong>Tab</strong> in the editor to expand. Tab jumps between $1, $2… placeholders.
              </div>
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'max-height': '30vh', overflow: 'auto' }}>
                <For each={props.snippets}>
                  {(s) => (
                    <div class="l-card" style={{ 'flex-direction': 'row', 'align-items': 'center', 'justify-content': 'space-between' }}>
                      <div>
                        <code>{s.prefix}</code>
                        <div style={{ color: 'var(--muted)', 'font-size': '11px' }}>{s.description}</div>
                      </div>
                      <Show when={props.customSnippets.some((c) => c.prefix === s.prefix)}>
                        <button type="button" class="l-icon-btn" title={`Delete custom snippet ${s.prefix}`} onClick={() => props.onDeleteSnippet(s.prefix)}>
                          <X size={13} />
                        </button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>New custom snippet</strong>
                <input
                  class="l-input"
                  placeholder="prefix (e.g. sig)"
                  value={newPrefix()}
                  onInput={(e) => setNewPrefix(e.currentTarget.value)}
                />
                <input
                  class="l-input"
                  placeholder="body — use $1, $2, $0, $CURRENT_DATE…"
                  value={newBody()}
                  onInput={(e) => setNewBody(e.currentTarget.value)}
                />
                <div>
                  <button
                    type="button"
                    class="l-btn primary"
                    onClick={() => {
                      const p = newPrefix().trim();
                      if (!p || !newBody().trim()) return;
                      props.onAddSnippet(p, newBody());
                      setNewPrefix('');
                      setNewBody('');
                    }}
                  >
                    Add snippet
                  </button>
                </div>
              </label>
            </Show>

            <Show when={tab() === 'general'}>
              <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': '12.5px' }}>
                <strong>Interface Language</strong>
                <select class="l-select" value={props.languageCode} onChange={(e) => props.onLanguage(e.currentTarget.value)}>
                  <For each={props.languages}>{(l) => <option value={l.code}>{l.name}</option>}</For>
                </select>
              </label>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}

interface PreviewModalProps {
  open: boolean;
  title: string;
  html: string;
  onClose: () => void;
}

export function MarkdownPreviewModal(props: PreviewModalProps) {
  return (
    <Show when={props.open}>
      <div class="l-modal-backdrop" role="dialog" aria-modal="true" aria-label="Document Preview" onClick={props.onClose}>
        <div class="l-modal" style={{ width: 'min(820px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
          <div class="l-modal-header">
            <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px' }}>
              <BookOpen size={16} /> Preview — {props.title}
            </span>
            <button type="button" class="l-btn" onClick={props.onClose}>Close</button>
          </div>
          <div class="l-modal-body" style={{ background: 'var(--editor)', padding: '24px 36px' }}>
            {/* eslint-disable-next-line solid/no-innerhtml */}
            <div class="markdown-content" innerHTML={props.html} />
          </div>
        </div>
      </div>
    </Show>
  );
}
