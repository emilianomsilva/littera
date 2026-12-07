import { createSignal, createMemo, createEffect, Show, For } from 'solid-js';
import { ChevronRight, Terminal } from 'lucide-solid';
import type { DocFile, DocKind, WorkspaceFolder } from '../data';
import { t } from '../i18n';
import { listWorkspaceFiles } from '../api';

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  query: string;
  onQuery: (q: string) => void;
  docs: DocFile[];
  workspaces: WorkspaceFolder[];
  recent: { path: string; name: string }[];
  commands: PaletteCommand[];
  onOpenDoc: (id: string) => void;
  onOpenFile: (path: string, name: string, kind: DocKind) => void;
  onClose: () => void;
}

interface PaletteItem {
  key: string;
  label: string;
  detail?: string;
  kind: 'command' | 'doc' | 'file';
  run: () => void;
}

export default function CommandPalette(props: CommandPaletteProps) {
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [wsFiles, setWsFiles] = createSignal<{ name: string; path: string }[]>([]);

  createEffect(() => {
    if (!props.open) return;
    setSelectedIdx(0);
    let cancelled = false;
    (async () => {
      const collected: { name: string; path: string }[] = [];
      for (const ws of props.workspaces) {
        try {
          const res = await listWorkspaceFiles(ws.path);
          collected.push(...res.files);
        } catch { /* ignore */ }
      }
      if (!cancelled) setWsFiles(collected.slice(0, 300));
    })();
    return () => { cancelled = true; };
  });

  const items = createMemo<PaletteItem[]>(() => {
    const q = props.query.trim().toLowerCase();
    const out: PaletteItem[] = [];
    const openPaths = new Set(props.docs.map((d) => d.path));
    const seenPaths = new Set<string>();

    if (!q) {
      for (const f of props.recent.slice(0, 6)) {
        if (openPaths.has(f.path) || seenPaths.has(f.path)) continue;
        seenPaths.add(f.path);
        const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
        const kind: DocKind = ext === 'typ' ? 'typst' : ext === 'bib' ? 'bib' : ext === 'pdf' ? 'pdf' : (ext === 'md' || ext === 'markdown') ? 'markdown' : 'plain';
        out.push({
          key: `recent:${f.path}`,
          label: f.name,
          detail: 'Recent',
          kind: 'file',
          run: () => { props.onOpenFile(f.path, f.name, kind); props.onClose(); },
        });
      }
    }

    for (const doc of props.docs) {
      if (!q || doc.name.toLowerCase().includes(q) || doc.path.toLowerCase().includes(q)) {
        out.push({
          key: `doc:${doc.id}`,
          label: doc.name,
          detail: 'Open tab',
          kind: 'doc',
          run: () => { props.onOpenDoc(doc.id); props.onClose(); },
        });
      }
    }
    for (const f of wsFiles()) {
      if (openPaths.has(f.path) || seenPaths.has(f.path)) continue;
      seenPaths.add(f.path);
      if (!q || f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) {
        const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
        const kind: DocKind = ext === 'typ' ? 'typst' : ext === 'bib' ? 'bib' : ext === 'pdf' ? 'pdf' : (ext === 'md' || ext === 'markdown') ? 'markdown' : 'plain';
        out.push({
          key: `file:${f.path}`,
          label: f.name,
          detail: f.path,
          kind: 'file',
          run: () => { props.onOpenFile(f.path, f.name, kind); props.onClose(); },
        });
      }
    }
    for (const cmd of props.commands) {
      if (!q || cmd.label.toLowerCase().includes(q)) {
        out.push({
          key: `cmd:${cmd.id}`,
          label: cmd.label,
          detail: cmd.shortcut,
          kind: 'command',
          run: () => { props.onClose(); cmd.run(); },
        });
      }
    }
    return out.slice(0, 24);
  });

  return (
    <Show when={props.open}>
      <div class="palette-backdrop" role="dialog" aria-modal="true" aria-label="Command palette" onClick={props.onClose}>
        <div class="palette-box" onClick={(e) => e.stopPropagation()}>
          <input
            class="palette-input"
            aria-label="Search files and commands"
            placeholder={t('cp.placeholder')}
            value={props.query}
            onInput={(e) => { props.onQuery(e.currentTarget.value); setSelectedIdx(0); }}
            onKeyDown={(e) => {
              const list = items();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (list.length > 0) setSelectedIdx((i) => (i + 1) % list.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (list.length > 0) setSelectedIdx((i) => (i - 1 + list.length) % list.length);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const hit = list[selectedIdx()];
                if (hit) hit.run();
              }
            }}
            autofocus
          />
          <div style={{ padding: '6px', 'max-height': '320px', 'overflow-y': 'auto' }}>
            <For each={items()}>
              {(item, idx) => (
                <button
                  type="button"
                  class="tree-row"
                  style={{
                    'justify-content': 'space-between',
                    background: idx() === selectedIdx() ? 'var(--accent)' : undefined,
                    color: idx() === selectedIdx() ? '#ffffff' : undefined,
                  }}
                  onMouseEnter={() => setSelectedIdx(idx())}
                  onClick={item.run}
                >
                  <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', 'min-width': 0 }}>
                    {item.kind === 'command' ? <Terminal size={13} /> : <ChevronRight size={14} />}
                    <span class="tree-label">{item.label}</span>
                  </span>
                  <Show when={item.detail}>
                    <span style={{ 'font-size': '11px', color: idx() === selectedIdx() ? 'rgba(255,255,255,0.85)' : 'var(--muted)', 'margin-left': '8px', 'max-width': '200px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                      {item.detail}
                    </span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={items().length === 0}>
              <div style={{ padding: '12px', 'text-align': 'center', color: 'var(--muted)', 'font-size': '12px' }}>
                No matching files or commands
              </div>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}
