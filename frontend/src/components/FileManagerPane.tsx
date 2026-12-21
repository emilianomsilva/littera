import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from 'solid-js';
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  BookMarked,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Edit3,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Info,
  List,
  Rows3,
  Search,
  Smile,
  Trash2,
  X,
} from 'lucide-solid';
import type { DocKind, WorkspaceFolder } from '../data';
import { t } from '../i18n';
import {
  cancelSearch,
  createFile,
  deleteEntry,
  errMsg,
  getFileInfo,
  getFileTarget,
  listWorkspace,
  replaceInFiles,
  searchWorkspaceRich,
  setFileTarget,
  writeFile,
  type FileEntry,
  type RichSearchMatch,
} from '../api';
import type { ThemeTokens } from '../themes';
import { confirmDialog, promptDialog } from '../dialogs';
import { renameEntryOnDisk, validateEntryName } from '../fileOps';
import {
  baseNameOf,
  isPathWithin,
  orderDirKey,
  parentDirOf as parentDirOfPath,
  type WorkspaceOrder,
} from '../workspaceOrder';

export type FileManagerMode = 'combined' | 'thin' | 'expanded';

interface TreeEntry extends FileEntry {
  children?: TreeEntry[];
}

export interface TreeChange {
  paths: string[];
  all: boolean;
  seq: number;
}

export interface RootFile {
  path: string;
  name: string;
  kind: DocKind;
}

interface FileManagerPaneProps {
  mode: 'fileManager' | 'globalSearch';
  fileManagerMode: FileManagerMode;
  onModeChange: (m: FileManagerMode) => void;
  fileSort: string;
  onSortChange: (s: string) => void;
  workspaces: WorkspaceFolder[];
  workspaceOrders: Record<string, WorkspaceOrder>;
  onReorder: (wsRoot: string, dir: string, orderedNames: string[]) => void;
  rootFiles: RootFile[];
  activePath?: string;
  treeChange: TreeChange | null;
  selectedFolder: string;
  onSelectedFolder: (p: string) => void;
  externalTagFilter?: { tag: string; seq: number };
  onOpenFolder: () => void;
  onCloseWorkspace: (id: string) => void;
  onSelectFile: (path: string, name: string, kind: DocKind, line?: number) => void;
  onCreateBlankNote: (dir?: string) => Promise<void>;
  onTreeChanged: (changedPaths?: string[]) => void;
  onPathRenamed: (oldPath: string, newPath: string) => void;
  onPathDeleted: (path: string) => Promise<boolean>;
  onPathDeletedCommitted: (path: string) => void;
  onToast: (kind: 'ok' | 'error' | 'info', text: string) => void;
  theme: ThemeTokens;
}

function fileKind(ext: string | null): DocKind {
  if (!ext) return 'plain';
  const e = ext.toLowerCase();
  if (e === 'typ') return 'typst';
  if (['md', 'markdown', 'mdown', 'mkdn', 'mdwn', 'mdtxt', 'mdtext'].includes(e)) return 'markdown';
  if (e === 'bib') return 'bib';
  if (e === 'pdf') return 'pdf';
  return 'plain';
}

const parentDirOf = (p: string): string => parentDirOfPath(p);
const normDir = (p: string): string => p.replace(/[\\/]+$/, '');

function formatSize(bytes?: number): string {
  if (bytes == null || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ms?: number | null): string {
  if (!ms) return '';
  try {
    const d = new Date(ms);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function titleOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

type SortField = 'name' | 'modified' | 'size' | 'custom';

function parseSort(mode: string): { field: SortField; dir: 'asc' | 'desc' } {
  const m = /^(name|modified|size|custom)-(asc|desc)$/.exec(mode || '');
  if (!m) return { field: 'name', dir: 'asc' };
  return { field: m[1] as SortField, dir: m[2] as 'asc' | 'desc' };
}

const SORT_FIELDS: SortField[] = ['name', 'modified', 'size', 'custom'];

/** Name/date/size keep folders first; custom honours explicit per-folder positions. */
function sortEntries<T extends { name: string; is_dir?: boolean; isDir?: boolean; size?: number; modified?: number | null }>(
  items: T[],
  mode: string,
  customNames?: string[],
): T[] {
  const { field, dir } = parseSort(mode);
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  if (field === 'custom') {
    const rank = new Map<string, number>();
    (customNames ?? []).forEach((name, index) => {
      if (!rank.has(name)) rank.set(name, index);
    });
    const missing = Number.MAX_SAFE_INTEGER;
    return [...items].sort((a, b) => {
      const ra = rank.get(a.name) ?? missing;
      const rb = rank.get(b.name) ?? missing;
      if (ra !== rb) return ra - rb;
      return byName(a, b);
    });
  }
  const mul = dir === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    const ad = Boolean(a.is_dir || a.isDir);
    const bd = Boolean(b.is_dir || b.isDir);
    if (ad && !bd) return -1;
    if (!ad && bd) return 1;
    let c = 0;
    if (field === 'modified') c = (a.modified ?? 0) - (b.modified ?? 0);
    else if (field === 'size' && !ad) c = (a.size ?? 0) - (b.size ?? 0);
    if (c === 0) c = byName(a, b);
    return c * mul;
  });
}

const DIR_ICONS_KEY = 'littera.dirIcons.v1';

function loadDirIcons(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DIR_ICONS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

const MODE_CYCLE: FileManagerMode[] = ['combined', 'thin', 'expanded'];

export default function FileManagerPane(props: FileManagerPaneProps) {
  const [filterText, setFilterText] = createSignal('');
  // Folder path -> direct children. Subdirectories are fetched only when they
  // are expanded or selected, so no operation recursively scans a workspace.
  const [folderEntries, setFolderEntries] = createSignal<Map<string, FileEntry[]>>(new Map());
  const [loadingDirs, setLoadingDirs] = createSignal<Set<string>>(new Set());
  const [expandedFolders, setExpandedFolders] = createSignal<Set<string>>(new Set());
  const [collapsedSections, setCollapsedSections] = createSignal<Set<string>>(new Set());
  const [thinView, setThinView] = createSignal<'tree' | 'list'>('tree');
  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number; entry: TreeEntry; wsRoot: string } | null>(null);
  const [propsEntry, setPropsEntry] = createSignal<{ entry: TreeEntry; info: FileEntry | null; target: number | null } | null>(null);
  const [targetInput, setTargetInput] = createSignal('');
  const [dirIcons, setDirIcons] = createSignal<Record<string, string>>(loadDirIcons());
  const [dragEntry, setDragEntry] = createSignal<{ path: string; name: string; parent: string } | null>(null);
  const [dropTarget, setDropTarget] = createSignal<{ path: string; position: 'before' | 'after' } | null>(null);
  const [creatingBlank, setCreatingBlank] = createSignal(false);
  let folderRequestSeq = 0;
  const folderRequestByPath = new Map<string, number>();
  let appliedTreeSeq = -1;

  createEffect(() => {
    try {
      localStorage.setItem(DIR_ICONS_KEY, JSON.stringify(dirIcons()));
    } catch { /* ignore */ }
  });

  async function setDirIcon(path: string) {
    const current = dirIcons()[path] ?? '';
    const raw = await promptDialog({ title: t('fm.ctxIcon'), defaultValue: current });
    if (raw === null) return;
    const next = { ...dirIcons() };
    if (raw.trim()) next[path] = raw.trim();
    else delete next[path];
    setDirIcons(next);
  }

  // Global search & replace state
  const [gsQuery, setGsQuery] = createSignal('');
  const [gsReplace, setGsReplace] = createSignal('');
  const [gsCase, setGsCase] = createSignal(false);
  const [gsRegex, setGsRegex] = createSignal(false);
  const [gsTag, setGsTag] = createSignal('');
  const [gsDir, setGsDir] = createSignal('');
  const [gsRunning, setGsRunning] = createSignal(false);
  const [gsReplacing, setGsReplacing] = createSignal(false);
  const [gsMatches, setGsMatches] = createSignal<RichSearchMatch[]>([]);
  const [collapsedResultFiles, setCollapsedResultFiles] = createSignal<Set<string>>(new Set());

  onMount(() => {
    const closeCtx = () => setContextMenu(null);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setPropsEntry(null);
      }
    };
    window.addEventListener('click', closeCtx);
    window.addEventListener('keydown', onEsc);
    onCleanup(() => {
      window.removeEventListener('click', closeCtx);
      window.removeEventListener('keydown', onEsc);
    });
  });

  // Default selection: first workspace when nothing is selected yet.
  createEffect(() => {
    if (!props.selectedFolder && props.workspaces[0]) {
      props.onSelectedFolder(props.workspaces[0].path);
    }
  });

  // Load each workspace root once (and only its immediate children). Cached
  // folders belonging to a closed workspace are discarded so reopening it
  // starts from fresh disk state.
  createEffect(() => {
    const roots = props.workspaces.map((ws) => normDir(ws.path));
    untrack(() => {
      const stale = Array.from(folderEntries().keys()).filter(
        (key) => !roots.some((root) => isPathWithin(root, key)),
      );
      if (stale.length > 0) {
        setFolderEntries((prev) => {
          const next = new Map(prev);
          for (const key of stale) next.delete(key);
          return next;
        });
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          for (const key of stale) next.delete(key);
          return next;
        });
        for (const key of stale) {
          folderRequestByPath.delete(key);
          setLoadingDirs((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
      }
      for (const root of roots) {
        if (root && !folderEntries().has(root) && !folderRequestByPath.has(root)) {
          void loadFolder(root);
        }
      }
    });
  });

  // Keep the selected folder loaded in thin/expanded views.
  createEffect(() => {
    const selected = normDir(props.selectedFolder);
    const wss = props.workspaces;
    if (!selected || !wss.some((ws) => isPathWithin(ws.path, selected))) return;
    untrack(() => {
      if (!folderEntries().has(selected) && !folderRequestByPath.has(selected)) {
        void loadFolder(selected);
      }
    });
  });

  // Apply targeted refreshes from local mutations or filesystem events.
  createEffect(() => {
    const change = props.treeChange;
    const wss = props.workspaces;
    if (!change || change.seq === appliedTreeSeq) return;
    appliedTreeSeq = change.seq;
    untrack(() => {
      const dirs = new Set<string>();
      if (change.all) {
        for (const key of folderEntries().keys()) dirs.add(key);
        for (const ws of wss) dirs.add(normDir(ws.path));
      } else {
        const known = folderEntries();
        for (const raw of change.paths) {
          const p = normDir(raw);
          if (!p) continue;
          const parent = parentDirOf(p);
          if (parent && parent !== p && (known.has(parent) || wss.some((ws) => normDir(ws.path) === parent))) {
            dirs.add(parent);
          }
          if (known.has(p) || wss.some((ws) => normDir(ws.path) === p)) {
            dirs.add(p);
          }
        }
      }
      for (const dir of dirs) void loadFolder(dir, { force: true, silent: true, pruneMissing: true });
    });
  });

  createEffect(() => {
    const trigger = props.externalTagFilter;
    if (trigger && trigger.tag) {
      setGsQuery('');
      setGsTag(trigger.tag);
      void runGlobalSearch('', trigger.tag);
    }
  });

  async function loadFolder(dir: string, opts: { force?: boolean; silent?: boolean; pruneMissing?: boolean } = {}) {
    const key = normDir(dir);
    if (!key) return;
    if (!opts.force && folderEntries().has(key)) return;
    const seq = ++folderRequestSeq;
    folderRequestByPath.set(key, seq);
    setLoadingDirs((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      const entries = await listWorkspace(key);
      if (folderRequestByPath.get(key) !== seq) return;
      setFolderEntries((prev) => new Map(prev).set(key, entries));
    } catch (e) {
      if (folderRequestByPath.get(key) !== seq) return;
      if (opts.pruneMissing && !props.workspaces.some((ws) => normDir(ws.path) === key)) {
        setFolderEntries((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Map(prev);
          next.delete(key);
          return next;
        });
        setExpandedFolders((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
      if (!opts.silent) props.onToast('error', `Folder scan failed: ${errMsg(e)}`);
    } finally {
      if (folderRequestByPath.get(key) === seq) {
        folderRequestByPath.delete(key);
        setLoadingDirs((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    }
  }

  function childrenOf(dir: string): FileEntry[] {
    return folderEntries().get(normDir(dir)) ?? [];
  }

  function toggleFolder(path: string) {
    const key = normDir(path);
    const wasExpanded = expandedFolders().has(key);
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    if (!wasExpanded) void loadFolder(key);
  }

  function toggleSection(id: string) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function workspaceForPath(p: string): WorkspaceFolder | undefined {
    return props.workspaces.find((w) => isPathWithin(w.path, p));
  }

  function selectFolder(path: string) {
    props.onSelectedFolder(path);
  }

  const isCustomSort = () => props.fileSort.startsWith('custom');

  function customOrderFor(wsRoot: string, dir: string): string[] {
    const wsOrder = props.workspaceOrders[wsRoot];
    if (!wsOrder) return [];
    const key = orderDirKey(wsRoot, dir);
    return key === null ? [] : (wsOrder.order[key] ?? []);
  }

  function orderedSiblingNames(wsRoot: string, dir: string): string[] {
    return sortEntries(childrenOf(dir), props.fileSort, customOrderFor(wsRoot, dir)).map((e) => e.name);
  }

  function reorderRelative(
    wsRoot: string,
    dir: string,
    draggedName: string,
    targetName: string,
    position: 'before' | 'after',
  ) {
    if (draggedName === targetName) return;
    const names = orderedSiblingNames(wsRoot, dir).filter((name) => name !== draggedName);
    const targetIndex = names.indexOf(targetName);
    if (targetIndex < 0) return;
    names.splice(position === 'after' ? targetIndex + 1 : targetIndex, 0, draggedName);
    props.onReorder(wsRoot, dir, names);
  }

  function moveEntry(entry: TreeEntry, wsRoot: string, delta: -1 | 1) {
    const dir = parentDirOf(entry.path);
    const names = orderedSiblingNames(wsRoot, dir);
    const index = names.indexOf(entry.name);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= names.length) return;
    [names[index], names[next]] = [names[next], names[index]];
    props.onReorder(wsRoot, dir, names);
  }

  function handleDragStart(e: DragEvent, entry: FileEntry) {
    if (!isCustomSort()) {
      e.preventDefault();
      return;
    }
    const parent = parentDirOf(entry.path);
    setDragEntry({ path: entry.path, name: entry.name, parent });
    setDropTarget(null);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', entry.path);
    }
  }

  function handleDragOver(e: DragEvent, entry: FileEntry) {
    const dragged = dragEntry();
    if (!dragged || parentDirOf(entry.path) !== dragged.parent) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const position: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    const current = dropTarget();
    if (!current || current.path !== entry.path || current.position !== position) {
      setDropTarget({ path: entry.path, position });
    }
  }

  function handleDrop(e: DragEvent, entry: FileEntry, wsRoot: string) {
    const dragged = dragEntry();
    if (!dragged || parentDirOf(entry.path) !== dragged.parent) return;
    e.preventDefault();
    e.stopPropagation();
    const position = dropTarget()?.path === entry.path ? dropTarget()!.position : 'before';
    reorderRelative(wsRoot, dragged.parent, dragged.name, entry.name, position);
    setDragEntry(null);
    setDropTarget(null);
  }

  function clearDrag() {
    setDragEntry(null);
    setDropTarget(null);
  }

  function dropClass(entry: FileEntry): string {
    const classes: string[] = [];
    if (dragEntry()?.path === entry.path) classes.push('dragging');
    const target = dropTarget();
    if (target && target.path === entry.path && dragEntry()?.path !== entry.path) {
      classes.push(target.position === 'before' ? 'drop-before' : 'drop-after');
    }
    return classes.join(' ');
  }

  const sortLabel = () => {
    const { field, dir } = parseSort(props.fileSort);
    if (field === 'custom') return t('fm.sortCustom');
    const name = field === 'name' ? t('fm.sortName') : field === 'modified' ? t('fm.sortDate') : t('fm.sortSize');
    return `${name} ${dir === 'asc' ? '↑' : '↓'}`;
  };

  async function handleBlankAreaCreate() {
    if (creatingBlank()) return;
    if (props.workspaces.length === 0) {
      props.onToast('info', 'Open a folder workspace first');
      return;
    }
    const selected = normDir(props.selectedFolder);
    const dir = workspaceForPath(selected) ? selected : undefined;
    setCreatingBlank(true);
    try {
      await props.onCreateBlankNote(dir);
    } finally {
      setCreatingBlank(false);
    }
  }

  function isBlankPaneTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest('button, input, textarea, select, a, .l-tree-row, .l-ws-header, .l-fm-split-list, .l-fm-toolbar-mini, .l-fm-filter, .l-file-list-head')) {
      return false;
    }
    return true;
  }

  function handlePaneDoubleClick(e: MouseEvent) {
    if (e.button !== 0 || !isBlankPaneTarget(e.target)) return;
    e.preventDefault();
    void handleBlankAreaCreate();
  }

  function goUpFrom(path: string) {
    const ws = workspaceForPath(path);
    const parent = parentDirOf(path.replace(/[\\/]+$/, ''));
    if (ws && (parent === ws.path || parent.startsWith(ws.path)) && parent !== path) {
      // Stay inside the workspace; clamp at the workspace root.
      const inside = parent.startsWith(ws.path);
      selectFolder(inside ? parent : ws.path);
    } else if (!ws && parent && parent !== path) {
      selectFolder(parent);
    }
  }

  function copyText(text: string, label: string) {
    try {
      const done = () => props.onToast('ok', `${label} copied`);
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(done, () => props.onToast('error', 'Copy failed'));
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        done();
      }
    } catch {
      props.onToast('error', 'Copy failed');
    }
  }

  async function handleCreateInDir(dirPath: string, isDir: boolean) {
    if (!isDir) {
      await handleBlankAreaCreateFor(dirPath);
      return;
    }
    const raw = await promptDialog({
      title: t('fm.ctxNewFolder'),
      defaultValue: 'new-folder',
    });
    const name = raw?.trim();
    if (!name || validateEntryName(name)) return;
    const dir = normDir(dirPath);
    const full = `${dir}/${name}`;
    try {
      await createFile(full, true);
      setExpandedFolders((p) => new Set(p).add(dir));
      selectFolder(full);
      void loadFolder(dir, { force: true, silent: true });
      props.onTreeChanged([full]);
      props.onToast('ok', `Created ${name}`);
    } catch (e) {
      props.onToast('error', `Create failed: ${errMsg(e)}`);
    }
  }

  async function handleBlankAreaCreateFor(dirPath: string) {
    if (creatingBlank()) return;
    setCreatingBlank(true);
    try {
      await props.onCreateBlankNote(normDir(dirPath));
    } finally {
      setCreatingBlank(false);
    }
  }

  async function handleCreateProject(dirPath: string) {
    const raw = await promptDialog({
      title: t('fm.ctxNewProject'),
      defaultValue: dirPath.split(/[\\/]/).pop() || 'Project',
    });
    const title = raw?.trim();
    if (!title) return;
    const descriptor = {
      title,
      order: [] as string[],
    };
    const full = `${normDir(dirPath)}/.littera-project.json`;
    try {
      await createFile(full, false);
      await writeFile(full, `${JSON.stringify(descriptor, null, 2)}\n`, null);
      setExpandedFolders((p) => new Set(p).add(normDir(dirPath)));
      selectFolder(dirPath);
      props.onTreeChanged([full]);
      props.onToast('ok', `Created project "${title}"`);
    } catch (e) {
      props.onToast('error', `Project failed: ${errMsg(e)}`);
    }
  }

  async function handleRename(entry: TreeEntry, wsRoot: string) {
    const rawName = await promptDialog({ title: t('fm.ctxRename'), defaultValue: entry.name });
    const nextName = rawName?.trim();
    if (!nextName || nextName === entry.name) return;
    const invalid = validateEntryName(nextName);
    if (invalid) {
      props.onToast('error', invalid);
      return;
    }
    const nextPath = `${parentDirOf(entry.path)}/${nextName}`;
    try {
      await renameEntryOnDisk(entry.path, nextPath, wsRoot, Boolean(entry.is_dir));
      props.onPathRenamed(entry.path, nextPath);
      props.onTreeChanged([entry.path, nextPath]);
      props.onToast('ok', `Renamed to ${nextName}`);
    } catch (e) {
      props.onToast('error', `Rename failed: ${errMsg(e)}`);
    }
  }

  async function handleDelete(entry: TreeEntry) {
    const ok = await confirmDialog({
      title: t('dg.deleteTitle', { name: entry.name }),
      message: t('dg.deleteMsg', { name: entry.name }),
      okLabel: t('dg.delete'),
    });
    if (!ok) return;
    try {
      // Close open tabs first (asks about unsaved changes); abort on cancel.
      const closed = await props.onPathDeleted(entry.path);
      if (!closed) return;
      await deleteEntry(entry.path);
      props.onPathDeletedCommitted(entry.path);
      props.onTreeChanged([entry.path]);
      props.onToast('ok', t('fm.trashed', { name: entry.name }));
    } catch (e) {
      props.onToast('error', `Delete failed: ${errMsg(e)}`);
    }
  }

  async function openProperties(entry: TreeEntry) {
    setPropsEntry({ entry, info: null, target: null });
    setTargetInput('');
    try {
      const [info, target] = await Promise.all([
        getFileInfo(entry.path).catch(() => null),
        entry.is_dir ? Promise.resolve(0) : getFileTarget(entry.path).catch(() => 0),
      ]);
      setPropsEntry((cur) => (cur && cur.entry.path === entry.path ? { entry, info, target: target ?? 0 } : cur));
      if (target) setTargetInput(String(target));
    } catch (e) {
      props.onToast('error', `Properties failed: ${errMsg(e)}`);
    }
  }

  async function saveTarget(entry: TreeEntry) {
    const raw = targetInput().trim();
    const n = raw === '' ? 0 : Number(raw);
    if (raw !== '' && (!Number.isFinite(n) || n < 0)) {
      props.onToast('error', 'Target must be a positive word count');
      return;
    }
    try {
      await setFileTarget(entry.path, Math.round(n));
      setPropsEntry((cur) => (cur && cur.entry.path === entry.path ? { ...cur, target: Math.round(n) } : cur));
      props.onToast('ok', n > 0 ? `Writing target: ${Math.round(n)} words` : 'Writing target cleared');
      props.onTreeChanged([entry.path]);
    } catch (e) {
      props.onToast('error', `Target failed: ${errMsg(e)}`);
    }
  }

  async function runGlobalSearch(qOverride?: string, tagOverride?: string) {
    const q = (qOverride ?? gsQuery()).trim();
    const t = (tagOverride ?? gsTag()).trim();
    if (!q && !t) {
      setGsMatches([]);
      return;
    }
    setGsRunning(true);
    const hits: RichSearchMatch[] = [];
    try {
      for (const ws of props.workspaces) {
        const res = await searchWorkspaceRich({
          root: ws.path,
          query: q,
          caseSensitive: gsCase(),
          useRegex: gsRegex(),
          dirFilter: gsDir().trim(),
          tagFilter: t,
        });
        hits.push(...res.matches);
      }
      setGsMatches(hits.slice(0, 300));
    } catch (e) {
      props.onToast('error', `Search failed: ${errMsg(e)}`);
    } finally {
      setGsRunning(false);
    }
  }

  const groupedSearchResults = createMemo(() => {
    const groups = new Map<string, { path: string; name: string; hits: RichSearchMatch[] }>();
    for (const m of gsMatches()) {
      let g = groups.get(m.path);
      if (!g) {
        g = { path: m.path, name: m.name, hits: [] };
        groups.set(m.path, g);
      }
      g.hits.push(m);
    }
    return Array.from(groups.values());
  });

  /** Folders carrying a `.littera-project.json` descriptor (visible once loaded). */
  const projectDirs = createMemo(() => {
    const out = new Set<string>();
    for (const entries of folderEntries().values()) {
      for (const e of entries) {
        if (!e.is_dir && !e.isDir && e.name === '.littera-project.json') {
          out.add(parentDirOf(e.path));
        }
      }
    }
    return out;
  });

  /** Direct children (folders + files) of the selected folder — the file list. */
  const activeFolderFiles = createMemo<FileEntry[]>(() => {
    const dir = normDir(props.selectedFolder);
    if (!dir) return [];
    const ws = workspaceForPath(dir);
    const q = filterText().trim().toLowerCase();
    const out = childrenOf(dir).filter((e) => !q || e.name.toLowerCase().includes(q));
    return sortEntries(out, props.fileSort, ws ? customOrderFor(ws.path, dir) : undefined);
  });

  function filterMatchesTree(entry: TreeEntry, q: string): boolean {
    if (!q) return true;
    if (entry.name.toLowerCase().includes(q)) return true;
    if (!(entry.is_dir || entry.isDir)) return false;
    return childrenOf(entry.path).some((c) => filterMatchesTree(c as TreeEntry, q));
  }

  function renderTree(entries: FileEntry[], dir: string, wsRoot: string, depth = 0, foldersOnly = false) {
    const q = filterText().trim().toLowerCase();
    const ordered = sortEntries(
      entries.filter((e) => filterMatchesTree(e as TreeEntry, q)),
      props.fileSort,
      customOrderFor(wsRoot, dir),
    );
    return (
      <For each={ordered}>
        {(entry) => {
          const isDir = Boolean(entry.is_dir || entry.isDir);
          const dirKey = normDir(entry.path);
          const expanded = () => expandedFolders().has(dirKey) || (Boolean(q) && childrenOf(dirKey).length > 0);
          const isSelected = () =>
            isDir
              ? normDir(props.selectedFolder) === dirKey
              : props.activePath === entry.path;

          if (foldersOnly && !isDir) return null;

          return (
            <div>
              <button
                type="button"
                draggable={isCustomSort()}
                class={`l-tree-row ${isSelected() ? 'selected' : ''} ${dropClass(entry)}`}
                style={{ 'padding-left': `${8 + depth * 14}px` }}
                onClick={() => {
                  if (isDir) {
                    selectFolder(entry.path);
                    if (props.fileManagerMode === 'thin') {
                      setThinView('list');
                    } else {
                      toggleFolder(entry.path);
                    }
                  } else {
                    props.onSelectFile(entry.path, entry.name, fileKind(entry.extension));
                  }
                }}
                onDblClick={(e) => {
                  if (isDir) return;
                  // A row double-click must never create a note.
                  e.stopPropagation();
                }}
                onDragStart={(e) => handleDragStart(e, entry)}
                onDragOver={(e) => handleDragOver(e, entry)}
                onDrop={(e) => handleDrop(e, entry, wsRoot)}
                onDragEnd={clearDrag}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({ x: e.clientX, y: e.clientY, entry: entry as TreeEntry, wsRoot });
                }}
              >
                <Show when={isDir} fallback={<span style={{ width: '13px', 'flex-shrink': 0 }} />}>
                  {expanded() ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </Show>
                {isDir ? (
                  (() => {
                    const custom = dirIcons()[entry.path];
                    if (custom) return <span style={{ 'font-size': '14px', 'line-height': 1 }}>{custom}</span>;
                    return expanded() ? <FolderOpen size={14} color={props.theme.accent} /> : <Folder size={14} color={props.theme.accent} />;
                  })()
                ) : (
                  <FileText size={14} color={props.theme.muted} />
                )}
                <span class="l-tree-label">{entry.name}</span>
                <Show when={isDir && projectDirs().has(entry.path)}>
                  <span title="Publication project" style={{ display: 'inline-flex', color: 'var(--accent)', 'flex-shrink': 0 }}>
                    <BookMarked size={12} />
                  </span>
                </Show>
              </button>
              <Show when={isDir && expanded()}>
                <Show when={loadingDirs().has(dirKey) && childrenOf(dirKey).length === 0}>
                  <div class="l-tree-scanning" style={{ 'padding-left': `${22 + depth * 14}px` }}>{t('fm.scanning')}</div>
                </Show>
                {renderTree(childrenOf(dirKey), dirKey, wsRoot, depth + 1, foldersOnly)}
              </Show>
            </div>
          );
        }}
      </For>
    );
  }

  function renderFileList() {
    const dir = normDir(props.selectedFolder);
    const ws = workspaceForPath(dir);
    const items = activeFolderFiles();
    const folderName = dir ? baseNameOf(dir) || dir : t('fm.selectFolder');
    return (
      <div class="l-fm-listview">
        <div class="l-file-list-head">
          <Show
            when={props.fileManagerMode === 'thin'}
            fallback={
              <button
                type="button"
                class="l-icon-btn"
                title={t('gs.goUp')}
                disabled={!dir || (ws != null && dir === normDir(ws.path))}
                onClick={() => goUpFrom(dir)}
              >
                <ArrowUp size={13} />
              </button>
            }
          >
            <button type="button" class="l-icon-btn" title={t('gs.backTree')} onClick={() => setThinView('tree')}>
              <ArrowLeft size={13} />
            </button>
          </Show>
          <span class="l-file-list-title" title={dir || 'No folder selected'}>{folderName}</span>
          <span style={{ color: 'var(--muted)', 'font-size': '10.5px' }}>{items.length}</span>
        </div>
        <div class="l-file-list-body" onDblClick={handlePaneDoubleClick}>
          <Show when={items.length > 0} fallback={
            <div style={{ padding: '14px', 'font-size': '11.5px', color: 'var(--muted)', display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
              <span>{loadingDirs().has(dir) && dir ? t('fm.scanning') : t('fm.emptyDir')}</span>
              <Show when={Boolean(dir)}>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" class="l-btn" onClick={() => void handleCreateInDir(dir, false)}>{t('fm.newFile')}</button>
                  <button type="button" class="l-btn" onClick={() => void handleCreateInDir(dir, true)}>{t('fm.newFolderBtn')}</button>
                </div>
              </Show>
            </div>
          }>
            <For each={items}>
              {(f) => {
                const isDir = Boolean(f.is_dir || f.isDir);
                const kidsLoaded = () => folderEntries().get(normDir(f.path));
                return (
                  <button
                    type="button"
                    draggable={isCustomSort() && Boolean(ws)}
                    class={`l-list-item ${!isDir && props.activePath === f.path ? 'selected' : ''} ${isDir && normDir(props.selectedFolder) === normDir(f.path) ? 'selected' : ''} ${dropClass(f)}`}
                    onClick={(e) => {
                      if (isDir) {
                        if (e.altKey) goUpFrom(f.path);
                        else selectFolder(f.path);
                      } else {
                        props.onSelectFile(f.path, f.name, fileKind(f.extension));
                      }
                    }}
                    onDblClick={(e) => e.stopPropagation()}
                    onDragStart={(e) => { if (ws) handleDragStart(e, f); else e.preventDefault(); }}
                    onDragOver={(e) => handleDragOver(e, f)}
                    onDrop={(e) => { if (ws) handleDrop(e, f, ws.path); }}
                    onDragEnd={clearDrag}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const wsRoot = ws?.path ?? parentDirOf(f.path);
                      const cx = Math.min(Math.max(8, window.innerWidth - 220), Math.max(8, e.clientX));
                      const cy = Math.min(Math.max(8, window.innerHeight - 300), Math.max(8, e.clientY));
                      setContextMenu({ x: cx, y: cy, entry: f as TreeEntry, wsRoot });
                    }}
                    title={f.path}
                  >
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '7px' }}>
                      {isDir ? <Folder size={14} color={props.theme.accent} /> : <FileText size={14} color={props.theme.muted} />}
                      <span class="l-item-title">{isDir ? f.name : titleOf(f.name)}</span>
                    </div>
                    <div class="l-item-meta">
                      <Show when={!isDir} fallback={<Show when={kidsLoaded()}><span>{kidsLoaded()!.length} {t('fm.listItems')}</span></Show>}>
                        <span>{f.extension ? `.${f.extension}` : 'file'}</span>
                        <Show when={f.size != null}><span>{formatSize(f.size)}</span></Show>
                        <Show when={f.modified != null}><span>{formatDate(f.modified)}</span></Show>
                      </Show>
                    </div>
                  </button>
                );
              }}
            </For>
          </Show>
        </div>
      </div>
    );
  }

  const modeIcon = () => {
    if (props.fileManagerMode === 'thin') return <List size={14} />;
    if (props.fileManagerMode === 'expanded') return <Columns2 size={14} />;
    return <Rows3 size={14} />;
  };

  const modeLabel = () => {
    if (props.fileManagerMode === 'thin') return 'Thin: folders first, click to see files';
    if (props.fileManagerMode === 'expanded') return 'Expanded: folders and files side-by-side';
    return 'Combined: folders and files in one tree';
  };

  const cycleMode = () => {
    const idx = MODE_CYCLE.indexOf(props.fileManagerMode);
    props.onModeChange(MODE_CYCLE[(idx + 1) % MODE_CYCLE.length]);
  };

  return (
    <div class="l-file-manager">
      <Show when={props.mode === 'fileManager'}>
        <div class="l-fm-filter">
          <input
            aria-label={t('fm.filter')}
            placeholder={t('fm.filter')}
            value={filterText()}
            onInput={(e) => setFilterText(e.currentTarget.value)}
          />
          <button
            type="button"
            class={`l-icon-btn`}
            title={`${modeLabel()} — click to switch mode`}
            onClick={cycleMode}
          >
            {modeIcon()}
          </button>
        </div>

        <div class="l-fm-toolbar-mini">
          <span>{t('fm.workspaces')} ({props.workspaces.length})</span>
          <div style={{ display: 'flex', gap: '2px' }}>
            <button
              type="button"
              class="l-icon-btn"
              title={t('fm.sortField', { mode: sortLabel() })}
              onClick={() => {
                const { field, dir } = parseSort(props.fileSort);
                const next = SORT_FIELDS[(SORT_FIELDS.indexOf(field) + 1) % SORT_FIELDS.length];
                props.onSortChange(`${next}-${dir}`);
              }}
            >
              <ArrowUpDown size={13} />
            </button>
            <Show when={!isCustomSort()}>
              <button
                type="button"
                class="l-icon-btn"
                title={parseSort(props.fileSort).dir === 'asc' ? t('fm.sortDirAsc') : t('fm.sortDirDesc')}
                onClick={() => {
                  const { field, dir } = parseSort(props.fileSort);
                  props.onSortChange(`${field}-${dir === 'asc' ? 'desc' : 'asc'}`);
                }}
              >
                {parseSort(props.fileSort).dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
              </button>
            </Show>
            <button
              type="button"
              class="l-icon-btn"
              title={t('fm.newNote')}
              onClick={() => void handleBlankAreaCreate()}
            >
              <FilePlus2 size={13} />
            </button>
            <button
              type="button"
              class="l-icon-btn"
              title={t('fm.newFolder')}
              onClick={() => {
                const target = props.selectedFolder || props.workspaces[0]?.path;
                if (target) void handleCreateInDir(target, true);
                else props.onToast('info', 'Open a folder first');
              }}
            >
              <FolderPlus size={13} />
            </button>
          </div>
        </div>

        <div class="l-fm-body">
          <Show
            when={props.fileManagerMode !== 'thin' || thinView() === 'tree'}
            fallback={<div style={{ flex: 1, display: 'flex', 'min-height': 0 }}>{renderFileList()}</div>}
          >
            <div class="l-fm-tree" onDblClick={handlePaneDoubleClick}>
              <Show
                when={props.workspaces.length > 0 || props.rootFiles.length > 0}
                fallback={
                  <div style={{ padding: '20px 14px', 'text-align': 'center', color: 'var(--muted)', 'font-size': '12px', display: 'flex', 'flex-direction': 'column', gap: '10px', 'align-items': 'center' }}>
                    <span>{t('fm.emptyWs')}</span>
                    <button type="button" class="l-btn primary" onClick={props.onOpenFolder}>
                      {t('fm.openWs')}
                    </button>
                  </div>
                }
              >
                <Show when={props.workspaces.some((ws) => loadingDirs().has(normDir(ws.path)) && !folderEntries().has(normDir(ws.path)))}>
                  <div style={{ padding: '6px 12px', 'font-size': '11px', color: 'var(--muted)' }}>{t('fm.scanning')}</div>
                </Show>

                {/* "Files" section: standalone/root files outside any workspace */}
                <Show when={props.rootFiles.length > 0}>
                  <div style={{ 'margin-bottom': '6px' }}>
                    <div class="l-ws-header" style={{ cursor: 'pointer' }} onClick={() => toggleSection('rootFiles')}>
                      <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
                        {collapsedSections().has('rootFiles') ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        {t('fm.files')} ({props.rootFiles.length})
                      </span>
                    </div>
                    <Show when={!collapsedSections().has('rootFiles')}>
                      <For each={props.rootFiles}>
                        {(f) => (
                          <button
                            type="button"
                            class={`l-tree-row ${props.activePath === f.path ? 'selected' : ''}`}
                            title={f.path}
                            onClick={() => props.onSelectFile(f.path, f.name, f.kind)}
                          >
                            <span style={{ width: '13px', 'flex-shrink': 0 }} />
                            <FileText size={14} color={props.theme.muted} />
                            <span class="l-tree-label">{f.name}</span>
                          </button>
                        )}
                      </For>
                    </Show>
                  </div>
                </Show>

                <For each={props.workspaces}>
                  {(ws) => {
                    const wsRoot = normDir(ws.path);
                    const collapsed = () => collapsedSections().has(`ws:${ws.id}`);
                    const tree = () => childrenOf(wsRoot);
                    const rootLoading = () => loadingDirs().has(wsRoot) && !folderEntries().has(wsRoot);
                    return (
                      <div style={{ 'margin-bottom': '6px' }}>
                        <div
                          class="l-ws-header"
                          style={{
                            cursor: 'pointer',
                            background: normDir(props.selectedFolder) === wsRoot ? 'var(--accent-soft)' : undefined,
                          }}
                          onClick={() => {
                            selectFolder(ws.path);
                            if (props.fileManagerMode === 'thin') setThinView('list');
                          }}
                          title={ws.path}
                        >
                          <span
                            style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}
                            onClick={(e) => { e.stopPropagation(); toggleSection(`ws:${ws.id}`); }}
                          >
                            {collapsed() ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                            <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                              {ws.name}
                            </span>
                          </span>
                          <button
                            type="button"
                            class="l-icon-btn"
                            style={{ width: '18px', height: '18px' }}
                            title={t('fm.closeWs')}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onCloseWorkspace(ws.id);
                            }}
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <Show when={!collapsed()}>
                          <Show when={tree().length > 0 || rootLoading()} fallback={
                            <div class="l-empty-folder">
                              <span>{t('fm.emptyFolder')}</span>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <button type="button" class="l-btn" onClick={() => void handleCreateInDir(ws.path, false)}>{t('fm.newFile')}</button>
                                <button type="button" class="l-btn" onClick={() => void handleCreateInDir(ws.path, true)}>{t('fm.newFolderBtn')}</button>
                              </div>
                            </div>
                          }>
                            <Show when={rootLoading() && tree().length === 0}>
                              <div class="l-tree-scanning" style={{ 'padding-left': '22px' }}>{t('fm.scanning')}</div>
                            </Show>
                            {renderTree(tree(), wsRoot, ws.path, 0, props.fileManagerMode === 'expanded')}
                          </Show>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </Show>
            </div>

            <Show when={props.fileManagerMode === 'expanded'}>
              <div class="l-fm-split-list">
                {renderFileList()}
              </div>
            </Show>
          </Show>
        </div>
      </Show>

      <Show when={props.mode === 'globalSearch'}>
        <div class="l-global-search">
          <h4>{t('gs.title')}</h4>
          <input
            class="l-gs-input"
            placeholder={t('gs.placeholder')}
            value={gsQuery()}
            onInput={(e) => setGsQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void runGlobalSearch(); }}
          />
          <div style={{ display: 'flex', gap: '10px', 'font-size': '11.5px', color: 'var(--muted)' }}>
            <label style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
              <input type="checkbox" checked={gsCase()} onChange={(e) => setGsCase(e.currentTarget.checked)} /> {t('gs.case')}
            </label>
            <label style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
              <input type="checkbox" checked={gsRegex()} onChange={(e) => setGsRegex(e.currentTarget.checked)} /> {t('gs.regex')}
            </label>
          </div>
          <input
            class="l-gs-input"
            placeholder={t('gs.tagPh')}
            value={gsTag()}
            onInput={(e) => setGsTag(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void runGlobalSearch(); }}
          />
          <input
            class="l-gs-input"
            placeholder={t('gs.dirPh')}
            value={gsDir()}
            onInput={(e) => setGsDir(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void runGlobalSearch(); }}
          />
          <div style={{ display: 'flex', gap: '6px' }}>
            <button type="button" class="l-btn primary" style={{ flex: 1 }} disabled={gsRunning()} onClick={() => void runGlobalSearch()}>
              <Search size={13} /> {gsRunning() ? t('gs.searching') : t('gs.search')}
            </button>
            <Show when={gsRunning()}>
              <button type="button" class="l-btn" onClick={() => void cancelSearch()}>{t('gs.cancel')}</button>
            </Show>
          </div>
          <Show when={gsQuery().trim().length > 0 && groupedSearchResults().length > 0}>
            <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
              <input
                class="l-gs-input"
                style={{ flex: 1 }}
                placeholder="Replace with…"
                value={gsReplace()}
                onInput={(e) => setGsReplace(e.currentTarget.value)}
              />
              <button
                type="button"
                class="l-btn"
                disabled={gsReplacing()}
                onClick={async () => {
                  const q = gsQuery().trim();
                  if (!q || groupedSearchResults().length === 0) return;
                  const filePaths = groupedSearchResults().map((g) => g.path);
                  const ok = await confirmDialog({
                    title: 'Replace in Files',
                    message: `Replace "${q}" with "${gsReplace()}" across ${filePaths.length} file(s)?`,
                    okLabel: 'Replace All',
                  });
                  if (!ok) return;
                  setGsReplacing(true);
                  try {
                    let filesUpdated = 0;
                    let totalReplacements = 0;
                    for (const ws of props.workspaces) {
                      const inWs = filePaths.filter((p) => p.startsWith(ws.path + '/') || p.startsWith(ws.path + '\\'));
                      if (inWs.length === 0) continue;
                      const res = await replaceInFiles({
                        root: ws.path,
                        query: q,
                        replacement: gsReplace(),
                        caseSensitive: gsCase(),
                        useRegex: gsRegex(),
                        paths: inWs,
                      });
                      filesUpdated += res.filesUpdated;
                      totalReplacements += res.totalReplacements;
                    }
                    props.onToast('ok', `Replaced ${totalReplacements} occurrences in ${filesUpdated} file(s)`);
                    props.onTreeChanged();
                    void runGlobalSearch();
                  } catch (e) {
                    props.onToast('error', `Replace failed: ${errMsg(e)}`);
                  } finally {
                    setGsReplacing(false);
                  }
                }}
              >
                {gsReplacing() ? '…' : 'Replace'}
              </button>
            </div>
          </Show>

          <div style={{ 'font-size': '11px', color: 'var(--muted)' }}>
            {t('gs.matches', { n: gsMatches().length, f: groupedSearchResults().length })}
          </div>

          <div class="l-gs-results">
            <For each={groupedSearchResults()}>
              {(group) => {
                const isCollapsed = () => collapsedResultFiles().has(group.path);
                return (
                  <div class="l-gs-file">
                    <button
                      type="button"
                      class="l-gs-file-head"
                      onClick={() => {
                        setCollapsedResultFiles((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.path)) next.delete(group.path);
                          else next.add(group.path);
                          return next;
                        });
                      }}
                    >
                      <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{group.name}</span>
                      <span style={{ color: 'var(--muted)', 'font-size': '11px' }}>{group.hits.length}</span>
                    </button>
                    <Show when={!isCollapsed()}>
                      <For each={group.hits}>
                        {(m) => (
                          <button
                            type="button"
                            class="l-gs-hit"
                            onClick={() => props.onSelectFile(m.path, m.name, fileKind(m.name.split('.').pop() ?? null), m.lineNumber)}
                          >
                            <span style={{ color: 'var(--accent)', 'font-weight': 600, 'min-width': '26px' }}>L{m.lineNumber}</span>
                            <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{m.lineText.trim()}</span>
                          </button>
                        )}
                      </For>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </Show>

      {/* Right-click context menu for files/folders */}
      <Show when={contextMenu()}>
        {(cm) => (
          <div
            class="l-menu-dropdown"
            style={{ position: 'fixed', left: `${cm().x}px`, top: `${cm().y}px`, 'z-index': 200 }}
            onClick={(e) => e.stopPropagation()}
          >
            <Show when={cm().entry.is_dir}>
              <button
                type="button"
                class="l-menu-item"
                onClick={() => {
                  const dir = cm().entry.path;
                  setContextMenu(null);
                  void handleCreateInDir(dir, false);
                }}
              >
                <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><FilePlus2 size={13} /> {t('fm.ctxNewFile')}</span>
              </button>
              <button
                type="button"
                class="l-menu-item"
                onClick={() => {
                  const dir = cm().entry.path;
                  setContextMenu(null);
                  void handleCreateInDir(dir, true);
                }}
              >
                <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><FolderPlus size={13} /> {t('fm.ctxNewFolder')}</span>
              </button>
              <button
                type="button"
                class="l-menu-item"
                onClick={() => {
                  const dir = cm().entry.path;
                  setContextMenu(null);
                  void handleCreateProject(dir);
                }}
              >
                <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><BookMarked size={13} /> {t('fm.ctxNewProject')}</span>
              </button>
              <Show when={cm().entry.is_dir && projectDirs().has(cm().entry.path)}>
                <button
                  type="button"
                  class="l-menu-item"
                  onClick={() => {
                    const dir = cm().entry.path;
                    setContextMenu(null);
                    window.dispatchEvent(new CustomEvent('littera:project-properties', { detail: dir }));
                  }}
                >
                  <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><Info size={13} /> {t('fm.ctxProjectProps')}</span>
                </button>
              </Show>
              <div class="l-menu-sep" />
            </Show>
            <Show when={cm().entry.is_dir}>
            <button
              type="button"
              class="l-menu-item"
              onClick={() => {
                const entry = cm().entry;
                setContextMenu(null);
                void setDirIcon(entry.path);
              }}
            >
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><Smile size={13} /> {t('fm.ctxIcon')}</span>
            </button>
            </Show>
            <Show when={isCustomSort()}>
              <button
                type="button"
                class="l-menu-item"
                onClick={() => {
                  const { entry, wsRoot } = cm();
                  setContextMenu(null);
                  moveEntry(entry, wsRoot, -1);
                }}
              >
                <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><ArrowUp size={13} /> {t('fm.moveUp')}</span>
              </button>
              <button
                type="button"
                class="l-menu-item"
                onClick={() => {
                  const { entry, wsRoot } = cm();
                  setContextMenu(null);
                  moveEntry(entry, wsRoot, 1);
                }}
              >
                <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><ArrowDown size={13} /> {t('fm.moveDown')}</span>
              </button>
              <div class="l-menu-sep" />
            </Show>
            <button
              type="button"
              class="l-menu-item"
              onClick={() => {
                const { entry, wsRoot } = cm();
                setContextMenu(null);
                void handleRename(entry, wsRoot);
              }}
            >
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><Edit3 size={13} /> {t('fm.ctxRename')}</span>
            </button>
            <button
              type="button"
              class="l-menu-item"
              onClick={() => {
                const entry = cm().entry;
                setContextMenu(null);
                void handleDelete(entry);
              }}
            >
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', color: props.theme.err }}><Trash2 size={13} /> {t('fm.ctxDelete')}</span>
            </button>
            <div class="l-menu-sep" />
            <button
              type="button"
              class="l-menu-item"
              onClick={() => {
                const entry = cm().entry;
                setContextMenu(null);
                copyText(entry.name, 'Name');
              }}
            >
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><Copy size={13} /> {t('fm.ctxCopyName')}</span>
            </button>
            <button
              type="button"
              class="l-menu-item"
              onClick={() => {
                const entry = cm().entry;
                setContextMenu(null);
                copyText(entry.path, 'Path');
              }}
            >
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><Copy size={13} /> {t('fm.ctxCopyPath')}</span>
            </button>
            <button
              type="button"
              class="l-menu-item"
              onClick={() => {
                const entry = cm().entry;
                setContextMenu(null);
                void openProperties(entry);
              }}
            >
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}><Info size={13} /> {t('fm.ctxProps')}</span>
            </button>
          </div>
        )}
      </Show>

      {/* Properties modal */}
      <Show when={propsEntry()}>
        {(pe) => (
          <div class="l-modal-backdrop" role="dialog" aria-modal="true" aria-label="Properties" onClick={() => setPropsEntry(null)}>
            <div class="l-modal" style={{ width: 'min(420px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
              <div class="l-modal-header"><span>{t('fm.propsTitle')} — {pe().entry.name}</span></div>
              <div class="l-modal-body">
                <div class="l-card">
                  <div><strong>{t('fm.type')}:</strong> {pe().entry.is_dir ? t('fm.folder') : `${t('fm.file')}${pe().entry.extension ? ` (.${pe().entry.extension})` : ''}`}</div>
                  <div style={{ overflow: 'hidden', 'text-overflow': 'ellipsis' }}><strong>{t('fm.path')}:</strong> {pe().entry.path}</div>
                  <Show when={pe().info} fallback={<div style={{ color: 'var(--muted)', 'font-size': '11.5px' }}>{t('fm.loading')}</div>}>
                    <div><strong>{t('fm.size')}:</strong> {formatSize(pe().info!.size) || '—'}</div>
                    <div><strong>{t('fm.modified')}:</strong> {pe().info!.modified ? new Date(pe().info!.modified!).toLocaleString() : '—'}</div>
                  </Show>
                  <Show when={!pe().entry.is_dir}>
                    <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
                      <label style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'font-size': '12px', flex: 1 }}>
                        <strong>{t('fm.target')}</strong>
                        <input
                          class="l-input"
                          style={{ flex: 1 }}
                          type="number"
                          min="0"
                          step="100"
                          placeholder={t('fm.targetPh')}
                          value={targetInput()}
                          onInput={(e) => setTargetInput(e.currentTarget.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveTarget(pe().entry); }}
                        />
                      </label>
                      <button type="button" class="l-btn" onClick={() => void saveTarget(pe().entry)}>{t('fm.set')}</button>
                    </div>
                  </Show>
                </div>
                <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
                  <button type="button" class="l-btn" onClick={() => copyText(pe().entry.path, 'Path')}>{t('fm.copyPathBtn')}</button>
                  <button type="button" class="l-btn primary" onClick={() => setPropsEntry(null)}>{t('fm.close')}</button>
                </div>
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
