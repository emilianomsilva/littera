import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { BookMarked, Files, Link2, ListOrdered, Paperclip, Share2, Sparkles } from 'lucide-solid';
import type { DocFile, DocKind, FileEntry, WorkspaceFolder } from '../data';
import { formatCitations, getWorkspaceGraph, listWorkspace, searchWorkspaceRich, type FormattedCitationDto, type GraphDto, type RichSearchMatch } from '../api';
import type { ThemeTokens } from '../themes';
import { t } from '../i18n';

export type RightSidebarTab = 'toc' | 'references' | 'relatedFiles' | 'attachments' | 'graph';

interface RightSidebarProps {
  tab: RightSidebarTab;
  onTabChange: (t: RightSidebarTab) => void;
  activeDoc: DocFile | null;
  workspaces: WorkspaceFolder[];
  cslStyle: string;
  onGotoLine: (line: number) => void;
  onOpenFile: (path: string, name: string, kind: DocKind) => void;
  onInsertSnippet: (snippet: string) => void;
  onOpenDoi: () => void;
  theme: ThemeTokens;
}

function kindForName(name: string): DocKind {
  const lower = name.toLowerCase();
  if (lower.endsWith('.typ')) return 'typst';
  if (lower.endsWith('.bib')) return 'bib';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (/\.(md|markdown|mdown|mkdn|mdwn|mdtxt|mdtext)$/.test(lower)) return 'markdown';
  return 'plain';
}

export default function RightSidebar(props: RightSidebarProps) {
  const [relatedHits, setRelatedHits] = createSignal<RichSearchMatch[]>([]);
  const [otherFiles, setOtherFiles] = createSignal<FileEntry[]>([]);
  const [graph, setGraph] = createSignal<GraphDto | null>(null);
  const [graphMode, setGraphMode] = createSignal<'local' | 'full'>('local');
  const [citations, setCitations] = createSignal<FormattedCitationDto[]>([]);
  const [citationsTruncated, setCitationsTruncated] = createSignal(false);

  const docIdentity = createMemo(
    () => {
      const d = props.activeDoc;
      return d ? { id: d.id, path: d.path, name: d.name, kind: d.kind } : null;
    },
    undefined,
    { equals: (a, b) => a?.id === b?.id && a?.path === b?.path && a?.name === b?.name && a?.kind === b?.kind },
  );

  interface HeadingItem {
    level: number;
    title: string;
    line: number;
  }

  const computeHeadings = (kind: DocKind, content: string): HeadingItem[] => {
    const lines = content.split('\n');
    const out: HeadingItem[] = [];
    if (kind === 'typst') {
      let inBlock = false;
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (/^\s*```/.test(ln)) {
          inBlock = !inBlock;
          continue;
        }
        if (inBlock) continue;
        const m = ln.match(/^(=+)\s+(.+)$/);
        if (m) out.push({ level: Math.min(6, m[1].length), title: m[2].trim(), line: i + 1 });
      }
      return out;
    }
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (/^\s*(```|~~~)/.test(ln)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = ln.match(/^(#{1,6})\s+(.+)$/);
      if (m) out.push({ level: m[1].length, title: m[2].trim(), line: i + 1 });
    }
    return out;
  };

  // Debounce TOC extraction while typing; document switches update immediately.
  const [headings, setHeadings] = createSignal<HeadingItem[]>([]);
  let tocTimer: number | undefined;
  let lastTocDocId = '';
  createEffect(() => {
    const doc = props.activeDoc;
    const tab = props.tab;
    window.clearTimeout(tocTimer);
    if (tab !== 'toc' || !doc) {
      lastTocDocId = '';
      setHeadings([]);
      return;
    }
    const id = doc.id;
    const kind = doc.kind;
    const content = doc.content;
    if (id !== lastTocDocId) {
      lastTocDocId = id;
      setHeadings(computeHeadings(kind, content));
      return;
    }
    tocTimer = window.setTimeout(() => {
      const current = props.activeDoc;
      if (!current || current.id !== id || props.tab !== 'toc') return;
      setHeadings(computeHeadings(kind, content));
    }, 180);
  });
  onCleanup(() => window.clearTimeout(tocTimer));

  const citedKeys = createMemo<string[]>(() => {
    if (props.tab !== 'references') return [];
    const text = props.activeDoc?.content ?? '';
    const seen = new Set<string>();
    const re = /@([a-zA-Z0-9_:\-.]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      seen.add(m[1]);
    }
    return Array.from(seen);
  });

  const activeStem = createMemo(() => (props.activeDoc?.name ?? '').replace(/\.[^.]+$/, ''));

  const isLinkedHit = (m: RichSearchMatch, stem: string) =>
    stem !== '' && m.lineText.toLowerCase().includes(`[[${stem.toLowerCase()}`);

  const linkedHits = createMemo(() => {
    const stem = activeStem();
    return relatedHits().filter((m) => isLinkedHit(m, stem));
  });
  const unlinkedHits = createMemo(() => {
    const stem = activeStem();
    return relatedHits().filter((m) => !isLinkedHit(m, stem));
  });

  const isWithinWs = (wsPath: string, filePath: string) =>
    filePath === wsPath || filePath.startsWith(wsPath + '/') || filePath.startsWith(wsPath + '\\');

  // Formatted bibliography for the active document's [@keys].
  createEffect(() => {
    const doc = docIdentity();
    const keys = citedKeys();
    if (!doc || props.tab !== 'references' || keys.length === 0) {
      setCitations([]);
      return;
    }
    const ws = props.workspaces.find((w) => isWithinWs(w.path, doc.path)) ?? props.workspaces[0];
    if (!ws) {
      setCitations([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await formatCitations(ws.path, keys, props.cslStyle);
        if (!cancelled) {
          setCitations(res.citations);
          setCitationsTruncated(res.truncated);
        }
      } catch {
        if (!cancelled) setCitations([]);
      }
    })();
    return () => { cancelled = true; };
  });

  createEffect(() => {
    const doc = docIdentity();
    const tab = props.tab;
    const wss = props.workspaces;
    if (!doc || tab !== 'relatedFiles' || wss.length === 0) {
      setRelatedHits([]);
      return;
    }
    const stem = doc.name.replace(/\.[^.]+$/, '');
    if (!stem) {
      setRelatedHits([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const hits: RichSearchMatch[] = [];
      for (const ws of wss) {
        try {
          const res = await searchWorkspaceRich({ root: ws.path, query: stem });
          for (const m of res.matches) {
            if (m.path !== doc.path) hits.push(m);
          }
        } catch { /* ignore */ }
      }
      if (!cancelled) setRelatedHits(hits.slice(0, 120));
    })();
    return () => { cancelled = true; };
  });

  createEffect(() => {
    const doc = docIdentity();
    const tab = props.tab;
    const wss = props.workspaces;
    if (!doc || tab !== 'attachments' || wss.length === 0) {
      setOtherFiles([]);
      return;
    }
    const ws = wss.find((w) => isWithinWs(w.path, doc.path)) ?? wss[0];
    if (!ws) {
      setOtherFiles([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const entries = await listWorkspace(ws.path);
        const others = entries.filter((e) => {
          if (e.is_dir || e.isDir) return false;
          const ext = (e.extension ?? '').toLowerCase();
          return !['md', 'markdown', 'mdown', 'mkdn', 'txt'].includes(ext);
        });
        if (!cancelled) setOtherFiles(others.slice(0, 80));
      } catch {
        if (!cancelled) setOtherFiles([]);
      }
    })();
    return () => { cancelled = true; };
  });

  // Workspace link graph (merged across open workspaces).
  createEffect(() => {
    const tab = props.tab;
    const wss = props.workspaces;
    if (tab !== 'graph' || wss.length === 0) {
      setGraph(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const parts = await Promise.all(wss.map((ws) => getWorkspaceGraph(ws.path).catch(() => null)));
        const nodes = new Map<string, { path: string; name: string; title: string; tags: string[] }>();
        const links = new Map<string, { source: string; target: string }>();
        let truncated = false;
        let scanned = 0;
        for (const g of parts) {
          if (!g) continue;
          scanned += g.filesScanned;
          truncated = truncated || g.truncated;
          for (const n of g.nodes) {
            if (!nodes.has(n.path)) nodes.set(n.path, n);
          }
          for (const l of g.links) {
            const k = `${l.source}\x00${l.target}`;
            if (!links.has(k)) links.set(k, l);
          }
        }
        if (!cancelled) {
          setGraph({
            nodes: Array.from(nodes.values()),
            links: Array.from(links.values()),
            filesScanned: scanned,
            truncated,
          });
        }
      } catch {
        if (!cancelled) setGraph(null);
      }
    })();
    return () => { cancelled = true; };
  });

  interface PlacedNode { path: string; name: string; title: string; x: number; y: number; center: boolean }

  /** Deterministic layout: local = center + 1-hop ring; full = phyllotaxis spiral. */
  const placedGraph = createMemo((): { nodes: PlacedNode[]; links: { source: string; target: string }[]; truncated: boolean } | null => {
    const g = graph();
    if (!g) return null;
    const W = 300;
    const H = 250;
    const byPath = new Map(g.nodes.map((n) => [n.path, n]));
    if (graphMode() === 'local') {
      const centerPath = (props.activeDoc && byPath.has(props.activeDoc.path) ? props.activeDoc.path : g.nodes[0]?.path) ?? null;
      if (!centerPath) return { nodes: [], links: [], truncated: g.truncated };
      const center = byPath.get(centerPath)!;
      const adj = new Set<string>();
      for (const l of g.links) {
        if (l.source === centerPath) adj.add(l.target);
        if (l.target === centerPath) adj.add(l.source);
      }
      const ring = Array.from(adj).slice(0, 60);
      const nodes: PlacedNode[] = [{ path: center.path, name: center.name, title: center.title, x: W / 2, y: H / 2, center: true }];
      ring.forEach((p, i) => {
        const n = byPath.get(p);
        if (!n) return;
        const a = (2 * Math.PI * i) / Math.max(1, ring.length) - Math.PI / 2;
        nodes.push({ path: n.path, name: n.name, title: n.title, x: W / 2 + 100 * Math.cos(a), y: H / 2 + 88 * Math.sin(a), center: false });
      });
      const inSet = new Set(nodes.map((n) => n.path));
      return {
        nodes,
        links: g.links.filter((l) => inSet.has(l.source) && inSet.has(l.target)),
        truncated: g.truncated || adj.size > 60,
      };
    }
    const cap = g.nodes.slice(0, 150);
    const inSet = new Set(cap.map((n) => n.path));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const raw = cap.map((n, i) => {
      const a = i * 2.399963;
      const r = 16 * Math.sqrt(i);
      const x = r * Math.cos(a);
      const y = r * Math.sin(a);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      return { n, x, y };
    });
    const sx = (W - 40) / Math.max(1, maxX - minX);
    const sy = (H - 40) / Math.max(1, maxY - minY);
    const s = Math.min(sx, sy);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    return {
      nodes: raw.map(({ n, x, y }) => ({
        path: n.path,
        name: n.name,
        title: n.title,
        x: W / 2 + (x - cx) * s,
        y: H / 2 + (y - cy) * s,
        center: props.activeDoc?.path === n.path,
      })),
      links: g.links.filter((l) => inSet.has(l.source) && inSet.has(l.target)),
      truncated: g.truncated || g.nodes.length > 150,
    };
  });

  const posByPath = createMemo(() => {
    const pg = placedGraph();
    const m = new Map<string, { x: number; y: number }>();
    if (pg) for (const n of pg.nodes) m.set(n.path, { x: n.x, y: n.y });
    return m;
  });

  const tabs = createMemo<{ id: RightSidebarTab; title: string; icon: () => ReturnType<typeof ListOrdered> }[]>(() => [
    { id: 'toc', title: t('sb.toc'), icon: () => <ListOrdered size={15} /> },
    { id: 'references', title: t('sb.refs'), icon: () => <BookMarked size={15} /> },
    { id: 'relatedFiles', title: t('sb.related'), icon: () => <Files size={15} /> },
    { id: 'attachments', title: t('sb.attach'), icon: () => <Paperclip size={15} /> },
    { id: 'graph', title: t('sb.graph'), icon: () => <Share2 size={15} /> },
  ]);

  const renderHit = (m: RichSearchMatch, showLinkBtn: boolean) => (
    <div class="l-card">
      <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '6px' }}>
        <button
          type="button"
          class="l-icon-btn"
          style={{ width: 'auto', color: 'var(--accent)', 'font-weight': 600, 'font-size': '12px' }}
          onClick={() => props.onOpenFile(m.path, m.name, kindForName(m.name))}
        >
          {m.name}:{m.lineNumber}
        </button>
        <Show when={showLinkBtn}>
          <button
            type="button"
            class="rb-small"
            title="Insert [[wikilink]]"
            onClick={() => props.onInsertSnippet(`[[${m.name.replace(/\.[^.]+$/, '')}]]`)}
          >
            <Link2 size={11} /> Link
          </button>
        </Show>
      </div>
      <div style={{ color: 'var(--muted)', 'font-size': '11px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
        {m.lineText.trim()}
      </div>
    </div>
  );

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', flex: 1, 'min-height': 0, overflow: 'hidden' }}>
      <div class="l-sidebar-tabbar" role="tablist" aria-label={t('sb.tabs')}>
        <For each={tabs()}>
          {(t) => (
            <button
              type="button"
              role="tab"
              aria-selected={props.tab === t.id}
              title={t.title}
              aria-label={t.title}
              class={`l-sidebar-tab-btn ${props.tab === t.id ? 'active' : ''}`}
              onClick={() => props.onTabChange(t.id)}
            >
              {t.icon()}
            </button>
          )}
        </For>
      </div>

      <div class="l-sidebar-body">
        <Show when={props.tab === 'toc'}>
          <h1><span>{t('sb.toc')}</span><span style={{ 'font-size': '11px', color: 'var(--muted)' }}>{headings().length}</span></h1>
          <Show when={headings().length > 0} fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('sb.tocEmpty')}</div>}>
            <For each={headings()}>
              {(h) => (
                <button
                  type="button"
                  class="tree-row"
                  style={{ 'padding-left': `${6 + (h.level - 1) * 12}px` }}
                  onClick={() => props.onGotoLine(h.line)}
                  title={`Jump to line ${h.line}`}
                >
                  <span class="tree-label">{h.title}</span>
                </button>
              )}
            </For>
          </Show>
        </Show>

        <Show when={props.tab === 'references'}>
          <h1>
            <span>{t('sb.refs')} ({citedKeys().length})</span>
            <button type="button" class="l-icon-btn" title="Lookup DOI -> BibTeX" onClick={props.onOpenDoi}>
              <Sparkles size={14} color={props.theme.accent} />
            </button>
          </h1>
          <Show
            when={citedKeys().length > 0}
            fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('sb.refEmpty')}</div>}
          >
            <Show when={citations().length > 0} fallback={
              <div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('sb.refNoLib')}</div>
            }>
              <For each={citations()}>
                {(c) => (
                  <div class="l-card">
                    <strong style={{ color: 'var(--strong)' }}>@{c.key}</strong>
                    <span style={{ 'font-size': '11.5px', color: c.missing ? 'var(--warn)' : 'var(--text)' }}>{c.formatted}</span>
                    <Show when={!c.missing}>
                      <span style={{ color: 'var(--muted)', 'font-size': '10.5px' }}>{c.type} · {props.cslStyle}</span>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
            <Show when={citationsTruncated()}>
              <div style={{ 'font-size': '11px', color: 'var(--muted)' }}>Large library — showing a subset.</div>
            </Show>
          </Show>
        </Show>

        <Show when={props.tab === 'relatedFiles'}>
          <h1><span>{t('sb.related')} ({relatedHits().length})</span></h1>
          <Show
            when={relatedHits().length > 0}
            fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('sb.relEmpty')}</div>}
          >
            <Show when={linkedHits().length > 0}>
              <div style={{ 'font-size': '11px', 'font-weight': 700, color: 'var(--muted)', 'text-transform': 'uppercase', 'letter-spacing': '0.04em' }}>
                {t('sb.relLinked')} ({linkedHits().length})
              </div>
              <For each={linkedHits()}>{(m) => renderHit(m, false)}</For>
            </Show>
            <Show when={unlinkedHits().length > 0}>
              <div style={{ 'font-size': '11px', 'font-weight': 700, color: 'var(--muted)', 'text-transform': 'uppercase', 'letter-spacing': '0.04em', 'margin-top': '8px' }}>
                {t('sb.relUnlinked')} ({unlinkedHits().length})
              </div>
              <For each={unlinkedHits()}>{(m) => renderHit(m, true)}</For>
            </Show>
          </Show>
        </Show>

        <Show when={props.tab === 'attachments'}>
          <h1><span>{t('sb.attach')} ({otherFiles().length})</span></h1>
          <Show
            when={otherFiles().length > 0}
            fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('sb.attEmpty')}</div>}
          >
            <For each={otherFiles()}>
              {(f) => (
                <button
                  type="button"
                  class="tree-row"
                  onClick={() => props.onInsertSnippet(`![${f.name}](${f.path})`)}
                  title="Click to insert link to file"
                >
                  <Paperclip size={13} color={props.theme.muted} />
                  <span class="tree-label">{f.name}</span>
                </button>
              )}
            </For>
          </Show>
        </Show>

        <Show when={props.tab === 'graph'}>
          <h1>
            <span>{t('sb.graph')}{placedGraph() ? ` (${placedGraph()!.nodes.length})` : ''}</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                type="button"
                class={`rb-small ${graphMode() === 'local' ? 'on' : ''}`}
                title={t('sb.graphLocalTitle')}
                onClick={() => setGraphMode('local')}
              >
                {t('sb.graphLocal')}
              </button>
              <button
                type="button"
                class={`rb-small ${graphMode() === 'full' ? 'on' : ''}`}
                title={t('sb.graphFullTitle')}
                onClick={() => setGraphMode('full')}
              >
                {t('sb.graphFull')}
              </button>
            </div>
          </h1>
          <Show
            when={placedGraph() && placedGraph()!.nodes.length > 0}
            fallback={<div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('sb.graphEmpty')}</div>}
          >
            <svg viewBox="0 0 300 250" style={{ width: '100%', height: 'auto', 'min-height': '200px', background: 'var(--editor)', border: '1px solid var(--border)', 'border-radius': '6px' }} role="img" aria-label="Note link graph">
              <For each={placedGraph()!.links}>
                {(l) => {
                  const a = () => posByPath().get(l.source);
                  const b = () => posByPath().get(l.target);
                  return (
                    <Show when={a() && b()}>
                      <line x1={a()!.x} y1={a()!.y} x2={b()!.x} y2={b()!.y} stroke="var(--border)" stroke-width="1" />
                    </Show>
                  );
                }}
              </For>
              <For each={placedGraph()!.nodes}>
                {(n) => (
                  <g
                    style={{ cursor: 'pointer' }}
                    onClick={() => props.onOpenFile(n.path, n.name, kindForName(n.name))}
                  >
                    <title>{n.title}</title>
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={n.center ? 7 : 5}
                      fill={n.center ? 'var(--accent)' : 'var(--panel)'}
                      stroke="var(--accent)"
                      stroke-width={n.center ? 0 : 1.5}
                    />
                    <text
                      x={n.x}
                      y={n.y + 16}
                      text-anchor="middle"
                      style={{ 'font-size': '8px', fill: n.center ? 'var(--strong)' : 'var(--muted)' }}
                    >
                      {n.title.length > 16 ? `${n.title.slice(0, 15)}…` : n.title}
                    </text>
                  </g>
                )}
              </For>
            </svg>
            <Show when={placedGraph()!.truncated}>
              <div style={{ 'font-size': '11px', color: 'var(--muted)' }}>{t('sb.graphTruncated')}</div>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}
