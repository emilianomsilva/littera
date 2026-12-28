// Littera Go backend client — fetch against http://127.0.0.1:PORT/v1/*
// Browser fallback client (fetch http://127.0.0.1:PORT/v1/*). Wails path uses bindings directly.

import { promptDialog } from './dialogs';

declare global {
  interface Window {
    __LITTERA_GO__?: { port: number; token: string };
  }
}

function conn(): { base: string; token: string; window: string } {
  const g = typeof window !== "undefined" ? window.__LITTERA_GO__ : undefined;
  let qPort: number | undefined;
  let qToken: string | undefined;
  try {
    const q = new URLSearchParams(window.location.search);
    const p = q.get("goPort");
    if (p) qPort = Number(p);
    qToken = q.get("goToken") ?? undefined;
    const saved = localStorage.getItem("littera.go");
    if (saved) {
      const o = JSON.parse(saved) as { port?: number; token?: string };
      if (o.port && !qPort) qPort = o.port;
      if (o.token && !qToken) qToken = o.token;
    }
  } catch { /* non-browser or blocked storage */ }
  const port =
    g?.port ??
    qPort ??
    (typeof import.meta !== "undefined"
      ? Number((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GO_PORT ?? 4173)
      : 4173);
  const token =
    g?.token ??
    qToken ??
    (typeof import.meta !== "undefined"
      ? ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GO_TOKEN ?? "")
      : "");
  return { base: `http://127.0.0.1:${port}`, token, window: "main" };
}

async function req<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  const { base, token, window } = conn();
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: token ? `Bearer ${token}` : "",
      "X-Window": window,
    },
    body: body === undefined ? undefined : JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    let err: unknown = `${res.status} ${res.statusText}`;
    try {
      err = await res.json();
    } catch {
      try {
        err = await res.text();
      } catch { /* keep default */ }
    }
    throw err;
  }
  const text = await res.text();
  if (!text) return undefined as unknown as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

async function get<T>(path: string): Promise<T> {
  const { base, token, window } = conn();
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${base}${path}${sep}window=${encodeURIComponent(window)}`, {
    headers: { Authorization: token ? `Bearer ${token}` : "", "X-Window": window },
  });
  if (!res.ok) {
    let err: unknown = `${res.status} ${res.statusText}`;
    try {
      err = await res.json();
    } catch {
      try {
        err = await res.text();
      } catch { /* ignore */ }
    }
    throw err;
  }
  return (await res.json()) as T;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  is_dir: boolean;
  extension: string | null;
  size?: number;
  modified?: number | null;
}

export interface RichSearchMatch {
  path: string;
  name: string;
  lineNumber: number;
  lineText: string;
  charStart: number;
  charLen: number;
}

export interface Diagnostic {
  line: number;
  column: number;
  message: string;
  severity: string;
}

export interface BackendDocument {
  id: string;
  name: string;
  path: string | null;
  text: string;
  savedText: string;
  revision: number;
  savedRevision: number;
  diskVersion: string | null;
  owner: string;
  editor?: unknown;
}

export interface PaneStateDto {
  sidebarOpen?: boolean | null;
  sidebarWidth?: number;
  sidebarTab?: string;
  leftMode?: string | null;
  fileManagerMode?: string | null;
  selectedFolder?: string | null;
  viewerOpen?: boolean | null;
  editorRatio?: number;
  viewerZoom?: number;
  darkPage?: boolean | null;
  readingMode?: boolean | null;
  inspectorOpen?: boolean | null;
  inspectorWidth?: number;
  inspectorTab?: string;
  drawerOpen?: boolean | null;
  drawerCollapsed?: boolean | null;
  drawerHeight?: number;
  drawerTab?: string;
  cslStyle?: string;
  showStatusbar?: boolean | null;
  editorFontSize?: number;
  editorMaxWidth?: number;
  fileSort?: string | null;
  typewriter?: boolean | null;
  focusMode?: boolean | null;
}

export interface BootstrapState {
  documents: BackendDocument[];
  activeId: string | null;
  workspace: string | null;
  workspaces: string[];
  themeId: string;
  language: string;
  openTabs: string[];
  paneState?: PaneStateDto | null;
  writingGoal: number;
  recoveryError: string | null;
}

export interface WriteOutcome {
  conflict: boolean;
  current: string | null;
}

export interface PtyCellDto {
  ch: string;
  fg: string | null;
  bg: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  dim: boolean;
}

export interface PtySnapshotDto {
  generation: number;
  changed: boolean;
  cols: number;
  rows: number;
  cells: PtyCellDto[];
  changedRows?: number[];
  cursorRow: number;
  cursorCol: number;
  cursorVisible: boolean;
  exited: number | null;
  title: string;
  displayOffset: number;
  scrollbackLen: number;
}

export interface TagCountDto {
  tag: string;
  count: number;
}

export interface GraphNodeDto {
  path: string;
  name: string;
  title: string;
  tags: string[];
}

export interface GraphLinkDto {
  source: string;
  target: string;
}

export interface GraphDto {
  nodes: GraphNodeDto[];
  links: GraphLinkDto[];
  filesScanned: number;
  truncated: boolean;
}

export interface RenameTagDto {
  filesUpdated: number;
  occurrences: number;
  skipped: string[];
  truncated: boolean;
}

export interface FormattedCitationDto {
  key: string;
  type: string;
  formatted: string;
  missing: boolean;
}

export interface CitationsResultDto {
  citations: FormattedCitationDto[];
  bibliographies: string[];
  truncated: boolean;
}

export interface ConvertOptionsDto {
  pdfEngine?: string;
  template?: string;
  csl?: string;
  bibliography?: string[];
  defaults?: string;
}

export interface ProjectDescriptorDto {
  title: string;
  main?: string;
  order?: string[];
  csl?: string;
  template?: string;
  pdfEngine?: string;
  bibliography?: string[];
}

export interface ProjectCombineDto {
  markdown: string;
  title: string;
  chapters: string[];
}

export interface TypstCompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string;
  insertText?: string;
  sortText?: string;
}

export interface TypstLspPosition {
  line: number;
  character: number;
}

export interface TypstLspRange {
  start: TypstLspPosition;
  end: TypstLspPosition;
}

export interface TypstLspLocation {
  uri: string;
  range: TypstLspRange;
}

export interface TypstLspStatusDto {
  available: boolean;
  version?: string | null;
}

export interface ProjectLocateDto {
  root: string | null;
  descriptor: ProjectDescriptorDto | null;
}

export interface SpellIssueDto {
  word: string;
  suggestions: string[];
}

export interface WritingIssueDto {
  line: number;
  column: number;
  length: number;
  message: string;
  suggestions: string[];
}

export interface ProofStatusDto {
  hunspell: boolean;
  aspell: boolean;
  languageTool: boolean;
}

export interface ReadabilityDto {
  words: number;
  sentences: number;
  flesch: number;
  grade: number;
}

export function errMsg(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

export function isConflict(e: unknown): boolean {
  if (typeof e === "object" && !!e && (e as { code?: string }).code === "conflict") return true;
  return errMsg(e).toLowerCase().startsWith("conflict:");
}

function normalizeEntry(e: FileEntry): FileEntry {
  const isDir = (e as unknown as { isDir?: boolean; is_dir?: boolean }).isDir ?? (e as unknown as { is_dir?: boolean }).is_dir ?? false;
  return { ...e, isDir, is_dir: isDir };
}

export async function openWorkspace(path: string): Promise<FileEntry[]> {
  const list = await req<FileEntry[]>("/v1/workspaces/open", { path });
  return list.map(normalizeEntry);
}

export async function closeWorkspaceBackend(path: string): Promise<void> {
  await req("/v1/workspaces/close", { path });
}

export async function listWorkspace(path: string): Promise<FileEntry[]> {
  const q = encodeURIComponent(path);
  const list = await get<FileEntry[]>(`/v1/workspaces/list?path=${q}`);
  return list.map(normalizeEntry);
}

export async function readFile(path: string): Promise<string> {
  const r = await req<{ content: string }>("/v1/fs/read", { path });
  return r.content;
}

export async function writeFile(path: string, content: string, expected?: string | null): Promise<WriteOutcome> {
  return req<WriteOutcome>("/v1/fs/write", { path, content, expected: expected ?? null });
}

export async function createFile(path: string, isDir: boolean): Promise<void> {
  await req("/v1/fs/create", { path, isDir });
}

export async function deleteEntry(path: string): Promise<void> {
  await req("/v1/fs/delete", { path });
}

export async function renameEntry(oldPath: string, newPath: string): Promise<void> {
  await req("/v1/fs/rename", { oldPath, newPath });
}

export async function getFileInfo(path: string): Promise<FileEntry> {
  const e = await get<FileEntry>(`/v1/fs/info?path=${encodeURIComponent(path)}`);
  return normalizeEntry(e);
}

export async function fileExists(path: string): Promise<boolean> {
  const r = await get<{ exists: boolean }>(`/v1/fs/exists?path=${encodeURIComponent(path)}`);
  return r.exists;
}

export async function searchWorkspaceRich(args: {
  root: string;
  query: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  dirFilter?: string;
  tagFilter?: string;
}): Promise<{ matches: RichSearchMatch[]; filesSearched: number; truncated: boolean; elapsedMs: number }> {
  return req("/v1/search", {
    root: args.root,
    query: args.query,
    caseSensitive: args.caseSensitive ?? false,
    useRegex: args.useRegex ?? false,
    dirFilter: args.dirFilter ?? "",
    tagFilter: args.tagFilter ?? "",
  });
}

export async function cancelSearch(): Promise<void> {
  await req("/v1/search/cancel", {});
}

export async function listWorkspaceFiles(root: string): Promise<{ files: { name: string; path: string }[]; truncated: boolean }> {
  return get(`/v1/files/list?root=${encodeURIComponent(root)}`);
}

export async function listWorkspaceTags(root: string): Promise<TagCountDto[]> {
  return get(`/v1/tags/list?root=${encodeURIComponent(root)}`);
}

export async function renameWorkspaceTag(root: string, oldTag: string, newTag: string): Promise<RenameTagDto> {
  return req("/v1/tags/rename", { root, oldTag, newTag });
}

export async function getWorkspaceGraph(root: string): Promise<GraphDto> {
  return get(`/v1/graph?root=${encodeURIComponent(root)}`);
}

export async function formatCitations(root: string, keys: string[], style: string): Promise<CitationsResultDto> {
  return req("/v1/citations/format", { root, keys, style });
}

export async function listBibFiles(root: string): Promise<string[]> {
  const r = await get<{ files: string[] }>(`/v1/bib/files?root=${encodeURIComponent(root)}`);
  return r.files ?? [];
}

export async function readProject(root: string): Promise<ProjectDescriptorDto | null> {
  const r = await get<{ project: ProjectDescriptorDto | null }>(`/v1/projects/read?root=${encodeURIComponent(root)}`);
  return r.project ?? null;
}

export async function saveProject(root: string, descriptor: ProjectDescriptorDto): Promise<void> {
  await req("/v1/projects/save", { root, descriptor });
}

export async function combineProject(root: string): Promise<ProjectCombineDto> {
  return req("/v1/projects/combine", { root });
}

export async function locateProject(path: string): Promise<ProjectLocateDto> {
  return req("/v1/projects/locate", { path });
}

export async function pandocEngines(): Promise<Record<string, boolean>> {
  return get("/v1/pandoc/engines");
}

export async function pandocConvertAdvanced(
  markdown: string,
  to: string,
  outputPath: string,
  options: ConvertOptionsDto = {},
): Promise<void> {
  await req("/v1/pandoc/convert-advanced", { markdown, to, outputPath, options });
}

export async function proofStatus(): Promise<ProofStatusDto> {
  return get("/v1/proofing/status");
}

export async function spellCheck(text: string, lang: string): Promise<SpellIssueDto[]> {
  const r = await req<{ issues: SpellIssueDto[] }>("/v1/proofing/spell", { text, lang });
  return r.issues ?? [];
}

export async function languageToolCheck(text: string, lang: string): Promise<WritingIssueDto[]> {
  const r = await req<{ issues: WritingIssueDto[] }>("/v1/proofing/languagetool", { text, lang });
  return r.issues ?? [];
}

export async function readability(text: string): Promise<ReadabilityDto> {
  return req("/v1/proofing/readability", { text });
}

export async function lintMarkdown(root: string, text: string): Promise<WritingIssueDto[]> {
  const r = await req<{ issues: WritingIssueDto[] }>("/v1/lint/markdown", { root, text });
  return r.issues ?? [];
}

export async function lintTypst(text: string): Promise<WritingIssueDto[]> {
  const r = await req<{ issues: WritingIssueDto[] }>("/v1/lint/typst", { text });
  return r.issues ?? [];
}

export async function bibKeys(root: string): Promise<string[]> {
  const r = await get<{ keys: string[] }>(`/v1/bib/keys?root=${encodeURIComponent(root)}`);
  return r.keys ?? [];
}

export async function getFileTarget(path: string): Promise<number> {
  const r = await get<{ words: number }>(`/v1/targets/get?path=${encodeURIComponent(path)}`);
  return r.words ?? 0;
}

export async function setFileTarget(path: string, words: number): Promise<void> {
  await req("/v1/targets/set", { path, words });
}

export async function previewWikilinkUpdates(root: string, oldPath: string, newPath: string) {
  return req("/v1/wikilinks/preview", { root, oldPath, newPath });
}

export async function applyWikilinkUpdates(root: string, oldPath: string, newPath: string, skipPaths: string[] = []) {
  return req("/v1/wikilinks/apply", { root, oldPath, newPath, skipPaths });
}

export async function replaceInFiles(args: {
  root: string;
  query: string;
  replacement: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  paths: string[];
}): Promise<{ filesUpdated: number; totalReplacements: number; skipped: string[] }> {
  return req("/v1/replace", {
    root: args.root,
    query: args.query,
    replacement: args.replacement,
    caseSensitive: args.caseSensitive ?? false,
    useRegex: args.useRegex ?? false,
    paths: args.paths,
  });
}

export async function watchPath(path: string): Promise<string> {
  const r = await req<{ path: string }>("/v1/watch", { path });
  return r.path;
}

export async function unwatchPath(path: string): Promise<void> {
  await req("/v1/unwatch", { path });
}

export interface PtyChangeEvent {
  id: number;
  generation: number;
}

function subscribeSse(onEvent: (event: string | null, data: string) => void): () => void {
  const { base, token, window } = conn();
  const ctrl = new AbortController();
  (async () => {
    // Reconnect on stream end/errors (e.g. sidecar restarted) until aborted.
    while (!ctrl.signal.aborted) {
      try {
        const res = await fetch(`${base}/v1/events?window=${encodeURIComponent(window)}`, {
          signal: ctrl.signal,
          headers: { Authorization: token ? `Bearer ${token}` : "", "X-Window": window, Accept: "text/event-stream" },
        });
        if (res.body) {
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          while (!ctrl.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let idx: number;
            while ((idx = buf.indexOf("\n\n")) >= 0) {
              const chunk = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              const evMatch = chunk.match(/event:\s*(\S+)/);
              const dataMatch = chunk.match(/data:\s*(.*)/);
              if (dataMatch) {
                onEvent(evMatch ? evMatch[1] : null, dataMatch[1]);
              }
            }
          }
        }
      } catch { /* aborted or offline */ }
      if (ctrl.signal.aborted) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  })();
  return () => {
    ctrl.abort();
  };
}

export function onDiskChange(cb: (path: string) => void): () => void {
  return subscribeSse((event, data) => {
    if (event !== null && event !== "disk-change") return;
    try {
      const v = JSON.parse(data);
      cb(typeof v === "string" ? v : String(v));
    } catch {
      cb(data);
    }
  });
}

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parsePtyChange(data: string): PtyChangeEvent | null {
  try {
    const v: unknown = JSON.parse(data);
    if (!v || typeof v !== "object") return null;
    const rec = v as { id?: unknown; generation?: unknown };
    const id = asFiniteNumber(rec.id);
    const generation = asFiniteNumber(rec.generation);
    if (id === null || generation === null) return null;
    return { id, generation };
  } catch {
    return null;
  }
}

export function onPtyChange(cb: (ev: PtyChangeEvent) => void): () => void {
  return subscribeSse((event, data) => {
    if (event !== "pty-change") return;
    const ev = parsePtyChange(data);
    if (ev) cb(ev);
  });
}

export async function bootstrap(): Promise<BootstrapState> {
  return get<BootstrapState>("/v1/bootstrap");
}

export async function acknowledgeRecovery(): Promise<void> {
  await req("/v1/recovery/acknowledge", {});
}

export async function openDocument(path: string): Promise<BackendDocument | null> {
  return req("/v1/documents/open", { path });
}

export async function syncDocuments(documents: BackendDocument[]): Promise<void> {
  await req("/v1/documents/sync", { documents });
}

export async function saveDocument(document: BackendDocument, destination?: string | null, force?: boolean): Promise<BackendDocument> {
  return req("/v1/documents/save", { document, destination: destination ?? null, force: force ?? false });
}

export async function readDocument(id: string): Promise<BackendDocument> {
  return req("/v1/documents/read", { id });
}

export async function acceptReload(id: string): Promise<BackendDocument> {
  return req("/v1/documents/accept-reload", { id });
}

export async function forgetDocument(id: string): Promise<void> {
  await req("/v1/documents/forget", { id });
}

export async function setWindowState(
  activeId: string,
  workspace?: string | null,
  extra?: {
    workspaces?: string[];
    themeId?: string;
    language?: string;
    openTabs?: string[];
    paneState?: PaneStateDto;
    writingGoal?: number;
  },
): Promise<void> {
  await req("/v1/window/state", { activeId, workspace: workspace ?? null, ...extra });
}

export async function compileTypst(path: string, content: string): Promise<{ pdf: number[] | null; svg: string | null; diagnostics: Diagnostic[] }> {
  const r = await req<{ svg: string; diagnostics?: Diagnostic[] }>("/v1/typst/svg", { path, content });
  return { pdf: null, svg: r.svg || null, diagnostics: r.diagnostics ?? [] };
}

export async function checkTypstInstalled(): Promise<boolean> {
  const r = await get<{ available: boolean }>("/v1/typst/status");
  return r.available;
}

export async function exportTypstPdf(path: string, content: string, dest: string): Promise<string> {
  const r = await req<{ path: string }>("/v1/typst/export-pdf", { path, content, dest });
  return r.path;
}

export async function exportTypstPages(
  path: string,
  content: string,
  dest: string,
  format: "svg" | "png",
  ppi: number,
): Promise<string[]> {
  const r = await req<{ paths: string[] }>("/v1/typst/export-pages", { path, content, dest, format, ppi });
  return r.paths ?? [];
}

export async function typstLspStatus(): Promise<TypstLspStatusDto> {
  const r = await get<{ available: boolean; version?: string | null }>("/v1/typst/lsp/status");
  return { available: !!r.available, version: r.version ?? null };
}

export async function typstLspComplete(
  path: string,
  content: string,
  line: number,
  character: number,
): Promise<TypstCompletionItem[]> {
  const r = await req<{ items: TypstCompletionItem[] }>("/v1/typst/lsp/complete", { path, content, line, character });
  return r.items ?? [];
}

export async function typstLspHover(
  path: string,
  content: string,
  line: number,
  character: number,
): Promise<string> {
  const r = await req<{ contents: string }>("/v1/typst/lsp/hover", { path, content, line, character });
  return r.contents ?? "";
}

export async function typstLspDefinition(
  path: string,
  content: string,
  line: number,
  character: number,
): Promise<TypstLspLocation[]> {
  const r = await req<{ locations: TypstLspLocation[] }>("/v1/typst/lsp/definition", { path, content, line, character });
  return r.locations ?? [];
}

export async function typstLspFormat(path: string, content: string): Promise<string> {
  const r = await req<{ text: string }>("/v1/typst/lsp/format", { path, content });
  return r.text ?? content;
}

export async function ptyCreate(cwd: string | undefined, cols: number, rows: number): Promise<number> {
  const r = await req<{ id: number }>("/v1/pty", { cwd: cwd ?? null, cols, rows });
  return r.id;
}

export async function ptyWrite(id: number, data: string): Promise<void> {
  await req(`/v1/pty/${id}/write`, { data });
}

export async function ptyKey(id: number, key: string, mods?: { ctrl?: boolean; alt?: boolean; shift?: boolean }): Promise<boolean> {
  const r = await req<{ ok: boolean }>(`/v1/pty/${id}/key`, {
    key,
    ctrl: mods?.ctrl ?? false,
    alt: mods?.alt ?? false,
    shift: mods?.shift ?? false,
  });
  return r.ok;
}

export async function ptyResize(id: number, cols: number, rows: number): Promise<void> {
  await req(`/v1/pty/${id}/resize`, { cols, rows });
}

export async function ptySnapshot(id: number, known: number): Promise<PtySnapshotDto> {
  return req(`/v1/pty/${id}/snapshot`, { known });
}

export async function ptyScroll(id: number, lines: number): Promise<void> {
  await req(`/v1/pty/${id}/scroll`, { lines });
}

export async function ptyClose(id: number): Promise<void> {
  await fetch(`${conn().base}/v1/pty/${id}/close`, {
    method: "POST",
    headers: { Authorization: conn().token ? `Bearer ${conn().token}` : "", "Content-Type": "application/json" },
    body: "{}",
  }).catch(() => {});
}

export async function renderMarkdown(content: string): Promise<string> {
  const r = await req<{ html: string }>("/v1/markdown/render", { content });
  return r.html;
}

export async function authorizePath(path: string): Promise<void> {
  await req("/v1/auth/authorize", { path }).catch(() => {});
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  try {
    const r = await req<{ path?: string | null }>("/v1/dialogs/folder", { title: "Open Workspace Folder" });
    if (r && typeof r === "object" && Object.prototype.hasOwnProperty.call(r, "path")) {
      return typeof r.path === "string" && r.path.trim() ? r.path : null;
    }
  } catch { /* native dialog unavailable; fall back to manual entry */ }
  const v = await promptDialog({ title: 'Workspace folder path (host)', defaultValue: '' });
  return v && v.trim() ? v.trim() : null;
}

export async function pickSaveFile(defaultName: string, _filters?: { name: string; extensions: string[] }[]): Promise<string | null> {
  void _filters;
  const v = await promptDialog({ title: 'Save destination (absolute host path)', defaultValue: defaultName });
  if (!v || !v.trim()) return null;
  const p = v.trim();
  await req("/v1/auth/authorize", { path: p }).catch(() => {});
  return p;
}

export async function pickImportFile(): Promise<string | null> {
  const v = await promptDialog({ title: 'Import source file (absolute host path, .docx/.odt/.epub/.html)', defaultValue: '' });
  if (!v || !v.trim()) return null;
  const p = v.trim();
  await req("/v1/auth/authorize", { path: p }).catch(() => {});
  return p;
}

export async function selectBackendPath(kind: "folder" | "save" | "file", name?: string): Promise<string | null> {
  if (kind === "folder") return pickWorkspaceFolder();
  if (kind === "save") return pickSaveFile(name ?? "Untitled.md");
  const v = await promptDialog({ title: "Open file (absolute host path)", defaultValue: "" });
  if (!v || !v.trim()) return null;
  const p = v.trim();
  await req("/v1/auth/authorize", { path: p }).catch(() => {});
  return p;
}

export async function exportHtmlFile(path: string, html: string): Promise<void> {
  await req("/v1/export/html", { path, html });
}

export async function pandocStatus(): Promise<{ available: boolean; version: string | null }> {
  return get("/v1/pandoc/status");
}

export async function pandocImport(inputPath: string, from: string): Promise<{ markdown: string; imagesInlined: number }> {
  const r = await req<{ markdown: string; imagesInlined?: number; images_inlined?: number }>("/v1/pandoc/import", {
    inputPath,
    from,
  });
  return { markdown: r.markdown, imagesInlined: r.imagesInlined ?? r.images_inlined ?? 0 };
}

export async function openExternalUrl(url: string): Promise<void> {
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function readDocumentImage(id: string, source: string): Promise<string | null> {
  const r = await req<{ dataUrl?: string; data_url?: string } | null>("/v1/images/read", { id, source });
  return r?.dataUrl ?? r?.data_url ?? null;
}

export async function getPendingFiles(): Promise<string[]> {
  try {
    return await get<string[]>("/v1/os/pending-files");
  } catch {
    return [];
  }
}

export function onOpenFiles(cb: (paths: string[]) => void): Promise<() => void> {
  let stop = false;
  (async () => {
    while (!stop) {
      try {
        const files = await getPendingFiles();
        if (files.length) cb(files);
      } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 2000));
    }
  })();
  return Promise.resolve(() => {
    stop = true;
  });
}
