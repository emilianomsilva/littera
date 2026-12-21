import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Code2, FileText, Maximize2, RefreshCw, X } from 'lucide-solid';
import { CSL_STYLES, INITIAL_WORKSPACES, LANGUAGES, type DocFile, type DocKind, type WorkspaceFolder } from './data';
import {
  acceptReload,
  acknowledgeRecovery,
  bibKeys,
  bootstrap,
  checkTypstInstalled,
  closeWorkspaceBackend,
  combineProject,
  compileTypst,
  createFile,
  errMsg,
  exportHtmlFile,
  exportTypstPages,
  exportTypstPdf,
  fileExists,
  forgetDocument,
  getFileTarget,
  getPendingFiles,
  isConflict,
  languageToolCheck,
  lintMarkdown,
  lintTypst,
  listBibFiles,
  listWorkspaceFiles,
  listWorkspaceTags,
  locateProject,
  onDiskChange,
  onOpenFiles,
  openDocument,
  openWorkspace,
  pandocConvertAdvanced,
  pandocEngines,
  pandocImport,
  pandocStatus,
  pickImportFile,
  pickSaveFile,
  pickWorkspaceFolder,
  proofStatus as fetchProofStatus,
  readability,
  readDocument,
  readFile,
  renderMarkdown,
  saveDocument,
  selectBackendPath,
  setWindowState,
  spellCheck,
  syncDocuments,
  unwatchPath,
  watchPath,
  writeFile,
  type BackendDocument,
  type ConvertOptionsDto,
  type ReadabilityDto,
  type TagCountDto,
  type WritingIssueDto,
} from './api';
import { BUILTIN_SNIPPETS, loadCustomSnippets, saveCustomSnippets, type Snippet } from './snippets';
import { THEMES, resolveTheme } from './themes';
import FileManagerPane, { type FileManagerMode, type RootFile, type TreeChange } from './components/FileManagerPane';
import MarkdownEditorPane from './components/MarkdownEditorPane';
import RightSidebar, { type RightSidebarTab } from './components/RightSidebar';
import StatusBar from './components/StatusBar';
import Toasts, { type Toast } from './components/Toasts';
import TagManagerModal from './components/TagManagerModal';
import ProjectPropertiesModal from './components/ProjectPropertiesModal';
import Drawer, { type DrawerTab, type TypstDiag } from './components/Drawer';
import UnifiedViewer from './components/UnifiedViewer';
import { settings } from './settings';
import { loadWysiwygOptions, normalizeWysiwygOptions, saveWysiwygOptions, type WysiwygOptions } from './wysiwyg/config';
import { TERMINAL_THEMES, resolveTerminalTheme } from './terminalThemes';
import { setUiLang, t } from './i18n';
import { confirmDialog, promptDialog, DialogsHost } from './dialogs';
import { renameEntryOnDisk, validateEntryName } from './fileOps';
import {
  baseNameOf,
  emptyWorkspaceOrder,
  isPathWithin,
  loadWorkspaceOrder,
  parentDirOf,
  removePathFromOrder,
  renamePathInOrder,
  saveWorkspaceOrder,
  setDirectoryOrder,
  type WorkspaceOrder,
} from './workspaceOrder';
import CommandPalette, { type PaletteCommand } from './components/CommandPalette';
import {
  MarkdownPreviewModal,
  PreferencesModal,
  AppMenubar,
  AppPopovers,
  AppToolbar,
  type LeftPaneMode,
  type PomodoroState,
  type PopoverKind,
} from './components/AppChrome';

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function kindForPath(p: string): DocKind {
  const lower = p.toLowerCase();
  if (lower.endsWith('.typ')) return 'typst';
  if (lower.endsWith('.bib')) return 'bib';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (/\.(md|markdown|mdown|mkdn|mdwn|mdtxt|mdtext)$/.test(lower)) return 'markdown';
  return 'plain';
}

function mapRightTab(raw: unknown): RightSidebarTab {
  if (raw === 'toc' || raw === 'TOC') return 'toc';
  if (raw === 'references') return 'references';
  if (raw === 'relatedFiles' || raw === 'Backlinks') return 'relatedFiles';
  if (raw === 'attachments') return 'attachments';
  if (raw === 'graph') return 'graph';
  return 'toc';
}

function loadRecentFiles(): string[] {
  try {
    const raw = localStorage.getItem('littera.recent.v1');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string').slice(0, 12) : [];
  } catch {
    return [];
  }
}

function loadBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === '1';
  } catch {
    return fallback;
  }
}

const PROOF_LANGS = ['', 'en', 'pt', 'es', 'de', 'fr', 'it'];

function loadProofLang(): string {
  try {
    const raw = localStorage.getItem('littera.proofing.lang.v1') ?? '';
    return PROOF_LANGS.includes(raw) ? raw : '';
  } catch {
    return '';
  }
}

export default function App() {
  const [themeId, setThemeId] = createSignal('berlin-light');
  const [language, setLanguage] = createSignal(LANGUAGES[0]);
  const [cslStyle, setCslStyle] = createSignal(CSL_STYLES[0]);
  const [workspaces, setWorkspaces] = createSignal<WorkspaceFolder[]>(INITIAL_WORKSPACES);
  const [docs, setDocs] = createSignal<DocFile[]>([]);
  const [openTabIds, setOpenTabIds] = createSignal<string[]>([]);
  const [activeId, setActiveId] = createSignal<string>('');

  // 3-column split panes & view toggles
  const [leftMode, setLeftMode] = createSignal<LeftPaneMode>('fileManager');
  const [fileManagerMode, setFileManagerMode] = createSignal<FileManagerMode>('combined');
  const [selectedFolder, setSelectedFolder] = createSignal('');
  const [leftWidth, setLeftWidth] = createSignal(260);
  const [sidebarOpen, setSidebarOpen] = createSignal(true);
  const [sidebarWidth, setSidebarWidth] = createSignal(260);
  const [rightTab, setRightTab] = createSignal<RightSidebarTab>('toc');
  const [showStatusbar, setShowStatusbar] = createSignal(true);
  const [editorFontSize, setEditorFontSize] = createSignal(16);
  const [editorMaxWidth, setEditorMaxWidth] = createSignal(880);
  const [fileSort, setFileSort] = createSignal('name-asc');
  const [workspaceOrders, setWorkspaceOrders] = createSignal<Record<string, WorkspaceOrder>>({});
  const [wysiwyg, setWysiwyg] = createSignal<WysiwygOptions>(loadWysiwygOptions());
  const toggleWysiwyg = () =>
    setWysiwyg((prev) => ({
      ...prev,
      renderingMode: prev.renderingMode === 'preview' ? 'raw' : 'preview',
    }));
  createEffect(() => saveWysiwygOptions(wysiwyg()));

  // Center split preview + bottom panel (Terminal / Diagnostics / Output)
  const [viewerOpen, setViewerOpen] = createSignal(false);
  const [editorRatio, setEditorRatio] = createSignal(0.5);
  const [viewerZoom, setViewerZoom] = createSignal(100);
  const [viewerDarkPage, setViewerDarkPage] = createSignal(false);
  const [viewerReadingMode, setViewerReadingMode] = createSignal(false);
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const [drawerCollapsed, setDrawerCollapsed] = createSignal(false);
  const [drawerHeight, setDrawerHeight] = createSignal(220);
  const [drawerTab, setDrawerTab] = createSignal<DrawerTab>('Terminal');
  const [typstSvg, setTypstSvg] = createSignal<string | null>(null);
  const [projectPropsRoot, setProjectPropsRoot] = createSignal<string | null>(null);
  const [typstDiags, setTypstDiags] = createSignal<TypstDiag[]>([]);
  const [typstCompiling, setTypstCompiling] = createSignal(false);
  const [typstMs, setTypstMs] = createSignal<number | null>(null);
  const [typstAvailable, setTypstAvailable] = createSignal<boolean | null>(null);

  // Writing / focus state
  const [distractionFree, setDistractionFree] = createSignal(false);
  const [typewriter, setTypewriter] = createSignal(false);
  const [focusMode, setFocusMode] = createSignal(false);
  const [writingGoal, setWritingGoal] = createSignal(1200);
  const [cursorLine, setCursorLine] = createSignal(1);
  const [cursorCol, setCursorCol] = createSignal(1);

  // Popovers & modals
  const [popover, setPopover] = createSignal<PopoverKind>(null);
  const [prefsOpen, setPrefsOpen] = createSignal(false);
  const [paletteOpen, setPaletteOpen] = createSignal(false);
  const [paletteQuery, setPaletteQuery] = createSignal('');
  const [doiOpen, setDoiOpen] = createSignal(false);
  const [doiInput, setDoiInput] = createSignal('10.48550/arXiv.1706.03762');
  const [doiLoading, setDoiLoading] = createSignal(false);
  const [doiError, setDoiError] = createSignal<string | null>(null);
  const [previewOpen, setPreviewOpen] = createSignal(false);
  const [previewHtml, setPreviewHtml] = createSignal('');
  const [printHtml, setPrintHtml] = createSignal('');
  const [tagManagerOpen, setTagManagerOpen] = createSignal(false);
  const [recentFiles, setRecentFiles] = createSignal<string[]>(loadRecentFiles());
  const [pdfEngines, setPdfEngines] = createSignal<Record<string, boolean>>({});
  const [exportBibFiles, setExportBibFiles] = createSignal<string[]>([]);
  const [exportProject, setExportProject] = createSignal<{ root: string; title: string; chapters: number | null } | null>(null);

  // Phase 3 (writing review): spell map, citation keys, snippets, per-file target
  const [spellWords, setSpellWords] = createSignal<Record<string, string[]>>({});
  const [citeKeys, setCiteKeys] = createSignal<string[]>([]);
  const [customSnippets, setCustomSnippets] = createSignal<Snippet[]>(loadCustomSnippets());
  const allSnippets = createMemo<Snippet[]>(() => [...BUILTIN_SNIPPETS, ...customSnippets()]);
  const [writingDiags, setWritingDiags] = createSignal<{ line: number; column: number; message: string; severity: string }[]>([]);
  const [lintIssues, setLintIssues] = createSignal<WritingIssueDto[]>([]);
  const [mdLint, setMdLint] = createSignal(loadBool('littera.mdLint.v1', true));
  const [typstLint, setTypstLint] = createSignal(loadBool('littera.typstLint.v1', true));
  const [proofingEnabled, setProofingEnabled] = createSignal(loadBool('littera.proofing.enabled.v1', true));
  const [proofLang, setProofLang] = createSignal(loadProofLang());
  const [readabilityStats, setReadabilityStats] = createSignal<ReadabilityDto | null>(null);
  const [proofStatus, setProofStatus] = createSignal<{ hunspell: boolean; aspell: boolean; languageTool: boolean } | null>(null);
  const [fileTarget, setFileTarget] = createSignal(0);

  // Global search triggers & workspace index helpers
  let tagTriggerSeq = 0;
  const [externalTagFilter, setExternalTagFilter] = createSignal<{ tag: string; seq: number } | undefined>(undefined);
  const triggerTagSearch = (tag: string) => {
    setLeftMode('globalSearch');
    setExternalTagFilter({ tag, seq: ++tagTriggerSeq });
  };
  const [workspaceTags, setWorkspaceTags] = createSignal<TagCountDto[]>([]);
  const [workspaceNoteNames, setWorkspaceNoteNames] = createSignal<string[]>([]);
  const [treeTick, setTreeTick] = createSignal(0);
  const [treeChange, setTreeChange] = createSignal<TreeChange | null>(null);
  let treeChangeSeq = 0;
  let derivedRefreshTimer: number | undefined;
  const [renamingTabId, setRenamingTabId] = createSignal<string | null>(null);
  const [tabRenameValue, setTabRenameValue] = createSignal('');

  // Session / disk conflict state
  const [bootstrapped, setBootstrapped] = createSignal(false);
  const [recoveryError, setRecoveryError] = createSignal<string | null>(null);
  const [docMode, setDocMode] = createSignal(false);
  const [externalBanner, setExternalBanner] = createSignal(false);
  const [externalPath, setExternalPath] = createSignal('');
  const [conflictDoc, setConflictDoc] = createSignal<DocFile | null>(null);
  const [conflictCurrent, setConflictCurrent] = createSignal('');

  // Pomodoro
  const [pomodoro, setPomodoro] = createSignal<PomodoroState>({
    running: false,
    phase: 'work',
    remainingSec: 25 * 60,
    totalSec: 25 * 60,
    completed: 0,
  });

  // Toasts
  const [toasts, setToasts] = createSignal<Toast[]>([]);
  let toastId = 0;
  const toastTimers = new Set<number>();
  const pushToast = (kind: Toast['kind'], text: string) => {
    const id = ++toastId;
    setToasts((p) => [...p.slice(-3), { id, kind, text }]);
    const t = window.setTimeout(() => {
      toastTimers.delete(t);
      setToasts((p) => p.filter((x) => x.id !== id));
    }, 5500);
    toastTimers.add(t);
  };

  onMount(() => {
    const onProjectProps = (e: Event) => {
      const root = (e as CustomEvent<string>).detail;
      if (typeof root === 'string' && root) setProjectPropsRoot(root);
    };
    const onOpenPathLine = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string; line?: number }>).detail;
      if (!detail?.path) return;
      const name = detail.path.split(/[\\/]/).pop() || detail.path;
      void handleSelectFile(detail.path, name, kindForPath(detail.path), detail.line);
    };
    window.addEventListener('littera:project-properties', onProjectProps);
    window.addEventListener('littera:open-path-line', onOpenPathLine);
    onCleanup(() => {
      window.removeEventListener('littera:project-properties', onProjectProps);
      window.removeEventListener('littera:open-path-line', onOpenPathLine);
    });
  });

  const theme = createMemo(() => resolveTheme(themeId()));
  const openDocs = createMemo(() => openTabIds().map((id) => docs().find((d) => d.id === id)).filter((d): d is DocFile => Boolean(d)));
  const activeDoc = createMemo(() => docs().find((d) => d.id === activeId()) ?? null);
  const activeDocMeta = createMemo(
    () => {
      const d = activeDoc();
      return d ? { id: d.id, path: d.path, kind: d.kind, name: d.name } : null;
    },
    undefined,
    { equals: (a, b) => a?.id === b?.id && a?.path === b?.path && a?.kind === b?.kind && a?.name === b?.name },
  );
  const tagNamesList = createMemo(() => workspaceTags().map((item) => item.tag));
  const filteredLintIssues = createMemo(() => [
    ...lintIssues().filter((m) => m.line > 0),
    ...typstDiags()
      .filter((d) => d.line > 0)
      .map((d) => ({
        line: d.line,
        column: Math.max(1, d.column),
        length: 8,
        message: d.message,
        severity: d.severity,
      })),
  ]);

  const docStats = createMemo(() => {
    const content = activeDoc()?.content ?? '';
    let words = 0;
    let lines = 1;
    let inWord = false;
    for (let i = 0; i < content.length; i++) {
      const c = content.charCodeAt(i);
      if (c === 10) lines++;
      const ws = c === 32 || c === 10 || c === 13 || c === 9;
      if (ws) {
        inWord = false;
      } else if (!inWord) {
        inWord = true;
        words++;
      }
    }
    return { words, chars: content.length, lines };
  });
  const wordCount = createMemo(() => docStats().words);
  const charCount = createMemo(() => docStats().chars);
  const lineCount = createMemo(() => docStats().lines);

  const emitInsert = (text: string) => window.dispatchEvent(new CustomEvent('littera:insert-text', { detail: text }));
  const emitFormat = (kind: string) => window.dispatchEvent(new CustomEvent('littera:format', { detail: kind }));
  const gotoLine = (line: number) => window.dispatchEvent(new CustomEvent('littera:goto-line', { detail: line }));

  const toggleLeftMode = (mode: 'fileManager' | 'globalSearch') => {
    setLeftMode((prev) => (prev === mode ? null : mode));
  };

  const toggleDarkLight = () => {
    const cur = theme();
    const base = cur.id.replace(/-(light|dark)$/, '');
    setThemeId(`${base}-${cur.mode === 'dark' ? 'light' : 'dark'}`);
  };

  const openDoc = (id: string) => {
    if (!openTabIds().includes(id)) {
      setOpenTabIds((prev) => [...prev, id]);
    }
    setActiveId(id);
    setExternalBanner(false);
  };

  const closeTab = async (id: string): Promise<boolean> => {
    const doc = docs().find((d) => d.id === id);
    if (doc?.dirty) {
      const ok = await confirmDialog({
        title: t('dg.unsavedTitle'),
        message: t('dg.unsavedMsg', { name: doc.name }),
        okLabel: t('dg.discard'),
      });
      if (!ok) return false;
    }
    if (docMode() && doc && doc.kind !== 'pdf') forgetDocument(id).catch(() => {});
    if (doc?.path) unwatchPath(doc.path).catch(() => {});
    // Compute the next tab state up front (no signal writes nested inside an
    // updater, which can abort the reactive flush mid-close).
    const nextTabs = openTabIds().filter((x) => x !== id);
    const nextActive = activeId() === id ? (nextTabs[nextTabs.length - 1] ?? '') : activeId();
    setDocs((prev) => prev.filter((d) => d.id !== id));
    setOpenTabIds(nextTabs);
    if (nextActive !== activeId()) setActiveId(nextActive);
    return true;
  };

  const beginTabRename = (doc: DocFile) => {
    if (!doc.path) return;
    setTabRenameValue(doc.name);
    setRenamingTabId(doc.id);
  };

  const cancelTabRename = () => {
    setRenamingTabId(null);
  };

  const commitTabRename = async () => {
    const id = renamingTabId();
    if (!id) return;
    const doc = docs().find((d) => d.id === id);
    const raw = tabRenameValue();
    setRenamingTabId(null);
    if (!doc || !doc.path) return;
    let nextName = raw.trim();
    if (!nextName) {
      pushToast('error', 'Name cannot be empty');
      return;
    }
    if (nextName === doc.name) return;
    if (!/\.[a-z0-9]+$/i.test(nextName)) {
      const ext = /\.[^.]+$/.exec(doc.name)?.[0];
      if (ext) nextName += ext;
    }
    if (nextName === doc.name) return;
    const invalid = validateEntryName(nextName);
    if (invalid) {
      pushToast('error', invalid);
      return;
    }
    const nextPath = `${parentDirOf(doc.path)}/${nextName}`;
    if (await fileExists(nextPath).catch(() => false)) {
      pushToast('error', `${nextName} already exists`);
      return;
    }
    try {
      const ws = workspaceForPath(doc.path);
      await renameEntryOnDisk(doc.path, nextPath, ws?.path, false);
      applyPathRename(doc.path, nextPath);
      notifyTreeChanged([doc.path, nextPath]);
      pushToast('ok', `Renamed to ${nextName}`);
    } catch (e) {
      pushToast('error', `Rename failed: ${errMsg(e)}`);
    }
  };

  const toBackendDoc = (d: DocFile): BackendDocument => ({
    id: d.id,
    name: d.name,
    path: d.path,
    text: d.content,
    savedText: d.baseContent,
    revision: d.revision,
    savedRevision: d.revision,
    diskVersion: null,
    owner: d.owner ?? 'main',
  });

  const saveDocById = async (docId: string, silent = false, force = false): Promise<boolean> => {
    const doc = docs().find((d) => d.id === docId);
    if (!doc || !doc.path) {
      if (!silent) pushToast('info', 'No file open to save');
      return false;
    }
    if (!doc.dirty && !silent && !force) return true;
    const submittedText = doc.content;

    if (docMode()) {
      try {
        const saved = await saveDocument(toBackendDoc(doc), null, force);
        setDocs((prev) =>
          prev.map((d) => {
            if (d.id !== doc.id) return d;
            const unchanged = d.content === submittedText;
            return {
              ...d,
              content: unchanged ? saved.text : d.content,
              baseContent: saved.savedText,
              dirty: !unchanged,
              revision: saved.revision,
              name: saved.name,
            };
          }),
        );
        if (!silent) pushToast('ok', `Saved ${doc.name}`);
        return true;
      } catch (e) {
        if (!force && isConflict(e)) {
          try {
            const disk = await readDocument(doc.id);
            setConflictDoc(doc);
            setConflictCurrent(disk.text);
          } catch {
            setConflictDoc(doc);
            setConflictCurrent('');
          }
          pushToast('error', `Conflict: ${doc.name} changed on disk`);
          return false;
        }
        pushToast('error', `Save failed: ${errMsg(e)}`);
        return false;
      }
    }

    try {
      const out = await writeFile(doc.path, submittedText, force ? null : doc.baseContent);
      if (out.conflict) {
        setConflictDoc(doc);
        setConflictCurrent(out.current ?? '');
        pushToast('error', `Conflict: ${doc.name} changed on disk`);
        return false;
      }
      setDocs((prev) =>
        prev.map((d) => {
          if (d.id !== doc.id) return d;
          const unchanged = d.content === submittedText;
          return { ...d, dirty: !unchanged, baseContent: submittedText };
        }),
      );
      if (!silent) pushToast('ok', `Saved ${doc.name}`);
      return true;
    } catch (e) {
      pushToast('error', `Save failed: ${errMsg(e)}`);
      return false;
    }
  };

  const saveActive = async (silent = false, force = false): Promise<boolean> => {
    const doc = activeDoc();
    if (!doc) {
      if (!silent) pushToast('info', 'No file open to save');
      return false;
    }
    return saveDocById(doc.id, silent, force);
  };

  const scheduleDerivedRefresh = (delay = 450) => {
    window.clearTimeout(derivedRefreshTimer);
    derivedRefreshTimer = window.setTimeout(() => setTreeTick((t) => t + 1), delay);
  };

  /** Targeted file-tree refresh; omitted paths mean an explicit full refresh of loaded folders. */
  const notifyTreeChanged = (paths?: string[]) => {
    setTreeChange({
      paths: paths ? [...paths] : [],
      all: paths === undefined,
      seq: ++treeChangeSeq,
    });
    scheduleDerivedRefresh();
  };

  const orderLoaded = new Set<string>();
  const orderLoads = new Map<string, Promise<WorkspaceOrder>>();
  const orderQueues = new Map<string, Promise<void>>();

  const ensureWorkspaceOrder = (root: string): Promise<WorkspaceOrder> => {
    if (orderLoaded.has(root)) return Promise.resolve(workspaceOrders()[root] ?? emptyWorkspaceOrder());
    const pending = orderLoads.get(root);
    if (pending) return pending;
    const load = loadWorkspaceOrder(root).then((order) => {
      orderLoaded.add(root);
      orderLoads.delete(root);
      setWorkspaceOrders((prev) => ({ ...prev, [root]: order }));
      return order;
    });
    orderLoads.set(root, load);
    return load;
  };

  const updateWorkspaceOrder = (root: string, mutate: (order: WorkspaceOrder) => WorkspaceOrder) => {
    const previous = orderQueues.get(root) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(async () => {
        if (!workspaces().some((w) => w.path === root)) return;
        const loaded = await ensureWorkspaceOrder(root);
        if (!workspaces().some((w) => w.path === root)) return;
        const current = workspaceOrders()[root] ?? loaded;
        const updated = mutate(current);
        setWorkspaceOrders((prev) => ({ ...prev, [root]: updated }));
        await saveWorkspaceOrder(root, updated);
      })
      .catch((e) => pushToast('error', `Could not save file order: ${errMsg(e)}`));
    orderQueues.set(root, next);
    return next;
  };

  const applyPathRename = (oldPath: string, newPath: string) => {
    setDocs((prev) =>
      prev.map((d) => {
        if (d.path === oldPath) {
          unwatchPath(oldPath).catch(() => {});
          watchPath(newPath).catch(() => {});
          return { ...d, path: newPath, name: baseNameOf(newPath) };
        }
        if (isPathWithin(oldPath, d.path)) {
          const nextPath = newPath + d.path.slice(oldPath.length);
          unwatchPath(d.path).catch(() => {});
          watchPath(nextPath).catch(() => {});
          return { ...d, path: nextPath, name: baseNameOf(nextPath) };
        }
        return d;
      }),
    );
    const sel = selectedFolder();
    if (isPathWithin(oldPath, sel)) {
      setSelectedFolder(newPath + sel.slice(oldPath.length));
    }
    const ws = workspaceForPath(newPath) ?? workspaceForPath(oldPath);
    if (ws) {
      void updateWorkspaceOrder(ws.path, (order) => renamePathInOrder(order, ws.path, oldPath, newPath));
    }
  };

  const addWorkspace = (path: string, name: string) => {
    if (workspaces().some((w) => w.path === path)) {
      void ensureWorkspaceOrder(path);
      return;
    }
    setWorkspaces((prev) => [...prev, { id: `ws-${Date.now()}-${prev.length}`, name, path }]);
    void ensureWorkspaceOrder(path);
  };

  const closeWorkspace = (id: string) => {
    const ws = workspaces().find((w) => w.id === id);
    if (!ws) return;
    const removed = new Set(
      docs()
        .filter((d) => d.workspaceId === id || d.path.startsWith(ws.path + '/') || d.path.startsWith(ws.path + '\\'))
        .map((d) => d.id),
    );
    unwatchPath(ws.path).catch(() => {});
    closeWorkspaceBackend(ws.path).catch(() => {});
    if (docMode()) {
      for (const did of removed) forgetDocument(did).catch(() => {});
    }
    orderLoaded.delete(ws.path);
    orderLoads.delete(ws.path);
    orderQueues.delete(ws.path);
    setWorkspaceOrders((prev) => {
      if (!(ws.path in prev)) return prev;
      const next = { ...prev };
      delete next[ws.path];
      return next;
    });
    setWorkspaces((prev) => prev.filter((w) => w.id !== id));
    // Keep the selected folder inside a remaining workspace.
    const sel = selectedFolder();
    if (sel === ws.path || sel.startsWith(ws.path + '/') || sel.startsWith(ws.path + '\\')) {
      const remaining = workspaces().filter((w) => w.id !== id);
      setSelectedFolder(remaining[0]?.path ?? '');
    }
    setDocs((prev) => prev.filter((d) => !removed.has(d.id)));
    setOpenTabIds((prev) => {
      const next = prev.filter((tid) => !removed.has(tid));
      if (removed.has(activeId())) setActiveId(next.length > 0 ? next[next.length - 1] : '');
      return next;
    });
  };

  const workspaceIdForPath = (filePath: string) => {
    const hit = workspaces().find((w) => filePath === w.path || filePath.startsWith(w.path + '/') || filePath.startsWith(w.path + '\\'));
    return hit?.id ?? workspaces()[0]?.id ?? 'default';
  };

  const workspaceForPath = (filePath: string) => {
    if (!filePath) return undefined;
    return workspaces().find((w) => filePath === w.path || filePath.startsWith(w.path + '/') || filePath.startsWith(w.path + '\\'));
  };

  /** Workspace that new files/folders/imports belong to: selected folder wins, then active doc, then first. */
  const targetWorkspace = () => {
    const selWs = workspaceForPath(selectedFolder());
    if (selWs) return selWs;
    const active = activeDoc();
    if (active) {
      const activeWs = workspaceForPath(active.path);
      if (activeWs) return activeWs;
    }
    return workspaces()[0];
  };

  /** Directory new notes/folders are created in (selected folder when possible). */
  const targetDirForNew = () => {
    const sel = selectedFolder();
    if (sel && workspaceForPath(sel)) return sel;
    return targetWorkspace()?.path;
  };

  /** Standalone files open outside any workspace — "Files" section. */
  const rootFiles = createMemo<RootFile[]>(() =>
    docs()
      .filter((d) => !workspaceForPath(d.path))
      .map((d) => ({ path: d.path, name: d.name, kind: d.kind })),
  );

  const handleSelectFile = async (path: string, name: string, kind: DocKind, line?: number) => {
    setRecentFiles((prev) => {
      const next = [path, ...prev.filter((p) => p !== path)].slice(0, 12);
      try {
        localStorage.setItem('littera.recent.v1', JSON.stringify(next));
      } catch { /* ignore */ }
      return next;
    });
    const existing = docs().find((d) => d.path === path);
    if (existing) {
      openDoc(existing.id);
      if (line && line > 0) requestAnimationFrame(() => gotoLine(line));
      return;
    }

    if (kind === 'pdf') {
      const newDoc: DocFile = {
        id: path,
        name,
        path,
        workspaceId: workspaceIdForPath(path),
        kind,
        content: '',
        baseContent: '',
        dirty: false,
        revision: 0,
      };
      setDocs((prev) => [...prev, newDoc]);
      openDoc(newDoc.id);
      setViewerOpen(true);
      return;
    }

    if (docMode()) {
      try {
        const opened = await openDocument(path);
        if (!opened) {
          pushToast('info', `${name} is open in another window`);
          return;
        }
        const newDoc: DocFile = {
          id: opened.id,
          name: opened.name,
          path: opened.path ?? path,
          workspaceId: workspaceIdForPath(opened.path ?? path),
          kind,
          content: opened.text,
          baseContent: opened.savedText,
          dirty: false,
          owner: opened.owner,
          revision: opened.revision,
        };
        setDocs((prev) => [...prev, newDoc]);
        openDoc(newDoc.id);
        watchPath(newDoc.path).catch(() => {});
        if (line && line > 0) requestAnimationFrame(() => gotoLine(line));
      } catch (e) {
        pushToast('error', `Failed to open ${name}: ${errMsg(e)}`);
      }
      return;
    }

    try {
      const content = await readFile(path);
      const newDoc: DocFile = {
        id: path,
        name,
        path,
        workspaceId: workspaceIdForPath(path),
        kind,
        content,
        baseContent: content,
        dirty: false,
        revision: 0,
      };
      setDocs((prev) => [...prev, newDoc]);
      openDoc(newDoc.id);
      watchPath(path).catch(() => {});
      if (line && line > 0) requestAnimationFrame(() => gotoLine(line));
    } catch (e) {
      pushToast('error', `Failed to open ${name}: ${errMsg(e)}`);
    }
  };

  const handleOpenFolder = async () => {
    try {
      const path = await pickWorkspaceFolder();
      if (!path) return;
      await openWorkspace(path);
      const name = path.split(/[\\/]/).pop() || 'workspace';
      addWorkspace(path, name);
      setSelectedFolder(path);
      watchPath(path).catch(() => {});
      setLeftMode('fileManager');
      scheduleDerivedRefresh();
      pushToast('ok', `Opened workspace ${name}`);
    } catch (e) {
      pushToast('error', `Failed to open folder: ${errMsg(e)}`);
    }
  };

  let creatingBlankNote = false;
  const createBlankNote = async (dirOverride?: string) => {
    if (creatingBlankNote) return;
    const overrideWs = dirOverride ? workspaceForPath(dirOverride) : undefined;
    const ws = overrideWs ?? targetWorkspace();
    const requestedDir = dirOverride ? dirOverride.replace(/[\\/]+$/, '') : targetDirForNew();
    const dir = overrideWs ? requestedDir : (requestedDir ?? ws?.path);
    if (!ws || !dir) {
      pushToast('info', 'Open a folder workspace first');
      return;
    }
    creatingBlankNote = true;
    try {
      let name = 'untitled.md';
      let path = `${dir}/${name}`;
      for (let i = 2; await fileExists(path).catch(() => false); i++) {
        name = `untitled-${i}.md`;
        path = `${dir}/${name}`;
      }
      await createFile(path, false); // blank 0-byte Markdown note
      notifyTreeChanged([path]);
      await handleSelectFile(path, name, 'markdown');
    } catch (e) {
      pushToast('error', `Failed to create file: ${errMsg(e)}`);
    } finally {
      creatingBlankNote = false;
    }
  };

  const handleNewFile = async () => {
    await createBlankNote();
  };

  const handleNewFolder = async () => {
    const dir = targetDirForNew();
    if (!dir) {
      pushToast('info', 'Open a folder workspace first');
      return;
    }
    const raw = await promptDialog({ title: t('fm.newFolderBtn'), defaultValue: 'notes' });
    const name = raw?.trim();
    const invalid = name ? validateEntryName(name) : 'Name cannot be empty';
    if (!name || invalid) return;
    const full = `${dir.replace(/[\\/]+$/, '')}/${name}`;
    try {
      await createFile(full, true);
      notifyTreeChanged([full]);
      pushToast('ok', `Created folder ${name}`);
    } catch (e) {
      pushToast('error', `Failed to create folder: ${errMsg(e)}`);
    }
  };

  const openOrCreateWikilink = async (target: string) => {
    const clean = target.trim().replace(/\.[a-z0-9]+$/i, '');
    if (!clean) return;
    const names = [clean, `${clean}.md`, `${clean}.markdown`, `${clean}.txt`];
    const open = docs().find((d) => names.includes(d.name));
    if (open) {
      openDoc(open.id);
      return;
    }
    for (const ws of workspaces()) {
      try {
        const list = await listWorkspaceFiles(ws.path);
        const hit = list.files.find((f) => names.includes(f.name) || f.name.replace(/\.[^.]+$/, '') === clean);
        if (hit) {
          await handleSelectFile(hit.path, hit.name, kindForPath(hit.name));
          return;
        }
      } catch { /* next workspace */ }
    }
    const ws = targetWorkspace();
    const destDir = targetDirForNew() ?? ws?.path;
    if (!ws || !destDir) {
      pushToast('info', `No note named "${clean}"`);
      return;
    }
    const cleaned = `${clean}.md`;
    const ok = await confirmDialog({
      title: t('dg.createNote'),
      message: t('dg.createNoteMsg', { name: clean, file: cleaned }),
      okLabel: t('dg.create'),
    });
    if (!ok) return;
    const dest = `${destDir}/${cleaned}`;
    try {
      await createFile(dest, false);
      await writeFile(dest, `# ${clean}\n\n`, null);
      notifyTreeChanged([dest]);
      await handleSelectFile(dest, `${clean}.md`, 'markdown');
    } catch (e) {
      pushToast('error', `Could not create note: ${errMsg(e)}`);
    }
  };

  const handleImport = async () => {
    const destDir = targetDirForNew();
    if (!destDir) {
      pushToast('info', 'Open a folder workspace first');
      return;
    }
    try {
      const picked = await pickImportFile();
      if (!picked) return;
      const ext = picked.split('.').pop()?.toLowerCase() ?? '';
      if (!['docx', 'odt', 'epub', 'html'].includes(ext)) {
        pushToast('error', `Unsupported file type .${ext}`);
        return;
      }
      const st = await pandocStatus().catch(() => ({ available: false, version: null as string | null }));
      if (!st.available) {
        pushToast('error', 'Pandoc is not installed (https://pandoc.org/installing.html)');
        return;
      }
      const res = await pandocImport(picked, ext);
      const base = picked.split(/[\\/]/).pop()?.replace(/\.[a-z0-9]+$/i, '') ?? 'imported';
      let name = `${base}.md`;
      let dest = `${destDir}/${name}`;
      for (let i = 2; await fileExists(dest).catch(() => false); i++) {
        name = `${base}-${i}.md`;
        dest = `${destDir}/${name}`;
      }
      await createFile(dest, false);
      await writeFile(dest, res.markdown, null);
      notifyTreeChanged([dest]);
      await handleSelectFile(dest, name, 'markdown');
      pushToast('ok', `Imported ${name}`);
    } catch (e) {
      pushToast('error', `Import failed: ${errMsg(e)}`);
    }
  };

  const handleExportFormat = async (fmt: 'html' | 'docx' | 'odt' | 'epub' | 'tex') => {
    if (fmt !== 'html') {
      await handleExportAdvanced(fmt, {}, false);
      return;
    }
    const doc = activeDoc();
    if (!doc) return;
    setPopover(null);
    const stem = doc.name.replace(/\.[^.]+$/, '');
    try {
      const dest = await pickSaveFile(`${stem}.html`, [{ name: 'HTML', extensions: ['html'] }]);
      if (!dest) return;
      const body = await renderMarkdown(doc.content).catch(() => `<pre>${escapeHtml(doc.content)}</pre>`);
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(doc.name)}</title></head><body>${body}</body></html>`;
      await exportHtmlFile(dest, html);
      pushToast('ok', `Exported ${dest.split(/[\\/]/).pop()}`);
    } catch (e) {
      pushToast('error', `Export failed: ${errMsg(e)}`);
    }
  };

  const handleExportAdvanced = async (
    fmt: 'docx' | 'odt' | 'epub' | 'tex' | 'pdf',
    opts: ConvertOptionsDto,
    useProject: boolean,
  ) => {
    const doc = activeDoc();
    if (!doc && !useProject) return;
    setPopover(null);
    try {
      const st = await pandocStatus().catch(() => ({ available: false, version: null as string | null }));
      if (!st.available) {
        pushToast('error', 'Pandoc is required to export this format');
        return;
      }
      let markdown = doc?.content ?? '';
      let stem = doc?.name.replace(/\.[^.]+$/, '') ?? 'export';
      if (useProject && exportProject()) {
        const proj = exportProject()!;
        const combined = await combineProject(proj.root);
        markdown = combined.markdown;
        stem = combined.title.replace(/\.[^.]+$/, '') || proj.title;
      }
      if (!markdown.trim()) {
        pushToast('info', 'Nothing to export');
        return;
      }
      const cleanOpts: ConvertOptionsDto = {
        pdfEngine: opts.pdfEngine || undefined,
        csl: opts.csl?.trim() || undefined,
        bibliography: opts.bibliography?.length ? opts.bibliography : undefined,
        template: opts.template?.trim() || undefined,
        defaults: opts.defaults?.trim() || undefined,
      };
      const picked = await pickSaveFile(`${stem}.${fmt}`, [{ name: fmt.toUpperCase(), extensions: [fmt] }]);
      if (!picked) return;
      const dest = picked;
      await pandocConvertAdvanced(markdown, fmt, dest, cleanOpts);
      pushToast('ok', `Exported ${dest.split(/[\\/]/).pop()}`);
    } catch (e) {
      pushToast('error', `Export failed: ${errMsg(e)}`);
    }
  };

  const handleExportTypstPdf = async () => {
    const doc = activeDoc();
    if (!doc || doc.kind !== 'typst') return;
    setPopover(null);
    const stem = doc.name.replace(/\.[^.]+$/, '');
    try {
      const dest = await pickSaveFile(`${stem}.pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
      if (!dest) return;
      await exportTypstPdf(doc.path, doc.content, dest);
      pushToast('ok', `Exported ${dest.split(/[\\/]/).pop()}`);
    } catch (e) {
      pushToast('error', `Typst PDF export failed: ${errMsg(e)}`);
    }
  };

  const handleExportTypstPages = async (format: 'svg' | 'png', ppi = 144) => {
    const doc = activeDoc();
    if (!doc || doc.kind !== 'typst') return;
    setPopover(null);
    const stem = doc.name.replace(/\.[^.]+$/, '');
    const ext = format === 'svg' ? 'svg' : 'png';
    try {
      const dest = await pickSaveFile(`${stem}.${ext}`, [{ name: ext.toUpperCase(), extensions: [ext] }]);
      if (!dest) return;
      const paths = await exportTypstPages(doc.path, doc.content, dest, format, ppi);
      if (paths.length <= 1) {
        pushToast('ok', `Exported ${(paths[0] ?? dest).split(/[\\/]/).pop()}`);
      } else {
        pushToast('ok', `Exported ${paths.length} ${format.toUpperCase()} pages`);
      }
    } catch (e) {
      pushToast('error', `Typst ${format.toUpperCase()} export failed: ${errMsg(e)}`);
    }
  };

  const handleDoiInsert = async () => {
    const doi = doiInput().trim().replace(/^doi:/i, '');
    if (!doi) {
      setDoiError('Enter a DOI first');
      return;
    }
    setDoiLoading(true);
    setDoiError(null);
    try {
      const res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`Crossref: HTTP ${res.status}`);
      const data = await res.json();
      const m = data.message ?? {};
      const key =
        (m.author?.[0]?.family ?? 'unknown').toLowerCase().replace(/[^a-z]/g, '') +
        (m.published?.['date-parts']?.[0]?.[0] ?? 'nodate');
      const authors = (m.author ?? []).map((a: { family?: string; given?: string }) => `${a.family ?? ''}, ${a.given ?? ''}`.trim()).join(' and ');
      const bib = `[@${key}]\n\n\`\`\`bibtex\n@article{${key},\n  author = {${authors}},\n  title = {${(m.title ?? []).join(' ')}},\n  journal = {${(m['container-title'] ?? []).join(' ')}},\n  year = {${m.published?.['date-parts']?.[0]?.[0] ?? ''}},\n  doi = {${m.DOI ?? doi}}\n}\n\`\`\`\n`;
      emitInsert(bib);
      setDoiOpen(false);
      pushToast('ok', `Inserted citation @${key}`);
    } catch (e) {
      setDoiError(`Lookup failed: ${errMsg(e)}`);
    } finally {
      setDoiLoading(false);
    }
  };

  const openPreview = async () => {
    const doc = activeDoc();
    if (!doc) return;
    if (doc.kind === 'typst') {
      const res = await compileTypst(doc.path, doc.content).catch((e) => ({
        pdf: null,
        svg: null,
        diagnostics: [{ line: 0, column: 0, message: errMsg(e), severity: 'error' }],
      }));
      const diags = res.diagnostics ?? [];
      const diagBox = diags.length > 0
        ? `<div class="typst-error-box"><div class="typst-error-title">Typst diagnostics (${diags.length})</div>${diags.map((d) => `<div class="typst-error-item">${escapeHtml(String(d.severity))}${d.line > 0 ? `:${d.line}:${d.column}` : ''} — ${escapeHtml(d.message)}</div>`).join('')}</div>`
        : '';
      const body = res.svg ? `<div class="typst-svg-wrap">${res.svg}</div>` : (!diagBox ? `<pre>${escapeHtml(doc.content)}</pre>` : '');
      setPreviewHtml(`${diagBox}${body}`);
      setPreviewOpen(true);
      return;
    }
    const html = doc.kind === 'markdown'
      ? await renderMarkdown(doc.content).catch(() => `<pre>${escapeHtml(doc.content)}</pre>`)
      : `<pre>${escapeHtml(doc.content)}</pre>`;
    setPreviewHtml(html);
    setPreviewOpen(true);
  };

  const handlePrint = async () => {
    const doc = activeDoc();
    if (!doc) {
      pushToast('info', 'No document open to print');
      return;
    }
    try {
      let body: string;
      if (doc.kind === 'typst') {
        const svg = typstSvg() || (await compileTypst(doc.path, doc.content).then((r) => r.svg).catch(() => null));
        body = svg ? `<div class="typst-svg-wrap">${svg}</div>` : `<pre>${escapeHtml(doc.content)}</pre>`;
      } else if (doc.kind === 'markdown') {
        body = await renderMarkdown(doc.content).catch(() => `<pre>${escapeHtml(doc.content)}</pre>`);
      } else {
        body = `<pre>${escapeHtml(doc.content)}</pre>`;
      }
      setPrintHtml(`<h1>${escapeHtml(doc.name)}</h1>${body}`);
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    } catch (e) {
      pushToast('error', `Print failed: ${errMsg(e)}`);
    }
  };

  const dragCleanups = new Set<() => void>();
  const startDrag = (onMove: (e: MouseEvent) => void) => {
    const move = (e: MouseEvent) => onMove(e);
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      dragCleanups.delete(up);
    };
    dragCleanups.add(up);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const openOsFile = async (p: string) => {
    const name = p.split(/[\\/]/).pop() || p;
    await handleSelectFile(p, name, kindForPath(p));
  };

  // Refresh workspace tag cloud + autocomplete note list
  createEffect(() => {
    treeTick();
    const wss = workspaces();
    if (wss.length === 0) {
      setWorkspaceTags([]);
      setWorkspaceNoteNames([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const tagMap = new Map<string, number>();
      const noteSet = new Set<string>();
      for (const ws of wss) {
        try {
          const [tList, fList] = await Promise.all([listWorkspaceTags(ws.path), listWorkspaceFiles(ws.path)]);
          for (const t of tList) tagMap.set(t.tag, (tagMap.get(t.tag) ?? 0) + t.count);
          for (const f of fList.files) noteSet.add(f.name.replace(/\.[^.]+$/, ''));
        } catch { /* skip */ }
      }
      if (!cancelled) {
        setWorkspaceTags(
          Array.from(tagMap.entries())
            .map(([tag, count]) => ({ tag, count }))
            .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
        );
        setWorkspaceNoteNames(Array.from(noteSet).sort());
      }
    })();
    return () => { cancelled = true; };
  });

  // Pomodoro 1s ticker
  onMount(() => {
    const pomoTimer = window.setInterval(() => {
      setPomodoro((p) => {
        if (!p.running) return p;
        if (p.remainingSec <= 1) {
          pushToast('ok', `Pomodoro ${p.phase} session finished!`);
          return { ...p, running: false, remainingSec: 0, completed: p.phase === 'work' ? p.completed + 1 : p.completed };
        }
        return { ...p, remainingSec: p.remainingSec - 1 };
      });
    }, 1000);

    onCleanup(() => window.clearInterval(pomoTimer));
  });

  // Full UI-state restore: local cache first, backend session (source of truth) after.
  const VALID_FM_MODES: FileManagerMode[] = ['combined', 'thin', 'expanded'];
  const asFileManagerMode = (v: unknown): FileManagerMode | null =>
    typeof v === 'string' && (VALID_FM_MODES as string[]).includes(v) ? (v as FileManagerMode) : null;
  const VALID_DRAWER_TABS: DrawerTab[] = ['Terminal', 'Diagnostics', 'Output'];
  const asDrawerTab = (v: unknown): DrawerTab | null =>
    typeof v === 'string' && (VALID_DRAWER_TABS as string[]).includes(v) ? (v as DrawerTab) : null;

  // Bootstrap & listeners
  onMount(() => {
    try {
      const saved = localStorage.getItem('littera.ui.v1');
      if (saved) {
        const p = JSON.parse(saved);
        if (p.themeId) setThemeId(resolveTheme(p.themeId).id);
        if (p.language) setLanguage(LANGUAGES.find((l) => l.code === p.language) || LANGUAGES[0]);
        if (typeof p.leftWidth === 'number') setLeftWidth(p.leftWidth);
        if (typeof p.sidebarOpen === 'boolean') setSidebarOpen(p.sidebarOpen);
        if (typeof p.sidebarWidth === 'number') setSidebarWidth(p.sidebarWidth);
        if (p.rightTab) setRightTab(mapRightTab(p.rightTab));
        if (typeof p.showStatusbar === 'boolean') setShowStatusbar(p.showStatusbar);
        if (typeof p.editorFontSize === 'number' && p.editorFontSize >= 10 && p.editorFontSize <= 32) setEditorFontSize(p.editorFontSize);
        if (typeof p.editorMaxWidth === 'number' && p.editorMaxWidth >= 600 && p.editorMaxWidth <= 1200) setEditorMaxWidth(p.editorMaxWidth);
        if (typeof p.editorRatio === 'number' && p.editorRatio >= 0.25 && p.editorRatio <= 0.75) setEditorRatio(p.editorRatio);
        if (typeof p.fileSort === 'string' && /^(name|modified|size|custom)-(asc|desc)$/.test(p.fileSort)) setFileSort(p.fileSort);
        if (typeof p.typewriter === 'boolean') setTypewriter(p.typewriter);
        if (typeof p.focusMode === 'boolean') setFocusMode(p.focusMode);
        if (p.cslStyle) setCslStyle(p.cslStyle);
        if (typeof p.writingGoal === 'number') setWritingGoal(p.writingGoal);
        if (p.leftMode === 'globalSearch' || p.leftMode === 'fileManager') setLeftMode(p.leftMode);
        else if (p.leftMode === null) setLeftMode(null);
        const fm = asFileManagerMode(p.fileManagerMode);
        if (fm) setFileManagerMode(fm);
        if (typeof p.selectedFolder === 'string') setSelectedFolder(p.selectedFolder);
        if (typeof p.viewerOpen === 'boolean') setViewerOpen(p.viewerOpen);
        if (typeof p.viewerZoom === 'number' && p.viewerZoom >= 50 && p.viewerZoom <= 200) setViewerZoom(p.viewerZoom);
        if (typeof p.viewerDarkPage === 'boolean') setViewerDarkPage(p.viewerDarkPage);
        if (typeof p.viewerReadingMode === 'boolean') setViewerReadingMode(p.viewerReadingMode);
        if (typeof p.drawerOpen === 'boolean') setDrawerOpen(p.drawerOpen);
        if (typeof p.drawerCollapsed === 'boolean') setDrawerCollapsed(p.drawerCollapsed);
        if (typeof p.drawerHeight === 'number' && p.drawerHeight >= 90) setDrawerHeight(Math.min(380, p.drawerHeight));
        const dt = asDrawerTab(p.drawerTab);
        if (dt) setDrawerTab(dt);
      }
    } catch { /* ignore */ }

    bootstrap().then(async (b) => {
      setDocMode(true);
      if (b.themeId) setThemeId(resolveTheme(b.themeId).id);
      if (b.language) setLanguage(LANGUAGES.find((l) => l.code === b.language) || LANGUAGES[0]);
      if (b.writingGoal > 0) setWritingGoal(b.writingGoal);
      if (b.paneState) {
        const ps = b.paneState;
        if (typeof ps.sidebarWidth === 'number') setLeftWidth(ps.sidebarWidth);
        if (typeof ps.inspectorOpen === 'boolean') setSidebarOpen(ps.inspectorOpen);
        if (typeof ps.inspectorWidth === 'number') setSidebarWidth(ps.inspectorWidth);
        if (ps.inspectorTab) setRightTab(mapRightTab(ps.inspectorTab));
        if (ps.cslStyle) setCslStyle(ps.cslStyle);
        if (typeof ps.showStatusbar === 'boolean') setShowStatusbar(ps.showStatusbar);
        if (typeof ps.editorFontSize === 'number' && ps.editorFontSize >= 10 && ps.editorFontSize <= 32) setEditorFontSize(ps.editorFontSize);
        if (typeof ps.editorMaxWidth === 'number' && ps.editorMaxWidth >= 600 && ps.editorMaxWidth <= 1200) setEditorMaxWidth(ps.editorMaxWidth);
        if (typeof ps.editorRatio === 'number' && ps.editorRatio >= 0.25 && ps.editorRatio <= 0.75) setEditorRatio(ps.editorRatio);
        if (typeof ps.fileSort === 'string' && /^(name|modified|size|custom)-(asc|desc)$/.test(ps.fileSort)) setFileSort(ps.fileSort);
        if (typeof ps.typewriter === 'boolean') setTypewriter(ps.typewriter);
        if (typeof ps.focusMode === 'boolean') setFocusMode(ps.focusMode);
        const fm = asFileManagerMode(ps.fileManagerMode) ?? asFileManagerMode(ps.sidebarTab);
        if (fm) setFileManagerMode(fm);
        if (ps.leftMode === 'globalSearch' || ps.leftMode === 'fileManager') setLeftMode(ps.leftMode);
        else if (ps.leftMode === '' || ps.leftMode === 'hidden') setLeftMode(null);
        else if (typeof ps.sidebarOpen === 'boolean') setLeftMode(ps.sidebarOpen ? 'fileManager' : null);
        if (typeof ps.selectedFolder === 'string' && ps.selectedFolder) setSelectedFolder(ps.selectedFolder);
        if (typeof ps.viewerOpen === 'boolean') setViewerOpen(ps.viewerOpen);
        if (typeof ps.viewerZoom === 'number' && ps.viewerZoom >= 50 && ps.viewerZoom <= 200) setViewerZoom(ps.viewerZoom);
        if (typeof ps.darkPage === 'boolean') setViewerDarkPage(ps.darkPage);
        if (typeof ps.readingMode === 'boolean') setViewerReadingMode(ps.readingMode);
        if (typeof ps.drawerOpen === 'boolean') setDrawerOpen(ps.drawerOpen);
        if (typeof ps.drawerCollapsed === 'boolean') setDrawerCollapsed(ps.drawerCollapsed);
        if (typeof ps.drawerHeight === 'number' && ps.drawerHeight >= 90) setDrawerHeight(Math.min(380, ps.drawerHeight));
        const bdt = asDrawerTab(ps.drawerTab);
        if (bdt) setDrawerTab(bdt);
      }

      const wsPaths = (b.workspaces && b.workspaces.length > 0) ? b.workspaces : (b.workspace ? [b.workspace] : []);
      for (const wp of wsPaths) {
        try {
          await openWorkspace(wp);
          addWorkspace(wp, wp.split(/[\\/]/).pop() || 'workspace');
          watchPath(wp).catch(() => {});
        } catch { /* missing folder */ }
      }
      if (wsPaths.length > 0) scheduleDerivedRefresh(0);
      // The restored selection may point at a folder that no longer exists.
      const stillValid = workspaces().some(
        (w) => selectedFolder() === w.path || selectedFolder().startsWith(w.path + '/') || selectedFolder().startsWith(w.path + '\\'),
      );
      if (!stillValid) setSelectedFolder(workspaces()[0]?.path ?? '');

      if (b.documents && b.documents.length > 0) {
        const restored: DocFile[] = b.documents
          .filter((d): d is BackendDocument & { path: string } => Boolean(d.path))
          .map((d) => ({
            id: d.id,
            name: d.name,
            path: d.path,
            workspaceId: workspaceIdForPath(d.path),
            kind: kindForPath(d.path),
            content: d.text,
            baseContent: d.savedText,
            dirty: d.text !== d.savedText,
            owner: d.owner,
            revision: d.revision,
          }));
        setDocs(restored);
        const tabOrder = b.openTabs?.filter((id) => restored.some((d) => d.id === id)) ?? [];
        setOpenTabIds(tabOrder.length > 0 ? tabOrder : restored.map((d) => d.id));
        const first = b.activeId && restored.some((d) => d.id === b.activeId) ? b.activeId : restored[0]?.id ?? '';
        setActiveId(first);
        for (const d of restored) watchPath(d.path).catch(() => {});
      }
      if (b.recoveryError) {
        setRecoveryError(b.recoveryError);
        pushToast('error', b.recoveryError);
      }
    }).catch(() => setDocMode(false)).finally(() => setBootstrapped(true));

    const onKey = (e: KeyboardEvent) => {
      // The editor consumes its own shortcuts (preventDefault) without
      // stopping propagation: ignore those here to avoid double handling
      // (e.g. Ctrl+S firing saveActive twice → duplicate toasts).
      if (e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveActive();
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void handleNewFile();
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpenFolder();
      } else if (mod && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        if (activeId()) void closeTab(activeId());
      } else if (mod && e.key.toLowerCase() === 'e' && !e.shiftKey) {
        e.preventDefault();
        if (activeDoc()) setPopover((p) => (p === 'export' ? null : 'export'));
      } else if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setDrawerOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === 'p' && !e.shiftKey) {
        e.preventDefault();
        void handlePrint();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setPrefsOpen((v) => !v);
      } else if (mod && e.key === '!') {
        e.preventDefault();
        toggleLeftMode('fileManager');
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setLeftMode('globalSearch');
      } else if (e.key === 'F10') {
        e.preventDefault();
        setDistractionFree((v) => !v);
      } else if (e.key === 'F8') {
        e.preventDefault();
        setTypewriter((v) => !v);
      } else if (e.key === 'F7') {
        e.preventDefault();
        setFocusMode((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setPopover(null);
        setPrefsOpen(false);
        setDoiOpen(false);
        setPreviewOpen(false);
        if (conflictDoc()) setConflictDoc(null);
        if (distractionFree()) setDistractionFree(false);
      }
    };
    window.addEventListener('keydown', onKey);

    getPendingFiles().then((paths) => { for (const p of paths) void openOsFile(p); }).catch(() => {});
    let unlistenOpen: (() => void) | undefined;
    void onOpenFiles((paths) => { for (const p of paths) void openOsFile(p); }).then((u) => { unlistenOpen = u; }).catch(() => {});

    let unlistenDisk: (() => void) | undefined;
    let diskTimer: number | undefined;
    const pendingDiskPaths = new Set<string>();
    let pendingDiskAll = false;
    const queueTreeRefresh = (changed?: string) => {
      if (changed) pendingDiskPaths.add(changed);
      else pendingDiskAll = true;
      window.clearTimeout(diskTimer);
      diskTimer = window.setTimeout(() => {
        const paths = Array.from(pendingDiskPaths);
        const all = pendingDiskAll;
        pendingDiskPaths.clear();
        pendingDiskAll = false;
        notifyTreeChanged(all ? undefined : paths);
      }, 300);
    };
    void onDiskChange((changed: string) => {
      const active = activeDoc();
      if (!active || changed !== active.path) {
        // Coalesce watcher bursts; only the affected folders are refreshed.
        queueTreeRefresh(changed);
        return;
      }
      // Ignore our own saves: if the disk content matches the editor,
      // nothing external happened — just clear any stale banner.
      readFile(changed)
        .then((disk) => {
          const cur = activeDoc();
          if (!cur || cur.path !== changed) return;
          if (disk === cur.content || disk === cur.baseContent) {
            setExternalBanner(false);
            return;
          }
          setExternalPath(changed);
          setExternalBanner(true);
          queueTreeRefresh(changed);
        })
        .catch(() => {
          // Unreadable (e.g. deleted outside): keep the previous behavior
          // and let the user decide via the banner.
          if (activeDoc()?.path === changed) {
            setExternalPath(changed);
            setExternalBanner(true);
            queueTreeRefresh(changed);
          }
        });
    }).then((u) => { unlistenDisk = u; }).catch(() => {});

    onCleanup(() => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(diskTimer);
      unlistenDisk?.();
      unlistenOpen?.();
      for (const cleanup of dragCleanups) cleanup();
      for (const t of toastTimers) window.clearTimeout(t);
    });
  });

  // Persist UI state (local cache + backend session-v1.json source of truth)
  const currentUiPayload = () => ({
    themeId: themeId(),
    language: language().code,
    leftWidth: leftWidth(),
    leftMode: leftMode(),
    fileManagerMode: fileManagerMode(),
    selectedFolder: selectedFolder(),
    sidebarOpen: sidebarOpen(),
    sidebarWidth: sidebarWidth(),
    rightTab: rightTab(),
    showStatusbar: showStatusbar(),
    editorFontSize: editorFontSize(),
    editorMaxWidth: editorMaxWidth(),
    editorRatio: editorRatio(),
    fileSort: fileSort(),
    typewriter: typewriter(),
    focusMode: focusMode(),
    cslStyle: cslStyle(),
    writingGoal: writingGoal(),
    viewerOpen: viewerOpen(),
    viewerZoom: viewerZoom(),
    viewerDarkPage: viewerDarkPage(),
    viewerReadingMode: viewerReadingMode(),
    drawerOpen: drawerOpen(),
    drawerCollapsed: drawerCollapsed(),
    drawerHeight: drawerHeight(),
    drawerTab: drawerTab(),
  });

  const persistWindowStateNow = () => {
    if (!bootstrapped() || recoveryError()) return;
    const payload = currentUiPayload();
    try {
      localStorage.setItem('littera.ui.v1', JSON.stringify(payload));
    } catch { /* ignore */ }
    const active = activeId();
    const wsList = workspaces().map((w) => w.path);
    const tabs = openTabIds();
    void setWindowState(active, wsList[0] ?? null, {
      workspaces: wsList,
      themeId: payload.themeId,
      language: payload.language,
      openTabs: tabs,
      writingGoal: payload.writingGoal,
      paneState: {
        sidebarOpen: payload.leftMode !== null,
        sidebarWidth: payload.leftWidth,
        leftMode: payload.leftMode ?? '',
        fileManagerMode: payload.fileManagerMode,
        sidebarTab: payload.fileManagerMode,
        selectedFolder: payload.selectedFolder,
        inspectorOpen: payload.sidebarOpen,
        inspectorWidth: payload.sidebarWidth,
        inspectorTab: payload.rightTab,
        cslStyle: payload.cslStyle,
        showStatusbar: payload.showStatusbar,
        editorFontSize: payload.editorFontSize,
        editorMaxWidth: payload.editorMaxWidth,
        editorRatio: payload.editorRatio,
        fileSort: payload.fileSort,
        typewriter: payload.typewriter,
        focusMode: payload.focusMode,
        viewerOpen: payload.viewerOpen,
        viewerZoom: payload.viewerZoom,
        darkPage: payload.viewerDarkPage,
        readingMode: payload.viewerReadingMode,
        drawerOpen: payload.drawerOpen,
        drawerCollapsed: payload.drawerCollapsed,
        drawerHeight: payload.drawerHeight,
        drawerTab: payload.drawerTab,
      },
    }).catch(() => {});
  };

  let stateTimer: number | undefined;
  createEffect(() => {
    setUiLang(language().code);
    const payload = currentUiPayload();
    const active = activeId();
    const wsList = workspaces().map((w) => w.path);
    const tabs = openTabIds();
    if (!bootstrapped() || recoveryError()) return;
    try {
      localStorage.setItem('littera.ui.v1', JSON.stringify(payload));
    } catch { /* ignore */ }
    window.clearTimeout(stateTimer);
    stateTimer = window.setTimeout(() => {
      persistWindowStateNow();
    }, 600);
    void active;
    void wsList;
    void tabs;
  });

  onMount(() => {
    const flushOnClose = () => {
      window.clearTimeout(stateTimer);
      persistWindowStateNow();
      const dirtyDocs = docs().filter((d) => d.dirty);
      if (docMode() && dirtyDocs.length > 0) {
        void syncDocuments(dirtyDocs.map((d) => ({ ...toBackendDoc(d), text: d.content, revision: d.revision + 1 }))).catch(() => {});
      }
      for (const d of dirtyDocs) {
        if (d.path) void saveDocById(d.id, true);
      }
    };
    window.addEventListener('beforeunload', flushOnClose);
    window.addEventListener('pagehide', flushOnClose);
    onCleanup(() => {
      window.removeEventListener('beforeunload', flushOnClose);
      window.removeEventListener('pagehide', flushOnClose);
    });
  });
  onCleanup(() => {
    window.clearTimeout(stateTimer);
    window.clearTimeout(derivedRefreshTimer);
  });

  // Pandoc engines (once) + per-document export context (bib files, project).
  onMount(() => {
    pandocEngines().then(setPdfEngines).catch(() => setPdfEngines({}));
    fetchProofStatus().then(setProofStatus).catch(() => setProofStatus(null));
  });
  createEffect(() => {
    const doc = activeDocMeta();
    treeTick();
    if (!doc) {
      setExportBibFiles([]);
      setExportProject(null);
      return;
    }
    const ws = workspaceForPath(doc.path);
    if (!ws) {
      setExportBibFiles([]);
      setExportProject(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [bibs, proj] = await Promise.all([
          listBibFiles(ws.path).catch(() => [] as string[]),
          locateProject(doc.path).catch(() => ({ root: null, descriptor: null })),
        ]);
        if (cancelled) return;
        setExportBibFiles(bibs);
        if (proj.root && proj.descriptor) {
          const orderLen = proj.descriptor.order?.length;
          setExportProject({ root: proj.root, title: proj.descriptor.title || 'Project', chapters: orderLen ?? null });
        } else {
          setExportProject(null);
        }
      } catch {
        if (!cancelled) {
          setExportBibFiles([]);
          setExportProject(null);
        }
      }
    })();
    return () => { cancelled = true; };
  });

  // Citation keys across workspaces (for @ autocomplete).
  createEffect(() => {
    const wss = workspaces();
    treeTick();
    if (wss.length === 0) {
      setCiteKeys([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const set = new Set<string>();
      for (const ws of wss) {
        try {
          for (const k of await bibKeys(ws.path)) set.add(k);
        } catch { /* ignore */ }
      }
      if (!cancelled) setCiteKeys(Array.from(set).sort().slice(0, 2000));
    })();
    return () => { cancelled = true; };
  });

  // Per-file writing target for the active document.
  createEffect(() => {
    const doc = activeDocMeta();
    treeTick();
    if (!doc) {
      setFileTarget(0);
      return;
    }
    const p = doc.path;
    let cancelled = false;
    getFileTarget(p)
      .then((n) => { if (!cancelled) setFileTarget(n); })
      .catch(() => { if (!cancelled) setFileTarget(0); });
    return () => { cancelled = true; };
  });

  // Clear stale per-document review state and autosave any dirty tab left behind.
  let prevTabId = '';
  createEffect(() => {
    const id = activeId();
    if (prevTabId && prevTabId !== id) {
      const prev = docs().find((d) => d.id === prevTabId);
      if (prev?.dirty && prev.path) void saveDocById(prev.id, true);
    }
    if (prevTabId !== id) {
      prevTabId = id;
      setSpellWords({});
      setWritingDiags([]);
      setReadabilityStats(null);
      setLintIssues([]);
      setExternalBanner(false);
    }
  });

  // Writing review (debounced): spell map for squiggles, LanguageTool
  // diagnostics, readability stats. Disabled entirely via Preferences.
  // Skips backend work when the text hasn't changed since the last run.
  let proofTimer: number | undefined;
  let proofSeq = 0;
  let lastProof = { id: '', text: '' };
  createEffect(() => {
    const doc = activeDoc();
    const enabled = proofingEnabled();
    window.clearTimeout(proofTimer);
    if (!enabled || !doc || (doc.kind !== 'markdown' && doc.kind !== 'typst' && doc.kind !== 'plain')) {
      proofSeq += 1;
      setSpellWords({});
      setWritingDiags([]);
      setReadabilityStats(null);
      return;
    }
    const text = doc.content;
    const lang = proofLang() || language().code;
    const id = doc.id;
    if (lastProof.id === id && lastProof.text === text) return;
    proofTimer = window.setTimeout(() => {
      const seq = ++proofSeq;
      lastProof = { id, text };
      const isCurrent = () => {
        const current = activeDoc();
        return seq === proofSeq && current?.id === id && current?.content === text;
      };
      spellCheck(text, lang)
        .then((issues) => {
          if (!isCurrent()) return;
          const map: Record<string, string[]> = {};
          for (const it of issues) {
            const k = it.word.toLowerCase();
            if (!map[k]) map[k] = it.suggestions ?? [];
          }
          setSpellWords(map);
        })
        .catch(() => { if (isCurrent()) setSpellWords({}); });
      const st = proofStatus();
      if (st?.languageTool) {
        languageToolCheck(text, lang)
          .then((issues: WritingIssueDto[]) => {
            if (!isCurrent()) return;
            setWritingDiags(
              issues.map((m) => ({
                line: m.line,
                column: m.column,
                message: m.suggestions.length > 0 ? `${m.message} → ${m.suggestions[0]}` : m.message,
                severity: 'warning',
              })),
            );
          })
          .catch(() => {});
      } else {
        setWritingDiags([]);
      }
      readability(text)
        .then((r) => { if (isCurrent()) setReadabilityStats(r); })
        .catch(() => {});
    }, 1800);
  });
  onCleanup(() => window.clearTimeout(proofTimer));

  // Persist lint toggles + proofing prefs locally.
  createEffect(() => {
    try {
      localStorage.setItem('littera.mdLint.v1', mdLint() ? '1' : '0');
      localStorage.setItem('littera.typstLint.v1', typstLint() ? '1' : '0');
      localStorage.setItem('littera.proofing.enabled.v1', proofingEnabled() ? '1' : '0');
      localStorage.setItem('littera.proofing.lang.v1', proofLang());
    } catch { /* ignore */ }
  });

  // Lint (debounced): markdown rules with workspace context, typst style rules.
  // Skips backend work when the text hasn't changed since the last run.
  let lintTimer: number | undefined;
  let lintSeq = 0;
  let lastLint = { id: '', text: '' };
  createEffect(() => {
    const doc = activeDoc();
    window.clearTimeout(lintTimer);
    if (!doc || ((doc.kind !== 'markdown' && doc.kind !== 'typst') )) {
      lintSeq += 1;
      setLintIssues([]);
      return;
    }
    const text = doc.content;
    const id = doc.id;
    const kind = doc.kind;
    const wsRoot = kind === 'markdown' ? (workspaceForPath(doc.path)?.path ?? '') : '';
    const wantMd = kind === 'markdown' && mdLint();
    const wantTypst = kind === 'typst' && typstLint();
    if (!wantMd && !wantTypst) {
      lintSeq += 1;
      setLintIssues([]);
      return;
    }
    if (lastLint.id === id && lastLint.text === text) return;
    lintTimer = window.setTimeout(() => {
      const seq = ++lintSeq;
      lastLint = { id, text };
      const isCurrent = () => {
        const current = activeDoc();
        return seq === lintSeq && current?.id === id && current?.content === text;
      };
      const run = wantMd ? lintMarkdown(wsRoot, text) : lintTypst(text);
      run
        .then((issues) => { if (isCurrent()) setLintIssues(issues); })
        .catch(() => { if (isCurrent()) setLintIssues([]); });
    }, 1800);
  });
  onCleanup(() => window.clearTimeout(lintTimer));

  // Typst availability probe (once per session)
  onMount(() => {
    checkTypstInstalled()
      .then((ok) => setTypstAvailable(ok))
      .catch(() => setTypstAvailable(false));
  });

  // Typst compiles only while the preview pane is open — never while
  // typing in the editor alone. Debounced, deduplicated (no recompile for
  // unchanged text) and limited to one in-flight compilation; stale
  // responses never overwrite fresh output.
  let typstTimer: number | undefined;
  let typstSeq = 0;
  let typstInflight = false;
  let lastCompiled = { id: '', text: '' };
  let lastSvgDocId = '';
  let typstViewerWasOpen = false;
  createEffect(() => {
    const doc = activeDoc();
    const showPreview = viewerOpen();
    window.clearTimeout(typstTimer);
    const justOpened = showPreview && !typstViewerWasOpen;
    typstViewerWasOpen = showPreview;
    if (!doc || doc.kind !== 'typst' || !showPreview) {
      setTypstDiags([]);
      setTypstSvg(null);
      lastSvgDocId = '';
      setTypstMs(null);
      setTypstCompiling(false);
      return;
    }
    const text = doc.content;
    const path = doc.path;
    const id = doc.id;
    if (lastSvgDocId && lastSvgDocId !== id) {
      setTypstSvg(null);
      lastSvgDocId = '';
    }
    if (lastCompiled.id === id && lastCompiled.text === text) {
      setTypstCompiling(false);
      return;
    }
    setTypstCompiling(true);
    const runCompile = () => {
      if (typstInflight) {
        // A compile is already running: retry shortly instead of piling up.
        typstTimer = window.setTimeout(runCompile, 800);
        return;
      }
      typstInflight = true;
      const seq = ++typstSeq;
      const started = performance.now();
      compileTypst(path, text)
        .then((res) => {
          if (seq !== typstSeq || activeDoc()?.id !== id) return;
          lastCompiled = { id, text };
          if (res.svg) {
            setTypstSvg(res.svg);
            lastSvgDocId = id;
          } else if (lastSvgDocId !== id) {
            setTypstSvg(null);
          }
          setTypstDiags(
            (res.diagnostics ?? []).map((d) => ({
              line: d.line,
              column: d.column,
              message: d.message,
              severity: String(d.severity),
            })),
          );
          setTypstMs(Math.round(performance.now() - started));
        })
        .catch((e) => {
          if (seq !== typstSeq || activeDoc()?.id !== id) return;
          if (lastSvgDocId !== id) setTypstSvg(null);
          setTypstDiags([{ line: 0, column: 0, message: errMsg(e), severity: 'error' }]);
          setTypstMs(null);
        })
        .finally(() => {
          typstInflight = false;
          if (seq === typstSeq && activeDoc()?.id === id) setTypstCompiling(false);
        });
    };
    typstTimer = window.setTimeout(runCompile, justOpened ? 250 : 1500);
  });
  onCleanup(() => window.clearTimeout(typstTimer));

  // Autosave 1.5s after typing pauses
  let autosaveTimer: number | undefined;
  let lastAuto = { id: '', text: '' };
  createEffect(() => {
    const doc = activeDoc();
    const docId = doc?.id;
    const dirty = doc?.dirty;
    const text = doc?.content ?? '';
    if (!docId || !dirty) {
      window.clearTimeout(autosaveTimer);
      lastAuto = { id: docId ?? '', text: '' };
      return;
    }
    if (lastAuto.id === docId && lastAuto.text === text) return;
    lastAuto = { id: docId, text };
    window.clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => { void saveDocById(docId, true); }, 1500);
  });
  onCleanup(() => window.clearTimeout(autosaveTimer));

  // Sync edits to backend session per document. Tracking is per id so switching
  // tabs never cancels another document's pending crash-recovery sync, and a
  // clean document that differs from what the backend last saw (undo back to
  // saved text, failed autosave) still updates the session.
  const syncedText = new Map<string, string>();
  const syncTimers = new Map<string, number>();
  const clearSyncTimer = (id: string) => {
    const timer = syncTimers.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      syncTimers.delete(id);
    }
  };
  createEffect(() => {
    if (!docMode()) return;
    const doc = activeDoc();
    if (!doc) return;
    const text = doc.content;
    if (!syncedText.has(doc.id)) {
      // First sight of a document: the backend already has the opened/restored text.
      syncedText.set(doc.id, text);
    }
    if (syncedText.get(doc.id) === text) {
      clearSyncTimer(doc.id);
      return;
    }
    const snapshot = doc;
    const submittedText = text;
    const sentRev = doc.revision + 1;
    clearSyncTimer(doc.id);
    const timer = window.setTimeout(() => {
      syncTimers.delete(snapshot.id);
      const current = docs().find((d) => d.id === snapshot.id);
      if (!current || current.content !== submittedText) return;
      syncedText.set(snapshot.id, submittedText);
      syncDocuments([{ ...toBackendDoc(snapshot), text: submittedText, revision: sentRev }])
        .then(() => setDocs((prev) => prev.map((d) => (d.id === snapshot.id && d.revision < sentRev ? { ...d, revision: sentRev } : d))))
        .catch(() => { syncedText.delete(snapshot.id); });
    }, 2000);
    syncTimers.set(doc.id, timer);
  });
  onCleanup(() => {
    for (const timer of syncTimers.values()) window.clearTimeout(timer);
    syncTimers.clear();
  });

  const paletteCommands = createMemo<PaletteCommand[]>(() => [
    { id: 'new', label: 'File: New Note', shortcut: 'Ctrl+N', run: () => void handleNewFile() },
    { id: 'save', label: 'File: Save Active Note', shortcut: 'Ctrl+S', run: () => void saveActive() },
    { id: 'open-ws', label: 'Workspace: Open Folder', shortcut: 'Ctrl+O', run: () => void handleOpenFolder() },
    { id: 'search', label: 'Search: Global Search', shortcut: 'Ctrl+Shift+F', run: () => setLeftMode('globalSearch') },
    { id: 'export', label: 'File: Export…', shortcut: 'Ctrl+E', run: () => setPopover('export') },
    { id: 'print', label: 'File: Print…', shortcut: 'Ctrl+P', run: () => void handlePrint() },
    { id: 'prefs', label: 'Preferences', shortcut: 'Ctrl+,', run: () => setPrefsOpen(true) },
    { id: 'dark', label: 'View: Toggle Light/Dark Theme', run: toggleDarkLight },
    { id: 'zen', label: 'View: Distraction-Free Mode', shortcut: 'F10', run: () => setDistractionFree((v) => !v) },
    { id: 'tw', label: 'View: Typewriter Mode', shortcut: 'F8', run: () => setTypewriter((v) => !v) },
    { id: 'focus', label: 'View: Focus Mode', shortcut: 'F7', run: () => setFocusMode((v) => !v) },
    { id: 'viewer', label: 'View: Toggle Preview Pane', run: () => setViewerOpen((v) => !v) },
    { id: 'wysiwyg', label: 'View: Toggle Markdown WYSIWYG Preview', run: toggleWysiwyg },
    { id: 'drawer', label: 'View: Toggle Bottom Panel', shortcut: 'Ctrl+J', run: () => setDrawerOpen((v) => !v) },
    { id: 'table-edit', label: 'Table: Edit Table at Cursor', run: () => window.dispatchEvent(new CustomEvent('littera:edit-table')) },
    { id: 'typst-format', label: 'Typst: Format Document (tinymist)', run: () => window.dispatchEvent(new CustomEvent('littera:format-document')) },
  ]);

  const themeVars = createMemo(() => {
    const t = theme();
    return {
      '--menubar-bg': t.menubarBg,
      '--menubar-text': t.menubarText,
      '--toolbar-bg': t.toolbarBg,
      '--toolbar-text': t.toolbarText,
      '--toolbar-hover': t.toolbarHover,
      '--tabbar-bg': t.tabbarBg,
      '--tab-active-bg': t.tabActiveBg,
      '--tab-hover-bg': t.tabHoverBg,
      '--sidebar-bg': t.sidebarBg,
      '--panel': t.panel,
      '--editor': t.editor,
      '--editor-max-width': `${editorMaxWidth()}px`,
      '--text': t.text,
      '--strong': t.strong,
      '--muted': t.muted,
      '--accent': t.accent,
      '--accent-soft': t.accentSoft,
      '--selection': t.selection,
      '--border': t.border,
      '--row-hover': t.rowHover,
      '--row-selected': t.rowSelected,
      '--editor-font': t.editorFont,
      '--code-font': t.codeFont,
      '--link': t.link,
      '--ok': t.ok,
      '--warn': t.warn,
      '--err': t.err,
    } as Record<string, string>;
  });

  return (
    <div class="app-shell" style={themeVars()}>
      <Show when={!distractionFree()}>
        <AppMenubar
          hasDoc={Boolean(activeDoc())}
          darkMode={theme().mode === 'dark'}
          leftMode={leftMode()}
          sidebarOpen={sidebarOpen()}
          viewerOpen={viewerOpen()}
          drawerOpen={drawerOpen()}
          distractionFree={distractionFree()}
          typewriter={typewriter()}
          focusMode={focusMode()}
          wysiwygPreview={wysiwyg().renderingMode === 'preview'}
          onToggleWysiwyg={toggleWysiwyg}
          onNewFile={() => void handleNewFile()}
          onNewFolder={() => void handleNewFolder()}
          onOpenFolder={() => void handleOpenFolder()}
          onSave={() => void saveActive()}
          onCloseTab={() => { if (activeId()) void closeTab(activeId()); }}
          onPrint={() => void handlePrint()}
          onImport={() => void handleImport()}
          onOpenExport={() => setPopover('export')}
          onPalette={() => setPaletteOpen(true)}
          onFindInDoc={() => window.dispatchEvent(new CustomEvent('littera:find'))}
          onToggleLeft={toggleLeftMode}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          onToggleViewer={() => setViewerOpen((v) => !v)}
          onToggleDrawer={() => setDrawerOpen((v) => !v)}
          onToggleDistractionFree={() => setDistractionFree((v) => !v)}
          onToggleTypewriter={() => setTypewriter((v) => !v)}
          onToggleFocus={() => setFocusMode((v) => !v)}
          onToggleDark={toggleDarkLight}
          onOpenPreferences={() => setPrefsOpen(true)}
          onInsertMarkdown={emitFormat}
          onOpenDoi={() => { setDoiError(null); setDoiOpen(true); }}
          onRefreshTree={() => notifyTreeChanged()}
        />

        <AppToolbar
          theme={theme()}
          leftMode={leftMode()}
          sidebarOpen={sidebarOpen()}
          viewerOpen={viewerOpen()}
          drawerOpen={drawerOpen()}
          popover={popover()}
          wordCount={wordCount()}
          charCount={charCount()}
          pomodoro={pomodoro()}
          hasDoc={Boolean(activeDoc())}
          canToggleWysiwyg={activeDoc()?.kind === 'markdown'}
          wysiwygPreview={wysiwyg().renderingMode === 'preview'}
          onToggleWysiwyg={toggleWysiwyg}
          onToggleLeft={toggleLeftMode}
          onOpenFolder={() => void handleOpenFolder()}
          onNewFile={() => void handleNewFile()}
          onImport={() => void handleImport()}
          onTogglePopover={(p) => setPopover((cur) => (cur === p ? null : p))}
          onOpenPreferences={() => setPrefsOpen(true)}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          onToggleViewer={() => setViewerOpen((v) => !v)}
          onToggleDrawer={() => setDrawerOpen((v) => !v)}
          onInsertMarkdown={emitFormat}
          onOpenDoi={() => { setDoiError(null); setDoiOpen(true); }}
          onOpenPreview={() => void openPreview()}
        />
      </Show>

      <Show when={distractionFree()}>
        <button
          type="button"
          class="l-btn distraction-free-exit"
          onClick={() => setDistractionFree(false)}
          title="Exit Distraction-Free Mode (F10)"
        >
          <Maximize2 size={13} /> {t('empty.exitFocus')}
        </button>
      </Show>

      <div class="l-workspace">
        <Show when={!distractionFree() && leftMode() !== null}>
          <div style={{ width: `${leftWidth()}px`, display: 'flex', 'min-height': 0, 'flex-shrink': 0 }}>
            <FileManagerPane
              mode={leftMode() === 'globalSearch' ? 'globalSearch' : 'fileManager'}
              fileManagerMode={fileManagerMode()}
              onModeChange={setFileManagerMode}
              fileSort={fileSort()}
              onSortChange={setFileSort}
              workspaces={workspaces()}
              workspaceOrders={workspaceOrders()}
              onReorder={(wsRoot, dir, orderedNames) => {
                void updateWorkspaceOrder(wsRoot, (order) => setDirectoryOrder(order, wsRoot, dir, orderedNames));
              }}
              rootFiles={rootFiles()}
              activePath={activeDoc()?.path}
              treeChange={treeChange()}
              selectedFolder={selectedFolder()}
              onSelectedFolder={setSelectedFolder}
              externalTagFilter={externalTagFilter()}
              onOpenFolder={() => void handleOpenFolder()}
              onCloseWorkspace={closeWorkspace}
              onSelectFile={(p, n, k, ln) => void handleSelectFile(p, n, k, ln)}
              onCreateBlankNote={createBlankNote}
              onTreeChanged={(paths) => notifyTreeChanged(paths)}
              onPathRenamed={(oldPath, newPath) => applyPathRename(oldPath, newPath)}
              onPathDeleted={async (deletedPath) => {
                const hits = docs().filter((d) => isPathWithin(deletedPath, d.path));
                for (const hit of hits) {
                  if (!(await closeTab(hit.id))) return false;
                }
                const sel = selectedFolder();
                if (isPathWithin(deletedPath, sel)) {
                  setSelectedFolder(workspaceForPath(sel)?.path ?? workspaces()[0]?.path ?? '');
                }
                return true;
              }}
              onPathDeletedCommitted={(deletedPath) => {
                for (const ws of workspaces()) {
                  if (isPathWithin(ws.path, deletedPath)) {
                    void updateWorkspaceOrder(ws.path, (order) => removePathFromOrder(order, ws.path, deletedPath));
                  }
                }
              }}
              onToast={pushToast}
              theme={theme()}
            />
          </div>
          <div
            class="l-resizer-v"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = leftWidth();
              startDrag((ev) => setLeftWidth(Math.min(480, Math.max(180, startW + (ev.clientX - startX)))));
            }}
          />
        </Show>

        <main class="l-center">
          <Show when={!distractionFree() && openDocs().length > 0}>
            <div class="l-tabbar" role="tablist">
              <For each={openDocs()}>
                {(doc) => (
                  <div
                    role="tab"
                    aria-selected={activeId() === doc.id}
                    class={`l-doc-tab ${activeId() === doc.id ? 'active' : ''} ${renamingTabId() === doc.id ? 'renaming' : ''}`}
                    title={doc.path}
                    onClick={() => openDoc(doc.id)}
                    onDblClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      beginTabRename(doc);
                    }}
                  >
                    <span class="l-doc-tab-title">
                      {doc.kind === 'typst' ? <Code2 size={12} color={theme().accent} /> : <FileText size={12} />}
                      <Show
                        when={renamingTabId() === doc.id}
                        fallback={<span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{doc.name}</span>}
                      >
                        <input
                          class="l-tab-rename-input"
                          aria-label="Rename tab"
                          value={tabRenameValue()}
                          ref={(el) => {
                            requestAnimationFrame(() => {
                              if (!el.isConnected) return;
                              el.focus();
                              const dot = doc.name.lastIndexOf('.');
                              el.setSelectionRange(0, dot > 0 ? dot : doc.name.length);
                            });
                          }}
                          onClick={(e) => e.stopPropagation()}
                          onDblClick={(e) => e.stopPropagation()}
                          onInput={(e) => setTabRenameValue(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitTabRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelTabRename();
                            }
                          }}
                          onBlur={() => {
                            if (renamingTabId() === doc.id) void commitTabRename();
                          }}
                        />
                      </Show>
                      <Show when={doc.dirty}><span class="l-dirty-indicator" /></Show>
                    </span>
                    <button
                      type="button"
                      class="l-tab-close"
                      title="Close tab"
                      aria-label={`Close ${doc.name}`}
                      onDblClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeTab(doc.id);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={recoveryError()}>
            <div style={{ padding: '8px 12px', background: 'rgba(220, 38, 38, 0.12)', 'border-bottom': '1px solid var(--err)', display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '8px', 'font-size': '12px' }}>
              <span>{recoveryError()}</span>
              <button
                type="button"
                class="l-btn primary"
                onClick={async () => {
                  try {
                    await acknowledgeRecovery();
                    setRecoveryError(null);
                    persistWindowStateNow();
                  } catch (e) {
                    pushToast('error', `Recovery reset failed: ${errMsg(e)}`);
                  }
                }}
              >
                {t('banner.dismiss')}
              </button>
            </div>
          </Show>

          <Show when={externalBanner()}>
            <div style={{ padding: '6px 12px', background: 'var(--accent-soft)', 'border-bottom': '1px solid var(--border)', display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'font-size': '12px' }}>
              <span><strong>{activeDoc()?.name}</strong> ({externalPath().split(/[\\/]/).pop()}) {t('banner.changed')}</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  class="l-btn primary"
                  onClick={async () => {
                    const doc = activeDoc();
                    if (!doc) { setExternalBanner(false); return; }
                    try {
                      if (docMode()) {
                        const rel = await acceptReload(doc.id);
                        setDocs((prev) => prev.map((d) => (d.id === doc.id ? { ...d, content: rel.text, baseContent: rel.savedText, revision: rel.revision, name: rel.name, dirty: false } : d)));
                      } else {
                        const content = await readFile(doc.path);
                        setDocs((prev) => prev.map((d) => (d.id === doc.id ? { ...d, content, baseContent: content, dirty: false } : d)));
                      }
                      pushToast('ok', `Reloaded ${doc.name}`);
                    } catch (e) {
                      pushToast('error', `Reload failed: ${errMsg(e)}`);
                    } finally {
                      setExternalBanner(false);
                    }
                  }}
                >
                  <RefreshCw size={12} /> {t('banner.reload')}
                </button>
                <button type="button" class="l-btn" onClick={() => setExternalBanner(false)}>{t('banner.dismiss')}</button>
              </div>
            </div>
          </Show>

          <div class="l-editor-split">
          <Show when={!(viewerOpen() && viewerReadingMode() && activeDoc())}>
          <div
            class="l-editor-host"
            style={(!distractionFree() && viewerOpen() && activeDoc()) ? { flex: `0 0 ${Math.round(editorRatio() * 1000) / 10}%` } : undefined}
          >
            <Show
              when={activeDoc()}
              fallback={
                <div style={{ flex: 1, display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'flex-direction': 'column', gap: '12px', color: theme().muted }}>
                  <FileText size={48} opacity={0.45} />
                  <span style={{ 'font-size': '15px', color: theme().strong }}>{t('empty.noDoc')}</span>
                  <span style={{ 'font-size': '12.5px' }}>{t('empty.hint')}</span>
                  <div style={{ display: 'flex', gap: '8px', 'margin-top': '4px' }}>
                    <button type="button" class="l-btn primary" onClick={() => void handleOpenFolder()}>{t('empty.openWs')}</button>
                    <button type="button" class="l-btn" onClick={() => void handleNewFile()}>{t('empty.newNote')}</button>
                  </div>
                </div>
              }
            >
              {(_doc) => (
                <Show
                  when={(activeDoc()?.kind ?? 'pdf') !== 'pdf'}
                  fallback={
                    <div style={{ flex: 1, display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'flex-direction': 'column', gap: '8px', color: theme().muted, padding: '24px' }}>
                      <FileText size={40} opacity={0.45} />
                      <span style={{ 'font-size': '14px', color: theme().strong }}>{activeDoc()?.name}</span>
                      <span style={{ 'font-size': '12px' }}>Binary PDF files cannot be edited as text.</span>
                    </div>
                  }
                >
                  <MarkdownEditorPane
                    path={activeDoc()?.path ?? ''}
                    docId={activeDoc()?.id ?? ''}
                    content={activeDoc()?.content ?? ''}
                    fontSize={editorFontSize()}
                    typewriter={typewriter()}
                    focusMode={focusMode()}
                    theme={theme()}
                    wysiwyg={wysiwyg()}
                    noteNames={workspaceNoteNames()}
                    tagNames={tagNamesList()}
                    citeKeys={citeKeys()}
                    spellWords={spellWords()}
                    snippets={allSnippets()}
                    mode={activeDoc()?.kind === 'typst' ? 'typst' : activeDoc()?.kind === 'markdown' ? 'markdown' : 'other'}
                    lintIssues={filteredLintIssues()}
                    onContentChange={(next) => {
                      const id = activeDoc()?.id;
                      if (!id) return;
                      setDocs((prev) => prev.map((d) => (d.id === id ? { ...d, content: next, dirty: true } : d)));
                    }}
                    onSave={() => void saveActive()}
                    onCursorChange={(line, col) => {
                      setCursorLine(line);
                      setCursorCol(col);
                    }}
                    onOpenWikilink={(target) => void openOrCreateWikilink(target)}
                    onOpenTag={triggerTagSearch}
                  />
                </Show>
              )}
            </Show>
          </div>
          </Show>
          <Show when={!distractionFree() && viewerOpen() && activeDoc()}>
            <Show when={!viewerReadingMode()}>
              <div
                class="l-resizer-v"
                onMouseDown={(e) => {
                  e.preventDefault();
                  const splitEl = e.currentTarget.parentElement;
                  if (!splitEl) return;
                  const rect = splitEl.getBoundingClientRect();
                  startDrag((ev) => {
                    const ratio = (ev.clientX - rect.left) / Math.max(1, rect.width);
                    setEditorRatio(Math.min(0.75, Math.max(0.25, ratio)));
                  });
                }}
              />
            </Show>
            <div class={`l-viewer-host ${viewerReadingMode() ? 'reading-mode' : ''}`}>
              <UnifiedViewer
                doc={activeDoc()}
                theme={theme()}
                zoom={viewerZoom()}
                darkPage={viewerDarkPage()}
                readingMode={viewerReadingMode()}
                typstSvg={typstSvg()}
                typstCompiling={typstCompiling()}
                typstDiags={typstDiags()}
                onGotoLine={gotoLine}
                onOpenWikilink={(target) => void openOrCreateWikilink(target)}
                onOpenTag={triggerTagSearch}
                onZoomChange={setViewerZoom}
                onToggleDarkPage={() => setViewerDarkPage((v) => !v)}
                onToggleReadingMode={() => setViewerReadingMode((v) => !v)}
                onOpenToc={() => { setSidebarOpen(true); setRightTab('toc'); }}
              />
            </div>
          </Show>
          </div>
          <Show when={!distractionFree()}>
            <Drawer
              open={drawerOpen()}
              collapsed={drawerCollapsed()}
              height={drawerHeight()}
              tab={drawerTab()}
              termTheme={resolveTerminalTheme(settings.terminalTheme(), theme())}
              fontSize={settings.terminalFontSize()}
              cwd={selectedFolder() || targetWorkspace()?.path}
              typstDiags={typstDiags()}
              typstCompiling={typstCompiling()}
              typstMs={typstMs()}
              typstAvailable={typstAvailable()}
              writingDiags={[
                ...writingDiags(),
                ...lintIssues().map((m) => ({
                  line: m.line,
                  column: m.column,
                  message: m.message,
                  severity: 'warning',
                })),
              ]}
              writingEnabled={proofingEnabled()}
              viewerOpen={viewerOpen()}
              proofStatus={proofStatus()}
              activeDocName={activeDoc()?.name}
              onTab={setDrawerTab}
              onCollapse={setDrawerCollapsed}
              onClose={() => setDrawerOpen(false)}
              onDrag={startDrag}
              onResize={setDrawerHeight}
              onGotoLine={gotoLine}
            />
          </Show>
        </main>

        <Show when={!distractionFree() && sidebarOpen()}>
          <div
            class="l-resizer-v"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = sidebarWidth();
              startDrag((ev) => setSidebarWidth(Math.min(460, Math.max(200, startW - (ev.clientX - startX)))));
            }}
          />
          <aside class="l-right-sidebar" style={{ width: `${sidebarWidth()}px` }}>
            <RightSidebar
              tab={rightTab()}
              onTabChange={setRightTab}
              activeDoc={activeDoc()}
              workspaces={workspaces()}
              cslStyle={cslStyle()}
              onGotoLine={gotoLine}
              onOpenFile={(p, n, k) => void handleSelectFile(p, n, k)}
              onInsertSnippet={(s) => emitInsert(s)}
              onOpenDoi={() => { setDoiError(null); setDoiOpen(true); }}
              theme={theme()}
            />
          </aside>
        </Show>
      </div>

      <Show when={!distractionFree() && showStatusbar()}>
        <StatusBar
          theme={theme()}
          hasDoc={Boolean(activeDoc())}
          markdownDoc={activeDoc()?.kind === 'markdown'}
          wysiwygPreview={wysiwyg().renderingMode === 'preview'}
          onToggleWysiwyg={toggleWysiwyg}
          cursorLine={cursorLine()}
          cursorCol={cursorCol()}
          wordCount={wordCount()}
          charCount={charCount()}
          dirty={activeDoc()?.dirty ?? false}
          fileTarget={fileTarget()}
          typewriter={typewriter()}
          focusMode={focusMode()}
          onToggleTypewriter={() => setTypewriter((v) => !v)}
          onToggleFocus={() => setFocusMode((v) => !v)}
        />
      </Show>

      <AppPopovers
        popover={popover()}
        onClose={() => setPopover(null)}
        hasDoc={Boolean(activeDoc())}
        docName={activeDoc()?.name ?? ''}
        wordCount={wordCount()}
        charCount={charCount()}
        lineCount={lineCount()}
        writingGoal={writingGoal()}
        onGoalChange={setWritingGoal}
        readability={readabilityStats()}
        tags={workspaceTags()}
        onPickTag={triggerTagSearch}
        onManageTags={() => setTagManagerOpen(true)}
        docKind={activeDoc()?.kind}
        onExportTypstPdf={() => void handleExportTypstPdf()}
        onExportTypstSvg={() => void handleExportTypstPages('svg')}
        onExportTypstPng={(ppi) => void handleExportTypstPages('png', ppi)}
        onEditTable={() => window.dispatchEvent(new CustomEvent('littera:edit-table'))}
        onExportFormat={(fmt) => void handleExportFormat(fmt)}
        onExportAdvanced={(fmt, opts, useProject) => void handleExportAdvanced(fmt, opts, useProject)}
        onPickFile={() => selectBackendPath('file')}
        engines={pdfEngines()}
        bibFiles={exportBibFiles()}
        projectTitle={exportProject()?.title ?? null}
        projectChapters={exportProject()?.chapters ?? null}
        onInsertTable={(rows, cols) => {
          const head = '| ' + Array.from({ length: cols }, (_, i) => `Col ${i + 1}`).join(' | ') + ' |';
          const sep = '| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |';
          const body = Array.from({ length: rows }, () => '| ' + Array.from({ length: cols }, () => '   ').join(' | ') + ' |').join('\n');
          emitInsert(`\n${head}\n${sep}\n${body}\n`);
        }}
        pomodoro={pomodoro()}
        onPomodoroStart={(minutes, phase) =>
          setPomodoro((p) => ({ ...p, running: true, phase, remainingSec: minutes * 60, totalSec: minutes * 60 }))
        }
        onPomodoroStop={() => setPomodoro((p) => ({ ...p, running: false }))}
      />

      <TagManagerModal
        open={tagManagerOpen()}
        tags={workspaceTags()}
        workspaces={workspaces()}
        onClose={() => setTagManagerOpen(false)}
        onPickTag={triggerTagSearch}
        onChanged={() => scheduleDerivedRefresh()}
        onToast={pushToast}
      />

      <ProjectPropertiesModal
        open={projectPropsRoot() !== null}
        root={projectPropsRoot()}
        onClose={() => setProjectPropsRoot(null)}
        onSaved={() => scheduleDerivedRefresh()}
        onToast={pushToast}
      />

      <DialogsHost />

      <PreferencesModal
        open={prefsOpen()}
        themes={THEMES}
        themeId={theme().id}
        editorFontSize={editorFontSize()}
        editorMaxWidth={editorMaxWidth()}
        cslStyle={cslStyle()}
        cslStyles={CSL_STYLES}
        languageCode={language().code}
        languages={LANGUAGES}
        typewriter={typewriter()}
        focusMode={focusMode()}
        showStatusbar={showStatusbar()}
        wysiwyg={wysiwyg()}
        onWysiwyg={(next) => setWysiwyg(normalizeWysiwygOptions(next))}
        onTheme={setThemeId}
        onFontSize={setEditorFontSize}
        onMaxWidth={setEditorMaxWidth}
        onCsl={setCslStyle}
        onLanguage={(code) => setLanguage(LANGUAGES.find((l) => l.code === code) || LANGUAGES[0])}
        onTypewriter={setTypewriter}
        onFocusMode={setFocusMode}
        onShowStatusbar={setShowStatusbar}
        mdLint={mdLint()}
        typstLint={typstLint()}
        onToggleMdLint={setMdLint}
        onToggleTypstLint={setTypstLint}
        proofingEnabled={proofingEnabled()}
        proofLang={proofLang()}
        onToggleProofing={setProofingEnabled}
        onProofLang={setProofLang}
        snippets={allSnippets()}
        customSnippets={customSnippets()}
        onAddSnippet={(prefix, body) => {
          const clean = prefix.trim();
          if (!clean || customSnippets().some((s) => s.prefix === clean)) return;
          const next = [...customSnippets(), { prefix: clean, body, description: 'Custom snippet' }];
          setCustomSnippets(next);
          saveCustomSnippets(next);
        }}
        onDeleteSnippet={(prefix) => {
          const next = customSnippets().filter((s) => s.prefix !== prefix);
          setCustomSnippets(next);
          saveCustomSnippets(next);
        }}
        terminalThemes={TERMINAL_THEMES}
        terminalTheme={settings.terminalTheme()}
        terminalFontSize={settings.terminalFontSize()}
        onTerminalTheme={settings.setTerminalTheme}
        onTerminalFontSize={settings.setTerminalFontSize}
        onClose={() => setPrefsOpen(false)}
      />

      <MarkdownPreviewModal
        open={previewOpen()}
        title={activeDoc()?.name ?? 'Document'}
        html={previewHtml()}
        onClose={() => setPreviewOpen(false)}
      />

      {/* Save Conflict Modal */}
      <Show when={conflictDoc()}>
        {(_doc) => (
          <div class="l-modal-backdrop" role="dialog" aria-modal="true" aria-label="Save conflict" onClick={() => setConflictDoc(null)}>
            <div class="l-modal" style={{ width: 'min(480px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
              <div class="l-modal-header">
                <span>Save Conflict: {conflictDoc()?.name}</span>
              </div>
              <div class="l-modal-body">
                <p style={{ margin: 0, 'font-size': '13px' }}>
                  This file changed on disk outside the app. Reload the disk version or overwrite it?
                </p>
                <Show when={conflictCurrent()}>
                  <pre style={{ margin: 0, padding: '8px', 'max-height': '140px', overflow: 'auto', background: 'var(--editor)', border: '1px solid var(--border)', 'border-radius': '4px', 'font-size': '11.5px' }}>
                    {conflictCurrent().slice(0, 600)}
                  </pre>
                </Show>
                <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
                  <button type="button" class="l-btn" onClick={() => setConflictDoc(null)}>Keep editing</button>
                  <button
                    type="button"
                    class="l-btn"
                    onClick={async () => {
                      const d = conflictDoc();
                      setConflictDoc(null);
                      if (!d) return;
                      try {
                        if (docMode()) {
                          const rel = await acceptReload(d.id);
                          setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, content: rel.text, baseContent: rel.savedText, revision: rel.revision, name: rel.name, dirty: false } : x)));
                        } else {
                          const current = conflictCurrent();
                          setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, content: current, baseContent: current, dirty: false } : x)));
                        }
                        pushToast('ok', `Reloaded ${d.name}`);
                      } catch (e) {
                        pushToast('error', `Reload failed: ${errMsg(e)}`);
                      }
                    }}
                  >
                    Reload
                  </button>
                  <button
                    type="button"
                    class="l-btn primary"
                    onClick={() => {
                      setConflictDoc(null);
                      void saveActive(false, true);
                    }}
                  >
                    Overwrite
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </Show>

      {/* DOI Lookup Modal */}
      <Show when={doiOpen()}>
        <div class="l-modal-backdrop" role="dialog" aria-modal="true" aria-label="Crossref DOI Lookup" onClick={() => !doiLoading() && setDoiOpen(false)}>
          <div class="l-modal" style={{ width: 'min(440px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
            <div class="l-modal-header"><span>Crossref DOI Lookup</span></div>
            <div class="l-modal-body">
              <input
                aria-label="DOI"
                class="l-input"
                value={doiInput()}
                onInput={(e) => { setDoiInput(e.currentTarget.value); setDoiError(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleDoiInsert(); }}
              />
              <Show when={doiError()}><div style={{ color: theme().err, 'font-size': '12px' }}>{doiError()}</div></Show>
              <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
                <button type="button" class="l-btn" onClick={() => setDoiOpen(false)} disabled={doiLoading()}>Cancel</button>
                <button type="button" class="l-btn primary" onClick={() => void handleDoiInsert()} disabled={doiLoading()}>
                  {doiLoading() ? 'Looking up…' : 'Insert Citation & BibTeX'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </Show>

      <Toasts toasts={toasts()} theme={theme()} />

      <CommandPalette
        open={paletteOpen()}
        query={paletteQuery()}
        onQuery={setPaletteQuery}
        docs={docs()}
        workspaces={workspaces()}
        recent={recentFiles().map((p) => ({ path: p, name: p.split(/[\\/]/).pop() || p }))}
        commands={paletteCommands()}
        onOpenDoc={openDoc}
        onOpenFile={(p, n, k) => void handleSelectFile(p, n, k)}
        onClose={() => setPaletteOpen(false)}
      />

      {/* Print-only sheet (visible to the printer, hidden on screen) */}
      {/* eslint-disable-next-line solid/no-innerhtml */}
      <div class="print-sheet" aria-hidden="true"><div class="markdown-content" innerHTML={printHtml()} /></div>
    </div>
  );
}
