import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from 'lucide-solid';
import { listWorkspaceFiles, readProject, saveProject } from '../api';
import type { ProjectDescriptorDto } from '../api-http';
import '../project-properties.css';

export interface ProjectPropertiesModalProps {
  open: boolean;
  root: string | null; // project folder path when open
  onClose: () => void;
  onSaved?: (root: string) => void;
  onToast?: (kind: 'ok' | 'error' | 'info', msg: string) => void;
}

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface WorkspaceRelFile {
  name: string;
  rel: string;
  ext: string;
}

const MD_EXTS = new Set(['md', 'markdown', 'mdown', 'mkdn', 'mdwn', 'mdtxt', 'mdtext']);
const BIB_EXTS = new Set(['bib', 'yml', 'yaml', 'json']);

export type NormalizeProjectPathResult = { ok: true; value: string } | { ok: false; error: string };

function toSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

function errorMessage(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) {
    const msg = (e as { message: unknown }).message;
    if (msg !== undefined && msg !== null) return String(msg);
  }
  try {
    const raw = JSON.stringify(e);
    return raw ?? String(e);
  } catch {
    return String(e);
  }
}

function basenameOf(p: string): string {
  const norm = toSlashes(p).replace(/\/+$/, '');
  const parts = norm.split('/');
  return parts[parts.length - 1] ?? '';
}

function folderBasename(root: string | null): string {
  if (!root) return '';
  const trimmed = toSlashes(root.trim()).replace(/\/+$/, '');
  const parts = trimmed.split('/');
  return parts[parts.length - 1] ?? '';
}

function displayPath(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  let p = toSlashes(raw.trim());
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

function cleanRelPath(p: string): string | null {
  const out: string[] = [];
  for (const part of toSlashes(p).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') return null;
    out.push(part);
  }
  return out.length > 0 ? out.join('/') : null;
}

function extOf(rel: string): string {
  const base = basenameOf(rel).toLowerCase();
  const idx = base.lastIndexOf('.');
  return idx >= 0 ? base.slice(idx + 1) : '';
}

function isNoteExt(ext: string): boolean {
  return ext === 'typ' || ext === 'txt' || MD_EXTS.has(ext);
}

function isBibExt(ext: string): boolean {
  return BIB_EXTS.has(ext);
}

function compareFiles(a: WorkspaceRelFile, b: WorkspaceRelFile): number {
  return a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' });
}

function rankMain(f: WorkspaceRelFile): number {
  if (f.ext === 'typ') return 0;
  if (MD_EXTS.has(f.ext)) return 1;
  return 2;
}

function chapterRank(f: WorkspaceRelFile): number {
  if (f.ext === 'md') return 0;
  if (f.ext === 'markdown') return 1;
  if (f.ext === 'typ') return 2;
  return 3;
}

function fileLabel(rel: string): string {
  const base = basenameOf(rel);
  return base && base !== rel ? `${base} — ${rel}` : rel;
}

function cleanLoadedList(list: string[] | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list ?? []) {
    if (typeof raw !== 'string') continue;
    const p = displayPath(raw);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

/**
 * Convert an absolute or relative workspace-file path returned by the backend
 * into a project-relative path with forward slashes. Returns null when the
 * path cannot be resolved inside the project root.
 */
export function relativizeProjectFile(root: string, filePath: string): string | null {
  const rawRoot = (root ?? '').trim();
  const rawPath = (filePath ?? '').trim();
  if (!rawPath) return null;
  const p = toSlashes(rawPath);
  const rawNoSlash = toSlashes(rawRoot).replace(/\/+$/, '');
  const r = rawNoSlash || (rawRoot.startsWith('/') ? '/' : '');
  const isAbsolute = p.startsWith('/') || /^[A-Za-z]:\//.test(p);
  if (!isAbsolute) {
    return cleanRelPath(p);
  }
  if (!r) return null;
  if (r === '/') {
    return cleanRelPath(p.replace(/^\/+/, ''));
  }
  const windowsRoot = rawRoot.includes('\\') || /^[A-Za-z]:/.test(rawRoot);
  let rest: string | null = null;
  if (p.startsWith(r + '/')) {
    rest = p.slice(r.length + 1);
  } else if (windowsRoot && p.toLowerCase().startsWith(r.toLowerCase() + '/')) {
    rest = p.slice(r.length + 1);
  }
  if (rest === null) return null;
  return cleanRelPath(rest);
}

/**
 * Normalize a path typed into the modal: forward slashes, strip a leading
 * project root when the user pasted an absolute path inside the project,
 * reject `..` components and absolute paths outside the project.
 */
export function normalizeProjectRelPath(root: string | null, raw: string): NormalizeProjectPathResult {
  const original = (raw ?? '').trim();
  if (!original) return { ok: true, value: '' };
  if (original.includes('\0')) {
    return { ok: false, error: 'Path contains an invalid character' };
  }
  let p = toSlashes(original);
  const rawRoot = (root ?? '').trim();
  const rawNoSlash = toSlashes(rawRoot).replace(/\/+$/, '');
  const r = rawNoSlash || (rawRoot.startsWith('/') ? '/' : '');
  if (r) {
    if (r === '/') {
      if (p.startsWith('/')) p = p.replace(/^\/+/, '');
    } else {
      const caseInsensitive = rawRoot.includes('\\') || /^[A-Za-z]:/.test(rawRoot);
      const pCmp = caseInsensitive ? p.toLowerCase() : p;
      const rCmp = caseInsensitive ? r.toLowerCase() : r;
      if (pCmp === rCmp) {
        return { ok: false, error: 'Path must point to a file inside the project folder' };
      }
      if (pCmp.startsWith(rCmp + '/')) {
        p = p.slice(r.length + 1);
      }
    }
  }
  if (p.startsWith('/') || /^[A-Za-z]:(\/|$)/.test(p)) {
    return { ok: false, error: 'Absolute paths outside the project folder are not allowed; use a path relative to the project folder' };
  }
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      return { ok: false, error: 'Path cannot contain ".." components' };
    }
    out.push(part);
  }
  if (out.length === 0) {
    return { ok: false, error: 'Path must point to a file inside the project folder' };
  }
  return { ok: true, value: out.join('/') };
}

export function ProjectPropertiesModal(props: ProjectPropertiesModalProps) {
  const [status, setStatus] = createSignal<LoadStatus>('idle');
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [filesWarning, setFilesWarning] = createSignal<string | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = createSignal<WorkspaceRelFile[]>([]);

  const [title, setTitle] = createSignal('');
  const [main, setMain] = createSignal('');
  const [order, setOrder] = createSignal<string[]>([]);
  const [csl, setCsl] = createSignal('');
  const [template, setTemplate] = createSignal('');
  const [pdfEngine, setPdfEngine] = createSignal('');
  const [bibliography, setBibliography] = createSignal<string[]>([]);

  const [orderPick, setOrderPick] = createSignal('');
  const [bibPick, setBibPick] = createSignal('');

  const [saving, setSaving] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);
  const [titleError, setTitleError] = createSignal(false);

  let titleInput: HTMLInputElement | undefined;
  let loadSeq = 0;
  let sessionSeq = 0;

  const loading = () => status() === 'loading' || (props.open && status() === 'idle');

  const mainOptions = createMemo<WorkspaceRelFile[]>(() => {
    const files = workspaceFiles()
      .filter((f) => isNoteExt(f.ext))
      .slice()
      .sort((a, b) => rankMain(a) - rankMain(b) || compareFiles(a, b));
    const cur = main().trim();
    if (cur && !files.some((f) => f.rel === cur)) {
      files.unshift({ name: basenameOf(cur) || cur, rel: cur, ext: extOf(cur) });
    }
    return files;
  });

  const orderCandidates = createMemo<WorkspaceRelFile[]>(() => {
    const chosen = new Set(order());
    return workspaceFiles()
      .filter((f) => isNoteExt(f.ext) && !chosen.has(f.rel))
      .slice()
      .sort((a, b) => chapterRank(a) - chapterRank(b) || compareFiles(a, b));
  });

  const bibCandidates = createMemo<WorkspaceRelFile[]>(() => {
    const chosen = new Set(bibliography());
    return workspaceFiles()
      .filter((f) => isBibExt(f.ext) && !chosen.has(f.rel))
      .slice()
      .sort(compareFiles);
  });

  function applyDescriptor(root: string | null, desc: ProjectDescriptorDto | null) {
    const descTitle = desc && typeof desc.title === 'string' ? desc.title : '';
    setTitle(descTitle.trim() ? descTitle : folderBasename(root));
    setMain(displayPath(desc?.main));
    setOrder(cleanLoadedList(desc?.order));
    setCsl(desc?.csl ?? '');
    setTemplate(desc?.template ?? '');
    setPdfEngine(desc?.pdfEngine ?? '');
    setBibliography(cleanLoadedList(desc?.bibliography));
  }

  async function load(root: string | null) {
    const token = ++loadSeq;
    setSaving(false);
    setFormError(null);
    setTitleError(false);
    setFilesWarning(null);
    setWorkspaceFiles([]);
    setOrderPick('');
    setBibPick('');
    if (!root) {
      applyDescriptor(null, null);
      setLoadError('No project folder selected.');
      setStatus('error');
      return;
    }
    setLoadError(null);
    setStatus('loading');
    try {
      const [projectRes, filesRes] = await Promise.allSettled([readProject(root), listWorkspaceFiles(root)]);
      if (token !== loadSeq) return;

      let files: WorkspaceRelFile[] = [];
      if (filesRes.status === 'fulfilled') {
        const seen = new Set<string>();
        for (const f of filesRes.value?.files ?? []) {
          const rel = relativizeProjectFile(root, f?.path ?? '');
          if (!rel || seen.has(rel)) continue;
          seen.add(rel);
          const name = (f?.name ?? '').trim() || basenameOf(rel);
          files.push({ name, rel, ext: extOf(rel) });
        }
      } else {
        setFilesWarning(`Could not load workspace files: ${errorMessage(filesRes.reason)}. Manual path entry is still available.`);
      }
      setWorkspaceFiles(files);

      if (projectRes.status === 'rejected') {
        applyDescriptor(root, null);
        setLoadError(errorMessage(projectRes.reason));
        setStatus('error');
        return;
      }
      applyDescriptor(root, projectRes.value);
      setStatus('ready');
    } catch (e) {
      if (token !== loadSeq) return;
      applyDescriptor(root, null);
      setLoadError(errorMessage(e));
      setStatus('error');
    }
  }

  createEffect(() => {
    const open = props.open;
    const root = props.root;
    if (!open) {
      loadSeq++;
      sessionSeq++;
      setStatus('idle');
      setLoadError(null);
      setFilesWarning(null);
      setFormError(null);
      setTitleError(false);
      setSaving(false);
      setWorkspaceFiles([]);
      setOrderPick('');
      setBibPick('');
      return;
    }
    sessionSeq++;
    void load(root);
  });

  createEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        if (status() === 'ready' && !saving()) void handleSave();
      }
    };
    window.addEventListener('keydown', onKey, true);
    onCleanup(() => window.removeEventListener('keydown', onKey, true));
  });

  function clearFormError() {
    if (formError()) setFormError(null);
  }

  function addOrderChapter() {
    const pick = orderPick();
    if (!pick) return;
    if (!orderCandidates().some((f) => f.rel === pick)) {
      setOrderPick('');
      return;
    }
    if (order().includes(pick)) {
      setOrderPick('');
      return;
    }
    setOrder((prev) => [...prev, pick]);
    setOrderPick('');
    clearFormError();
  }

  function removeOrderAt(index: number) {
    setOrder((prev) => prev.filter((_, i) => i !== index));
    clearFormError();
  }

  function moveOrder(index: number, delta: number) {
    setOrder((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
    clearFormError();
  }

  function clearOrder() {
    setOrder([]);
    clearFormError();
  }

  function addBibFile() {
    const pick = bibPick();
    if (!pick) return;
    if (!bibCandidates().some((f) => f.rel === pick)) {
      setBibPick('');
      return;
    }
    if (bibliography().includes(pick)) {
      setBibPick('');
      return;
    }
    setBibliography((prev) => [...prev, pick]);
    setBibPick('');
    clearFormError();
  }

  function removeBibAt(index: number) {
    setBibliography((prev) => prev.filter((_, i) => i !== index));
    clearFormError();
  }

  async function handleSave() {
    if (saving()) return;
    const root = props.root;
    if (!root) {
      const msg = 'No project folder selected.';
      setFormError(msg);
      props.onToast?.('error', msg);
      return;
    }
    if (loading() || status() !== 'ready') return;

    const trimmedTitle = title().trim();
    if (!trimmedTitle) {
      const msg = 'Title is required.';
      setTitleError(true);
      setFormError(msg);
      props.onToast?.('error', msg);
      titleInput?.focus();
      return;
    }
    setTitleError(false);
    setFormError(null);

    const fail = (msg: string) => {
      setFormError(msg);
      props.onToast?.('error', msg);
    };

    let mainPath: string | undefined;
    const mainRaw = main().trim();
    if (mainRaw) {
      const r = normalizeProjectRelPath(root, mainRaw);
      if (!r.ok) {
        fail(`Invalid main file path "${mainRaw}": ${r.error}.`);
        return;
      }
      if (r.value) mainPath = r.value;
    }

    const orderRaw = order();
    const orderPaths: string[] = [];
    for (const raw of orderRaw) {
      if (!raw.trim()) continue;
      const r = normalizeProjectRelPath(root, raw);
      if (!r.ok) {
        fail(`Invalid chapter path "${raw}": ${r.error}.`);
        return;
      }
      if (r.value && !orderPaths.includes(r.value)) orderPaths.push(r.value);
    }

    const bibRaw = bibliography();
    const bibPaths: string[] = [];
    for (const raw of bibRaw) {
      if (!raw.trim()) continue;
      const r = normalizeProjectRelPath(root, raw);
      if (!r.ok) {
        fail(`Invalid bibliography path "${raw}": ${r.error}.`);
        return;
      }
      if (r.value && !bibPaths.includes(r.value)) bibPaths.push(r.value);
    }

    const cslVal = csl().trim();
    const templateVal = template().trim();
    const pdfEngineVal = pdfEngine().trim();

    const descriptor: ProjectDescriptorDto = { title: trimmedTitle };
    if (mainPath) descriptor.main = mainPath;
    if (orderPaths.length > 0) descriptor.order = orderPaths;
    if (cslVal) descriptor.csl = cslVal;
    if (templateVal) descriptor.template = templateVal;
    if (pdfEngineVal) descriptor.pdfEngine = pdfEngineVal;
    if (bibPaths.length > 0) descriptor.bibliography = bibPaths;

    const session = sessionSeq;
    setSaving(true);
    try {
      await saveProject(root, descriptor);
      props.onSaved?.(root);
      props.onToast?.('ok', `Project properties saved for "${trimmedTitle}".`);
      if (session === sessionSeq) props.onClose();
    } catch (e) {
      const msg = `Could not save project properties: ${errorMessage(e)}`;
      setFormError(msg);
      props.onToast?.('error', msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Show when={props.open}>
      <div
        class="l-modal-backdrop l-project-props-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="l-project-props-title"
        onClick={props.onClose}
      >
        <div class="l-modal l-project-props-dialog" onClick={(e) => e.stopPropagation()}>
          <div class="l-modal-header l-project-props-header">
            <div class="l-project-props-heading">
              <span id="l-project-props-title" class="l-project-props-title">Project properties</span>
              <Show when={props.root}>
                <span class="l-project-props-root" title={props.root ?? ''}>{props.root}</span>
              </Show>
            </div>
            <button type="button" class="l-btn l-project-props-close" onClick={props.onClose}>
              Close
            </button>
          </div>

          <div class="l-modal-body l-project-props-body">
            <Show when={loading()}>
              <div class="l-project-props-state" role="status" aria-live="polite">
                <div class="l-project-props-spinner" aria-hidden="true"></div>
                <span>Loading project properties…</span>
              </div>
            </Show>

            <Show when={!loading() && status() === 'error'}>
              <div class="l-project-props-error" role="alert">
                <div class="l-project-props-error-title">Could not load project properties</div>
                <div class="l-project-props-error-msg">{loadError() ?? 'Unknown error'}</div>
                <Show when={props.root}>
                  <div class="l-project-props-error-actions">
                    <button type="button" class="l-btn" onClick={() => void load(props.root)}>
                      <RotateCcw size={13} /> Retry
                    </button>
                  </div>
                </Show>
              </div>
            </Show>

            <Show when={status() === 'ready'}>
              <Show when={filesWarning()}>
                <div class="l-project-props-warning" role="status">{filesWarning()}</div>
              </Show>

              <Show when={formError()}>
                <div class="l-project-props-error l-project-props-form-error" role="alert">{formError()}</div>
              </Show>

              <div class="l-project-props-field">
                <div class="l-project-props-label-row">
                  <label class="l-project-props-label" for="lpp-title">Title</label>
                  <span class="l-project-props-required" aria-hidden="true">*</span>
                </div>
                <input
                  ref={titleInput}
                  id="lpp-title"
                  class={`l-input l-project-props-control${titleError() ? ' l-project-props-invalid' : ''}`}
                  type="text"
                  placeholder="Publication title"
                  value={title()}
                  disabled={saving()}
                  aria-invalid={titleError() ? 'true' : undefined}
                  onInput={(e) => {
                    setTitle(e.currentTarget.value);
                    if (titleError()) setTitleError(false);
                    clearFormError();
                  }}
                />
                <Show when={titleError()}>
                  <span class="l-project-props-field-error" role="alert">Title is required.</span>
                </Show>
              </div>

              <div class="l-project-props-field">
                <div class="l-project-props-label-row">
                  <label class="l-project-props-label" for="lpp-main-select">Main file</label>
                  <span class="l-project-props-badge">Typst</span>
                </div>
                <select
                  id="lpp-main-select"
                  class="l-select l-project-props-control"
                  value={main().trim()}
                  disabled={saving()}
                  onChange={(e) => {
                    setMain(e.currentTarget.value);
                    clearFormError();
                  }}
                >
                  <option value="">(none)</option>
                  <For each={mainOptions()}>{(f) => <option value={f.rel}>{fileLabel(f.rel)}</option>}</For>
                </select>
                <input
                  class="l-input l-project-props-control"
                  type="text"
                  aria-label="Main file relative path"
                  placeholder="Or enter a relative path, e.g. main.typ"
                  value={main()}
                  disabled={saving()}
                  onInput={(e) => {
                    setMain(e.currentTarget.value);
                    clearFormError();
                  }}
                />
                <span class="l-project-props-hint">
                  Entry point for Typst projects. Paths are relative to the project folder; forward slashes are preferred.
                </span>
              </div>

              <div class="l-project-props-field">
                <div class="l-project-props-label-row">
                  <span id="lpp-order-label" class="l-project-props-label">Ordered chapters</span>
                  <Show when={order().length > 0}>
                    <span class="l-project-props-count">{order().length}</span>
                  </Show>
                  <Show when={order().length > 0}>
                    <button type="button" class="l-project-props-link-btn" disabled={saving()} onClick={clearOrder}>
                      Clear all
                    </button>
                  </Show>
                </div>
                <div class="l-project-props-add-row">
                  <select
                    class="l-select l-project-props-grow"
                    aria-labelledby="lpp-order-label"
                    value={orderPick()}
                    disabled={saving() || orderCandidates().length === 0}
                    onChange={(e) => setOrderPick(e.currentTarget.value)}
                  >
                    <option value="">
                      {orderCandidates().length > 0
                        ? 'Choose a workspace file…'
                        : workspaceFiles().some((f) => isNoteExt(f.ext))
                          ? 'All workspace notes added'
                          : 'No workspace notes available'}
                    </option>
                    <For each={orderCandidates()}>{(f) => <option value={f.rel}>{fileLabel(f.rel)}</option>}</For>
                  </select>
                  <button
                    type="button"
                    class="l-btn"
                    title="Add chapter"
                    disabled={saving() || !orderPick() || !orderCandidates().some((f) => f.rel === orderPick())}
                    onClick={addOrderChapter}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
                <Show
                  when={order().length > 0}
                  fallback={
                    <div class="l-project-props-empty">
                      No explicit order — chapters will be discovered from the project folder.
                    </div>
                  }
                >
                  <ul class="l-project-props-list" aria-label="Ordered chapters">
                    <For each={order()}>
                      {(path, i) => {
                        const name = basenameOf(path) || path;
                        return (
                          <li class="l-project-props-item">
                            <div class="l-project-props-item-text">
                              <span class="l-project-props-item-name">{name}</span>
                              <Show when={name !== path}>
                                <span class="l-project-props-item-path">{path}</span>
                              </Show>
                            </div>
                            <div class="l-project-props-item-actions">
                              <button
                                type="button"
                                class="l-icon-btn l-project-props-icon-btn"
                                title="Move up"
                                aria-label={`Move ${path} up`}
                                disabled={saving() || i() === 0}
                                onClick={() => moveOrder(i(), -1)}
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                class="l-icon-btn l-project-props-icon-btn"
                                title="Move down"
                                aria-label={`Move ${path} down`}
                                disabled={saving() || i() === order().length - 1}
                                onClick={() => moveOrder(i(), 1)}
                              >
                                <ArrowDown size={13} />
                              </button>
                              <button
                                type="button"
                                class="l-icon-btn l-project-props-icon-btn"
                                title="Remove"
                                aria-label={`Remove ${path}`}
                                disabled={saving()}
                                onClick={() => removeOrderAt(i())}
                              >
                                <X size={13} />
                              </button>
                            </div>
                          </li>
                        );
                      }}
                    </For>
                  </ul>
                </Show>
                <span class="l-project-props-hint">
                  Optional explicit chapter order. Leave empty to fall back to automatic chapter discovery.
                </span>
              </div>

              <div class="l-project-props-field">
                <label class="l-project-props-label" for="lpp-csl">CSL style</label>
                <input
                  id="lpp-csl"
                  class="l-input l-project-props-control"
                  type="text"
                  placeholder="apa"
                  value={csl()}
                  disabled={saving()}
                  onInput={(e) => {
                    setCsl(e.currentTarget.value);
                    clearFormError();
                  }}
                />
                <span class="l-project-props-hint">Style name (e.g. apa), style id, or path to a .csl file.</span>
              </div>

              <div class="l-project-props-field">
                <label class="l-project-props-label" for="lpp-template">Template</label>
                <input
                  id="lpp-template"
                  class="l-input l-project-props-control"
                  type="text"
                  placeholder="Relative path or template name"
                  value={template()}
                  disabled={saving()}
                  onInput={(e) => {
                    setTemplate(e.currentTarget.value);
                    clearFormError();
                  }}
                />
                <span class="l-project-props-hint">Template as a relative path or template identifier.</span>
              </div>

              <div class="l-project-props-field">
                <label class="l-project-props-label" for="lpp-pdf-engine">PDF engine</label>
                <input
                  id="lpp-pdf-engine"
                  class="l-input l-project-props-control"
                  type="text"
                  placeholder="pdflatex / xelatex / tectonic"
                  value={pdfEngine()}
                  disabled={saving()}
                  onInput={(e) => {
                    setPdfEngine(e.currentTarget.value);
                    clearFormError();
                  }}
                />
                <span class="l-project-props-hint">Optional PDF engine override for exports.</span>
              </div>

              <div class="l-project-props-field">
                <div class="l-project-props-label-row">
                  <span id="lpp-bib-label" class="l-project-props-label">Bibliography</span>
                  <Show when={bibliography().length > 0}>
                    <span class="l-project-props-count">{bibliography().length}</span>
                  </Show>
                </div>
                <div class="l-project-props-add-row">
                  <select
                    class="l-select l-project-props-grow"
                    aria-labelledby="lpp-bib-label"
                    value={bibPick()}
                    disabled={saving() || bibCandidates().length === 0}
                    onChange={(e) => setBibPick(e.currentTarget.value)}
                  >
                    <option value="">
                      {bibCandidates().length > 0
                        ? 'Choose a bibliography file…'
                        : workspaceFiles().some((f) => isBibExt(f.ext))
                          ? 'All bibliography files added'
                          : 'No bibliography files available'}
                    </option>
                    <For each={bibCandidates()}>{(f) => <option value={f.rel}>{fileLabel(f.rel)}</option>}</For>
                  </select>
                  <button
                    type="button"
                    class="l-btn"
                    title="Add bibliography file"
                    disabled={saving() || !bibPick() || !bibCandidates().some((f) => f.rel === bibPick())}
                    onClick={addBibFile}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
                <Show
                  when={bibliography().length > 0}
                  fallback={<div class="l-project-props-empty">No bibliography files selected.</div>}
                >
                  <ul class="l-project-props-list" aria-label="Bibliography files">
                    <For each={bibliography()}>
                      {(path, i) => {
                        const name = basenameOf(path) || path;
                        return (
                          <li class="l-project-props-item">
                            <div class="l-project-props-item-text">
                              <span class="l-project-props-item-name">{name}</span>
                              <Show when={name !== path}>
                                <span class="l-project-props-item-path">{path}</span>
                              </Show>
                            </div>
                            <div class="l-project-props-item-actions">
                              <button
                                type="button"
                                class="l-icon-btn l-project-props-icon-btn"
                                title="Remove"
                                aria-label={`Remove ${path}`}
                                disabled={saving()}
                                onClick={() => removeBibAt(i())}
                              >
                                <X size={13} />
                              </button>
                            </div>
                          </li>
                        );
                      }}
                    </For>
                  </ul>
                </Show>
                <span class="l-project-props-hint">
                  Bibliography sources from .bib, .yml, .yaml, or .json files in the workspace.
                </span>
              </div>
            </Show>
          </div>

          <div class="l-project-props-footer">
            <Show when={status() === 'ready'}>
              <span class="l-project-props-shortcut">Esc to close · Ctrl/⌘+Enter to save</span>
            </Show>
            <div class="l-project-props-footer-actions">
              <button type="button" class="l-btn" onClick={props.onClose}>
                {status() === 'error' ? 'Close' : 'Cancel'}
              </button>
              <Show when={status() === 'ready'}>
                <Show when={saving()}>
                  <span class="l-project-props-saving" role="status">Saving…</span>
                </Show>
                <button type="button" class="l-btn primary" disabled={saving()} aria-busy={saving() ? 'true' : undefined} onClick={() => void handleSave()}>
                  Save
                </button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}

export default ProjectPropertiesModal;
