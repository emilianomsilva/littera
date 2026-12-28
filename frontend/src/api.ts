// Littera API — Wails v3 first, HTTP fallback (browser/dev without window).
// Primary: Wails bindings (Go runs in-process, host terminal/typst/pandoc via os/exec).
// Fallback: api-http (fetch http://127.0.0.1:PORT/v1/*) for `vite preview` / browser.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: generated Wails bindings have no .d.ts
import * as WailsApp from '../bindings/littera/services/appservice.js';
import { Events } from '@wailsio/runtime';
import * as Http from './api-http.js';

export type {
  FileEntry,
  RichSearchMatch,
  Diagnostic,
  BackendDocument,
  PaneStateDto,
  BootstrapState,
  WriteOutcome,
  PtyCellDto,
  PtySnapshotDto,
  TagCountDto,
  GraphDto,
  RenameTagDto,
  FormattedCitationDto,
  CitationsResultDto,
  ConvertOptionsDto,
  ProjectDescriptorDto,
  ProjectCombineDto,
  ProjectLocateDto,
  SpellIssueDto,
  WritingIssueDto,
  ProofStatusDto,
  ReadabilityDto,
} from './api-http.js';

let wailsOK: boolean | null = null;
let probePromise: Promise<boolean> | null = null;

function isWailsRuntimePresent(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.protocol === 'wails:' || window.location.hostname.endsWith('wails.localhost')) {
    return true;
  }
  const w = window as unknown as {
    _wails?: { invoke?: unknown; flags?: unknown };
    wails?: unknown;
    webkit?: { messageHandlers?: { wails?: unknown } };
    chrome?: { webview?: unknown };
  };
  return Boolean(w.wails || w._wails?.invoke || w._wails?.flags || w.webkit?.messageHandlers?.wails || w.chrome?.webview);
}

async function ensureTransport(): Promise<boolean> {
  if (wailsOK !== null) return wailsOK;
  // Blood sidecar mode: the launcher passes goPort/goToken in the URL query;
  // force HTTP transport even inside the Wails webview.
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("goPort") || q.get("goToken")) {
      wailsOK = false;
      return false;
    }
  } catch { /* non-browser */ }
  if (isWailsRuntimePresent()) {
    wailsOK = true;
    return true;
  }
  if (!probePromise) {
    probePromise = WailsApp.Bootstrap('main')
      .then(() => {
        wailsOK = true;
        return true;
      })
      .catch(() => {
        wailsOK = false;
        return false;
      });
  }
  return probePromise;
}

function isCancelError(e: unknown): boolean {
  const msg = Http.errMsg(e).toLowerCase();
  return (
    msg.startsWith('cancelled:') ||
    msg.includes('user cancelled') ||
    msg.includes('dialog cancelled') ||
    msg.includes('canceled by user') ||
    msg.includes('no folder selected') ||
    msg.includes('no file selected') ||
    msg.includes('no destination selected')
  );
}

async function viaWails<T>(w: () => Promise<T>, f: () => Promise<T>): Promise<T> {
  if (wailsOK === false) return f();
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("goPort") || q.get("goToken")) {
      wailsOK = false;
      return f();
    }
  } catch { /* non-browser */ }
  try {
    const r = await w();
    wailsOK = true;
    return r;
  } catch (e) {
    if (wailsOK === null && !isWailsRuntimePresent()) {
      const r = await f();
      wailsOK = false;
      return r;
    }
    throw e;
  }
}

function norm(e: Http.FileEntry): Http.FileEntry {
  const isDir = e.isDir ?? (e as unknown as { is_dir?: boolean }).is_dir ?? false;
  return { ...e, isDir, is_dir: isDir };
}
function normList(list: Http.FileEntry[] | null | undefined): Http.FileEntry[] {
  return (list ?? []).map(norm);
}

export function errMsg(e: unknown): string {
  return Http.errMsg(e);
}
export function isConflict(e: unknown): boolean {
  return Http.isConflict(e);
}

// --- unified workspace/fs ---

export async function openWorkspace(path: string): Promise<Http.FileEntry[]> {
  return viaWails(() => WailsApp.WorkspaceOpen(path, 'main').then((r) => normList(r as Http.FileEntry[] | null)), () => Http.openWorkspace(path));
}
export async function closeWorkspaceBackend(path: string): Promise<void> {
  return viaWails(() => WailsApp.WorkspaceClose(path, 'main') as unknown as Promise<void>, () => Http.closeWorkspaceBackend(path));
}
export async function listWorkspace(path: string): Promise<Http.FileEntry[]> {
  return viaWails(() => WailsApp.WorkspaceList(path).then((r) => normList(r as Http.FileEntry[] | null)), () => Http.listWorkspace(path));
}
export async function readFile(path: string): Promise<string> {
  return viaWails(() => WailsApp.FsRead(path), () => Http.readFile(path));
}
export async function writeFile(path: string, content: string, expected?: string | null): Promise<Http.WriteOutcome> {
  return viaWails(
    () => WailsApp.FsWrite(path, content, expected ?? null) as Promise<Http.WriteOutcome>,
    () => Http.writeFile(path, content, expected),
  );
}
export async function createFile(path: string, isDir: boolean): Promise<void> {
  return viaWails(() => WailsApp.FsCreate(path, isDir) as unknown as Promise<void>, () => Http.createFile(path, isDir));
}
export async function deleteEntry(path: string): Promise<void> {
  return viaWails(() => WailsApp.FsDelete(path) as unknown as Promise<void>, () => Http.deleteEntry(path));
}
export async function renameEntry(oldPath: string, newPath: string): Promise<void> {
  return viaWails(() => WailsApp.FsRename(oldPath, newPath) as unknown as Promise<void>, () => Http.renameEntry(oldPath, newPath));
}
export async function getFileInfo(path: string): Promise<Http.FileEntry> {
  return viaWails(() => WailsApp.FsInfo(path).then((r) => norm(r as Http.FileEntry)), () => Http.getFileInfo(path));
}
export async function fileExists(path: string): Promise<boolean> {
  return viaWails(() => WailsApp.FsExists(path), () => Http.fileExists(path));
}
export async function searchWorkspaceRich(args: {
  root: string; query: string; caseSensitive?: boolean; useRegex?: boolean; dirFilter?: string; tagFilter?: string;
}): Promise<{ matches: Http.RichSearchMatch[]; filesSearched: number; truncated: boolean; elapsedMs: number }> {
  return viaWails(
    () => WailsApp.Search({
      root: args.root,
      query: args.query,
      caseSensitive: args.caseSensitive ?? false,
      useRegex: args.useRegex ?? false,
      dirFilter: args.dirFilter ?? '',
      tagFilter: args.tagFilter ?? '',
      window: 'main',
    }) as unknown as Promise<{ matches: Http.RichSearchMatch[]; filesSearched: number; truncated: boolean; elapsedMs: number }>,
    () => Http.searchWorkspaceRich(args),
  );
}
export async function cancelSearch(): Promise<void> {
  return viaWails(() => WailsApp.SearchCancel('main') as unknown as Promise<void>, () => Http.cancelSearch());
}
export async function listWorkspaceFiles(root: string): Promise<{ files: { name: string; path: string }[]; truncated: boolean }> {
  return viaWails(
    () => WailsApp.FilesList(root) as unknown as Promise<{ files: { name: string; path: string }[]; truncated: boolean }>,
    () => Http.listWorkspaceFiles(root),
  );
}
export async function listWorkspaceTags(root: string): Promise<Http.TagCountDto[]> {
  return viaWails(
    () => WailsApp.TagsList(root).then((r) => (r ?? []) as Http.TagCountDto[]),
    () => Http.listWorkspaceTags(root),
  );
}
export async function renameWorkspaceTag(root: string, oldTag: string, newTag: string): Promise<Http.RenameTagDto> {
  return viaWails(
    () => WailsApp.RenameTag(root, oldTag, newTag) as unknown as Promise<Http.RenameTagDto>,
    () => Http.renameWorkspaceTag(root, oldTag, newTag),
  );
}
export async function getWorkspaceGraph(root: string): Promise<Http.GraphDto> {
  return viaWails(
    () => WailsApp.Graph(root) as unknown as Promise<Http.GraphDto>,
    () => Http.getWorkspaceGraph(root),
  );
}
export async function formatCitations(root: string, keys: string[], style: string): Promise<Http.CitationsResultDto> {
  return viaWails(
    () => WailsApp.CitationsFormat(root, keys, style) as unknown as Promise<Http.CitationsResultDto>,
    () => Http.formatCitations(root, keys, style),
  );
}
export async function listBibFiles(root: string): Promise<string[]> {
  return viaWails(
    () => WailsApp.BibFiles(root).then((r) => (r ?? []) as string[]),
    () => Http.listBibFiles(root),
  );
}
export async function readProject(root: string): Promise<Http.ProjectDescriptorDto | null> {
  return viaWails(
    () => WailsApp.ProjectRead(root) as unknown as Promise<Http.ProjectDescriptorDto | null>,
    () => Http.readProject(root),
  );
}
export async function saveProject(root: string, descriptor: Http.ProjectDescriptorDto): Promise<void> {
  return viaWails(
    () => WailsApp.ProjectSave(root, descriptor as never) as unknown as Promise<void>,
    () => Http.saveProject(root, descriptor),
  );
}
export async function combineProject(root: string): Promise<Http.ProjectCombineDto> {
  return viaWails(
    () => WailsApp.ProjectCombine(root) as unknown as Promise<Http.ProjectCombineDto>,
    () => Http.combineProject(root),
  );
}
export async function locateProject(path: string): Promise<Http.ProjectLocateDto> {
  return viaWails(
    () => WailsApp.ProjectLocate(path) as unknown as Promise<Http.ProjectLocateDto>,
    () => Http.locateProject(path),
  );
}
export async function pandocEngines(): Promise<Record<string, boolean>> {
  return viaWails(
    () => WailsApp.PandocEngines() as unknown as Promise<Record<string, boolean>>,
    () => Http.pandocEngines(),
  );
}
export async function pandocConvertAdvanced(
  markdown: string,
  to: string,
  outputPath: string,
  options: Http.ConvertOptionsDto = {},
): Promise<void> {
  return viaWails(
    () => WailsApp.PandocConvertAdvanced(markdown, to, outputPath, options) as unknown as Promise<void>,
    () => Http.pandocConvertAdvanced(markdown, to, outputPath, options),
  );
}
export async function proofStatus(): Promise<Http.ProofStatusDto> {
  return viaWails(
    () => WailsApp.ProofStatus() as unknown as Promise<Http.ProofStatusDto>,
    () => Http.proofStatus(),
  );
}
export async function spellCheck(text: string, lang: string): Promise<Http.SpellIssueDto[]> {
  return viaWails(
    () => WailsApp.SpellCheck(text, lang).then((r) => (r ?? []) as Http.SpellIssueDto[]),
    () => Http.spellCheck(text, lang),
  );
}
export async function languageToolCheck(text: string, lang: string): Promise<Http.WritingIssueDto[]> {
  return viaWails(
    () => WailsApp.LanguageToolCheck(text, lang).then((r) => (r ?? []) as Http.WritingIssueDto[]),
    () => Http.languageToolCheck(text, lang),
  );
}
export async function readability(text: string): Promise<Http.ReadabilityDto> {
  return viaWails(
    () => WailsApp.Readability(text) as unknown as Promise<Http.ReadabilityDto>,
    () => Http.readability(text),
  );
}
export async function lintMarkdown(root: string, text: string): Promise<Http.WritingIssueDto[]> {
  return viaWails(
    () => WailsApp.LintMarkdown(root, text).then((r) => (r ?? []) as Http.WritingIssueDto[]),
    () => Http.lintMarkdown(root, text),
  );
}
export async function lintTypst(text: string): Promise<Http.WritingIssueDto[]> {
  return viaWails(
    () => WailsApp.LintTypst(text).then((r) => (r ?? []) as Http.WritingIssueDto[]),
    () => Http.lintTypst(text),
  );
}
export async function bibKeys(root: string): Promise<string[]> {
  return viaWails(
    () => WailsApp.BibKeys(root).then((r) => (r ?? []) as string[]),
    () => Http.bibKeys(root),
  );
}
export async function getFileTarget(path: string): Promise<number> {
  return viaWails(
    () => WailsApp.FileTargetGet(path),
    () => Http.getFileTarget(path),
  );
}
export async function setFileTarget(path: string, words: number): Promise<void> {
  return viaWails(
    () => WailsApp.FileTargetSet(path, words) as unknown as Promise<void>,
    () => Http.setFileTarget(path, words),
  );
}
export async function previewWikilinkUpdates(root: string, oldPath: string, newPath: string) {
  return viaWails(() => WailsApp.WikiPreview(root, oldPath, newPath), () => Http.previewWikilinkUpdates(root, oldPath, newPath));
}
export async function applyWikilinkUpdates(root: string, oldPath: string, newPath: string, skipPaths: string[] = []) {
  return viaWails(() => WailsApp.WikiApply(root, oldPath, newPath, skipPaths), () => Http.applyWikilinkUpdates(root, oldPath, newPath, skipPaths));
}
export async function replaceInFiles(args: {
  root: string;
  query: string;
  replacement: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  paths: string[];
}): Promise<{ filesUpdated: number; totalReplacements: number; skipped: string[] }> {
  return viaWails(
    () => WailsApp.Replace({ root: args.root, query: args.query, replacement: args.replacement, caseSensitive: args.caseSensitive ?? false, useRegex: args.useRegex ?? false, paths: args.paths }) as unknown as Promise<{ filesUpdated: number; totalReplacements: number; skipped: string[] }>,
    () => Http.replaceInFiles(args),
  );
}
export async function watchPath(path: string): Promise<string> {
  return viaWails(() => WailsApp.Watch(path, 'main'), () => Http.watchPath(path));
}
export async function unwatchPath(path: string): Promise<void> {
  return viaWails(() => WailsApp.Unwatch(path, 'main') as unknown as Promise<void>, () => Http.unwatchPath(path));
}

export async function onDiskChange(cb: (path: string) => void): Promise<() => void> {
  const useWails = await ensureTransport();
  if (!useWails) {
    return Http.onDiskChange(cb);
  }
  try {
    const off = Events.On('disk-change', (ev: { data: unknown }) => {
      const d = ev.data;
      cb(typeof d === 'string' ? d : String(d));
    });
    return typeof off === 'function' ? off : () => {};
  } catch {
    return Http.onDiskChange(cb);
  }
}

// --- documents/session ---

export async function bootstrap(): Promise<Http.BootstrapState> {
  return viaWails(async () => {
    const raw = await WailsApp.Bootstrap('main');
    return {
      documents: (raw.documents ?? []) as unknown as Http.BackendDocument[],
      activeId: raw.activeId ?? null,
      workspace: raw.workspace ?? null,
      workspaces: raw.workspaces ?? [],
      themeId: raw.themeId ?? '',
      language: raw.language ?? '',
      openTabs: raw.openTabs ?? [],
      paneState: (raw.paneState as Http.PaneStateDto | null | undefined) ?? null,
      writingGoal: raw.writingGoal ?? 0,
      recoveryError: raw.recoveryError ?? null,
    };
  }, () => Http.bootstrap());
}
export async function acknowledgeRecovery(): Promise<void> {
  return viaWails(() => WailsApp.AcknowledgeRecovery() as unknown as Promise<void>, () => Http.acknowledgeRecovery());
}
export async function openDocument(path: string): Promise<Http.BackendDocument | null> {
  return viaWails(() => WailsApp.DocOpen(path, 'main') as unknown as Promise<Http.BackendDocument | null>, () => Http.openDocument(path));
}
export async function syncDocuments(documents: Http.BackendDocument[]): Promise<void> {
  return viaWails(() => WailsApp.DocSync(documents as never, 'main') as unknown as Promise<void>, () => Http.syncDocuments(documents));
}
export async function saveDocument(document: Http.BackendDocument, destination?: string | null, force?: boolean): Promise<Http.BackendDocument> {
  return viaWails(
    () => WailsApp.DocSave(document as never, destination ?? null, force ?? false, 'main') as unknown as Promise<Http.BackendDocument>,
    () => Http.saveDocument(document, destination, force),
  );
}
export async function readDocument(id: string): Promise<Http.BackendDocument> {
  return viaWails(() => WailsApp.DocRead(id, 'main') as unknown as Promise<Http.BackendDocument>, () => Http.readDocument(id));
}
export async function acceptReload(id: string): Promise<Http.BackendDocument> {
  return viaWails(() => WailsApp.DocAcceptReload(id, 'main') as unknown as Promise<Http.BackendDocument>, () => Http.acceptReload(id));
}
export async function forgetDocument(id: string): Promise<void> {
  return viaWails(() => WailsApp.DocForget(id, 'main') as unknown as Promise<void>, () => Http.forgetDocument(id));
}
export async function setWindowState(
  activeId: string,
  workspace?: string | null,
  extra?: {
    workspaces?: string[];
    themeId?: string;
    language?: string;
    openTabs?: string[];
    paneState?: Http.PaneStateDto;
    writingGoal?: number;
  },
): Promise<void> {
  return viaWails(
    () => WailsApp.WindowState({
      activeId,
      workspace: workspace ?? null,
      workspaces: extra?.workspaces ?? undefined,
      window: 'main',
      themeId: extra?.themeId ?? null,
      language: extra?.language ?? null,
      openTabs: extra?.openTabs ?? undefined,
      paneState: (extra?.paneState as never) ?? null,
      writingGoal: extra?.writingGoal ?? null,
    }) as unknown as Promise<void>,
    () => Http.setWindowState(activeId, workspace, extra),
  );
}

// --- typst (host binary; app only calls) ---

export async function compileTypst(path: string, content: string): Promise<{ pdf: number[] | null; svg: string | null; diagnostics: Http.Diagnostic[] }> {
  return viaWails(
    () => WailsApp.TypstSvg(path, content).then((r) => ({
      pdf: null,
      svg: r.svg || null,
      diagnostics: (r.diagnostics ?? []) as Http.Diagnostic[],
    })),
    () => Http.compileTypst(path, content),
  );
}
export async function checkTypstInstalled(): Promise<boolean> {
  return viaWails(() => WailsApp.TypstStatus().then((r) => r.available), () => Http.checkTypstInstalled());
}
export async function exportTypstPdf(path: string, content: string, dest: string): Promise<string> {
  return viaWails(() => WailsApp.TypstExportPdf(path, content, dest), () => Http.exportTypstPdf(path, content, dest));
}
export async function exportTypstPages(
  path: string,
  content: string,
  dest: string,
  format: 'svg' | 'png',
  ppi: number,
): Promise<string[]> {
  return viaWails(
    () => WailsApp.TypstExportPages(path, content, dest, format, ppi).then((r) => (r ?? []) as string[]),
    () => Http.exportTypstPages(path, content, dest, format, ppi),
  );
}
export async function typstLspStatus(): Promise<Http.TypstLspStatusDto> {
  return viaWails(
    () => WailsApp.TypstLspStatus().then((r) => ({ available: !!r.available, version: r.version ?? null })),
    () => Http.typstLspStatus(),
  );
}
export async function typstLspComplete(
  path: string,
  content: string,
  line: number,
  character: number,
): Promise<Http.TypstCompletionItem[]> {
  return viaWails(
    () => WailsApp.TypstLspComplete(path, content, line, character) as unknown as Promise<Http.TypstCompletionItem[]>,
    () => Http.typstLspComplete(path, content, line, character),
  );
}
export async function typstLspHover(
  path: string,
  content: string,
  line: number,
  character: number,
): Promise<string> {
  return viaWails(
    () => WailsApp.TypstLspHover(path, content, line, character).then((r) => r ?? ''),
    () => Http.typstLspHover(path, content, line, character),
  );
}
export async function typstLspDefinition(
  path: string,
  content: string,
  line: number,
  character: number,
): Promise<Http.TypstLspLocation[]> {
  return viaWails(
    () => WailsApp.TypstLspDefinition(path, content, line, character) as unknown as Promise<Http.TypstLspLocation[]>,
    () => Http.typstLspDefinition(path, content, line, character),
  );
}
export async function typstLspFormat(path: string, content: string): Promise<string> {
  return viaWails(
    () => WailsApp.TypstLspFormat(path, content).then((r) => r ?? content),
    () => Http.typstLspFormat(path, content),
  );
}

// --- PTY (host terminal; app only calls) ---

export async function ptyCreate(cwd: string | undefined, cols: number, rows: number): Promise<number> {
  return viaWails(() => WailsApp.PtyCreate(cwd ?? null, cols, rows), () => Http.ptyCreate(cwd, cols, rows));
}
export async function ptyWrite(id: number, data: string): Promise<void> {
  return viaWails(() => WailsApp.PtyWrite(id, data) as unknown as Promise<void>, () => Http.ptyWrite(id, data));
}
export async function ptyKey(id: number, key: string, mods?: { ctrl?: boolean; alt?: boolean; shift?: boolean }): Promise<boolean> {
  return viaWails(() => WailsApp.PtyKey(id, key, mods?.ctrl ?? false, mods?.alt ?? false, mods?.shift ?? false), () => Http.ptyKey(id, key, mods));
}
export async function ptyResize(id: number, cols: number, rows: number): Promise<void> {
  return viaWails(() => WailsApp.PtyResize(id, cols, rows) as unknown as Promise<void>, () => Http.ptyResize(id, cols, rows));
}
export async function ptySnapshot(id: number, known: number): Promise<Http.PtySnapshotDto> {
  return viaWails(
    () => WailsApp.PtySnapshot(id, known).then((s) => ({
      ...s,
      cells: (s.cells ?? []) as Http.PtyCellDto[],
    })),
    () => Http.ptySnapshot(id, known),
  );
}
export async function ptyScroll(id: number, lines: number): Promise<void> {
  return viaWails(() => WailsApp.PtyScroll(id, lines) as unknown as Promise<void>, () => Http.ptyScroll(id, lines));
}
export async function ptyClose(id: number): Promise<void> {
  return viaWails(() => WailsApp.PtyClose(id) as unknown as Promise<void>, () => Http.ptyClose(id));
}

export interface PtyChangeEvent {
  id: number;
  generation: number;
}

function normalizePtyChange(raw: unknown): PtyChangeEvent | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const rec = value as { id?: unknown; generation?: unknown };
  const toNumber = (v: unknown): number | null => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  const id = toNumber(rec.id);
  const generation = toNumber(rec.generation);
  if (id === null || generation === null) return null;
  return { id, generation };
}

export async function onPtyChange(cb: (ev: PtyChangeEvent) => void): Promise<() => void> {
  const useWails = await ensureTransport();
  if (!useWails) {
    return Http.onPtyChange(cb);
  }
  try {
    const off = Events.On('pty-change', (ev: { data: unknown }) => {
      const parsed = normalizePtyChange(ev?.data);
      if (parsed) cb(parsed);
    });
    return typeof off === 'function' ? off : () => {};
  } catch {
    return Http.onPtyChange(cb);
  }
}
export async function renderMarkdown(content: string): Promise<string> {
  return viaWails(() => WailsApp.MarkdownRender(content), () => Http.renderMarkdown(content));
}

// --- pickers ---

function inSidecarMode(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    return Boolean(q.get("goPort") || q.get("goToken"));
  } catch {
    return false;
  }
}

function hasHostDialogRuntime(): boolean {
  return isWailsRuntimePresent() || inSidecarMode();
}

async function authorizePickedPath(path: string): Promise<void> {
  if (inSidecarMode()) await Http.authorizePath(path);
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  if (hasHostDialogRuntime()) {
    try {
      const p = await WailsApp.PickFolder();
      return p || null;
    } catch (e) {
      if (isCancelError(e)) return null;
    }
  }
  return Http.pickWorkspaceFolder();
}
export async function pickSaveFile(defaultName: string, filters?: { name: string; extensions: string[] }[]): Promise<string | null> {
  if (hasHostDialogRuntime()) {
    try {
      const p = await WailsApp.PickSave(defaultName);
      const out = p || null;
      if (out) await authorizePickedPath(out);
      return out;
    } catch (e) {
      if (isCancelError(e)) return null;
    }
  }
  return Http.pickSaveFile(defaultName, filters);
}
export async function pickImportFile(): Promise<string | null> {
  if (hasHostDialogRuntime()) {
    try {
      const p = await WailsApp.PickImport();
      const out = p || null;
      if (out) await authorizePickedPath(out);
      return out;
    } catch (e) {
      if (isCancelError(e)) return null;
    }
  }
  return Http.pickImportFile();
}
export async function selectBackendPath(kind: 'folder' | 'save' | 'file', name?: string): Promise<string | null> {
  if (kind === 'folder') return pickWorkspaceFolder();
  if (kind === 'save') return pickSaveFile(name ?? 'Untitled.md');
  if (hasHostDialogRuntime()) {
    try {
      const p = await WailsApp.PickFile();
      const out = p || null;
      if (out) await authorizePickedPath(out);
      return out;
    } catch (e) {
      if (isCancelError(e)) return null;
    }
  }
  return Http.selectBackendPath(kind, name);
}
export async function exportHtmlFile(path: string, html: string): Promise<void> {
  return viaWails(() => WailsApp.ExportHtml(path, html) as unknown as Promise<void>, () => Http.exportHtmlFile(path, html));
}
export async function pandocStatus(): Promise<{ available: boolean; version: string | null }> {
  return viaWails(() => WailsApp.PandocStatus() as unknown as Promise<{ available: boolean; version: string | null }>, () => Http.pandocStatus());
}
export async function pandocImport(inputPath: string, from: string): Promise<{ markdown: string; imagesInlined: number }> {
  return viaWails(
    () => WailsApp.PandocImport(inputPath, from) as unknown as Promise<{ markdown: string; imagesInlined: number }>,
    () => Http.pandocImport(inputPath, from),
  );
}
export async function openExternalUrl(url: string): Promise<void> {
  return viaWails(() => WailsApp.OpenUrl(url) as unknown as Promise<void>, () => Http.openExternalUrl(url));
}

export async function readDocumentImage(id: string, source: string): Promise<string | null> {
  return viaWails(
    () =>
      WailsApp.ImagesRead(id, source).then((r) => {
        const rec = (r ?? {}) as Record<string, string>;
        return rec.dataUrl ?? rec.data_url ?? null;
      }),
    () => Http.readDocumentImage(id, source),
  );
}
export async function getPendingFiles(): Promise<string[]> {
  return viaWails(() => WailsApp.OsPendingFiles().then((r) => r ?? []), () => Http.getPendingFiles());
}
export async function onOpenFiles(cb: (paths: string[]) => void): Promise<() => void> {
  const useWails = await ensureTransport();
  if (!useWails) {
    return Http.onOpenFiles(cb);
  }
  try {
    const off = Events.On('open-files', (ev: { data: unknown }) => {
      const d = ev.data;
      cb(Array.isArray(d) ? (d as string[]) : [String(d)]);
    });
    return typeof off === 'function' ? off : () => {};
  } catch {
    return Http.onOpenFiles(cb);
  }
}
