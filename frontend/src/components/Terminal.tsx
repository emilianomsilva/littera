import { createEffect, createSignal, onMount, onCleanup, For, Index, Show } from 'solid-js';
import { Plus, Terminal as TerminalIcon, X, RotateCcw } from 'lucide-solid';
import { ptyCreate, ptyWrite, ptyKey, ptySnapshot, ptyScroll, ptyResize, ptyClose, errMsg, onPtyChange, type PtyCellDto } from '../api';
import type { TerminalTheme } from '../terminalThemes';
import { t } from '../i18n';

interface PtyTab {
  id: string;
  name: string;
  ptyId: number | null;
  error: string | null;
  cols: number;
  rows: number;
  cells: PtyCellDto[];
  generation: number;
  cursorRow: number;
  cursorCol: number;
  cursorVisible: boolean;
  exited: number | null;
  title: string;
  offset: number;
}

interface TerminalProps {
  cwd?: string;
  theme: TerminalTheme;
  fontSize: number;
  active?: boolean;
}

const COLS = 80;
const ROWS = 24;
const POLL_DEBOUNCE_MS = 20;
const FALLBACK_POLL_MS = 1500;

function ctrlByte(key: string): string | null {
  const c = key.length === 1 ? key.toUpperCase() : '';
  if (c >= 'A' && c <= 'Z') return String.fromCharCode(c.charCodeAt(0) - 64);
  if (key === ' ' || key === '@') return '\x00';
  if (key === '[') return '\x1b';
  if (key === '\\') return '\x1c';
  if (key === ']') return '\x1d';
  if (key === '^') return '\x1e';
  if (key === '_') return '\x1f';
  return null;
}

const SPECIAL_KEYS = new Set([
  'Enter', 'Tab', 'Backspace', 'Escape', 'Up', 'Down', 'Left', 'Right',
  'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
]);

export default function Terminal(props: TerminalProps) {
  let counter = 0;
  let spawning = false;
  const [tabs, setTabs] = createSignal<PtyTab[]>([]);
  const [activeId, setActiveId] = createSignal<string | null>(null);
  let screen: HTMLDivElement | undefined;
  let debounceTimer: number | undefined;
  let fallbackTimer: number | undefined;
  let offPtyChange: (() => void) | undefined;
  let resizeTimer: number | undefined;
  let ro: ResizeObserver | undefined;
  let disposed = false;
  let polling = false;
  let pollQueued = false;

  const activeTab = () => tabs().find((t) => t.id === activeId()) ?? tabs()[0];

  function patch(id: string, change: Partial<PtyTab>) {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...change } : t)));
  }

  async function spawn(n: number): Promise<PtyTab> {
    const tab: PtyTab = {
      id: `t${Date.now()}-${n}`,
      name: `Terminal ${n}`,
      ptyId: null,
      error: null,
      cols: COLS,
      rows: ROWS,
      cells: [],
      generation: 0,
      cursorRow: 0,
      cursorCol: 0,
      cursorVisible: true,
      exited: null,
      title: '',
      offset: 0,
    };
    try {
      const ptyId = await ptyCreate(props.cwd, COLS, ROWS);
      if (disposed) {
        await ptyClose(ptyId).catch(() => {});
        return tab;
      }
      tab.ptyId = ptyId;
    } catch (e) {
      tab.error = `Terminal unavailable (${errMsg(e)}). In desktop mode the host shell launches automatically; in browser preview start littera-go and pass ?goPort=&goToken=.`;
    }
    return tab;
  }

  function schedulePoll(delay = POLL_DEBOUNCE_MS) {
    if (disposed) return;
    if (polling) {
      pollQueued = true;
      return;
    }
    if (debounceTimer !== undefined) return;
    debounceTimer = window.setTimeout(() => {
      debounceTimer = undefined;
      if (disposed) return;
      if (polling) {
        pollQueued = true;
        return;
      }
      void poll();
    }, delay);
  }

  async function poll() {
    if (disposed || !props.active) return;
    if (polling) {
      pollQueued = true;
      return;
    }
    const tab = activeTab();
    if (!tab || tab.ptyId === null || tab.exited !== null) return;
    polling = true;
    try {
      const snap = await ptySnapshot(tab.ptyId, tab.generation);
      if (snap.generation === tab.generation && !snap.changed) return;
      const cells = snap.cells ?? [];
      const changedRows = snap.changedRows ?? [];
      let nextCells = tab.cells;
      if (cells.length) {
        if (
          changedRows.length > 0 &&
          tab.cols === snap.cols &&
          tab.rows === snap.rows &&
          tab.cells.length === snap.cols * snap.rows &&
          cells.length === changedRows.length * snap.cols
        ) {
          const merged = tab.cells.slice();
          for (let i = 0; i < changedRows.length; i++) {
            const row = changedRows[i];
            const src = i * snap.cols;
            const dst = row * snap.cols;
            for (let c = 0; c < snap.cols; c++) merged[dst + c] = cells[src + c];
          }
          nextCells = merged;
        } else {
          nextCells = cells;
        }
      }
      patch(tab.id, {
        cells: nextCells,
        generation: snap.generation,
        cursorRow: snap.cursorRow ?? 0,
        cursorCol: snap.cursorCol ?? 0,
        cursorVisible: snap.cursorVisible ?? true,
        exited: snap.exited ?? null,
        title: snap.title || tab.title,
        cols: snap.cols,
        rows: snap.rows,
        offset: snap.displayOffset ?? 0,
      });
    } catch {
      // Backend unreachable (browser preview): leave the error state to spawn().
    } finally {
      polling = false;
      if (pollQueued && !disposed) {
        pollQueued = false;
        schedulePoll(0);
      }
    }
  }

  async function addTab() {
    counter += 1;
    const tab = await spawn(counter);
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
  }

  async function closeTab(id: string) {
    const tab = tabs().find((t) => t.id === id);
    if (tab?.ptyId !== null && tab?.ptyId !== undefined) {
      try { await ptyClose(tab.ptyId); } catch { /* already gone */ }
    }
    if (tabs().length === 1) {
      if (!props.active) {
        setTabs([]);
        setActiveId(null);
        return;
      }
      counter += 1;
      const fresh = await spawn(counter);
      setTabs([fresh]);
      setActiveId(fresh.id);
      return;
    }
    const rest = tabs().filter((t) => t.id !== id);
    setTabs(rest);
    if (activeId() === id) setActiveId(rest[rest.length - 1].id);
  }

  async function respawn() {
    const tab = activeTab();
    if (!tab) return;
    if (tab.ptyId !== null) {
      try { await ptyClose(tab.ptyId); } catch { /* gone */ }
    }
    try {
      const ptyId = await ptyCreate(props.cwd, tab.cols, tab.rows);
      patch(tab.id, { ptyId, error: null, exited: null, generation: 0, cells: [], offset: 0 });
      schedulePoll(0);
    } catch (e) {
      patch(tab.id, { error: `Terminal unavailable (${errMsg(e)}).` });
    }
  }

  function focus() {
    screen?.focus();
  }

  async function onWheel(e: WheelEvent) {
    const tab = activeTab();
    if (!tab || tab.ptyId === null) return;
    e.preventDefault();
    const lines = e.deltaY > 0 ? -3 : 3;
    try { await ptyScroll(tab.ptyId, lines); } catch { /* gone */ }
    await poll();
  }

  async function jumpToBottom() {
    const tab = activeTab();
    if (!tab || tab.ptyId === null || tab.offset === 0) return;
    try { await ptyScroll(tab.ptyId, 0); } catch { /* gone */ }
    await poll();
  }

  async function recalcSize() {
    const tab = activeTab();
    if (!screen || !tab || tab.ptyId === null) return;
    const style = getComputedStyle(screen);
    const rect = screen.getBoundingClientRect();
    const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
    const fs = Number.parseFloat(style.fontSize) || props.fontSize;
    const innerWidth = rect.width - padX;
    const innerHeight = rect.height - padY;
    if (innerWidth <= 0 || innerHeight <= 0) return;
    // Measure the rendered cell/row instead of approximating from font-size.
    // The screen hides overflow and subtracts padding, so scrollbars can never
    // feed back into ResizeObserver and oscillate the grid size.
    let cellWidth = fs * 0.62;
    let cellHeight = fs * 1.35;
    const sampleCell = screen.querySelector<HTMLElement>('.pty-cell');
    if (sampleCell) {
      const cellRect = sampleCell.getBoundingClientRect();
      if (cellRect.width > 0) cellWidth = cellRect.width;
    }
    const sampleRow = screen.querySelector<HTMLElement>('.pty-row');
    if (sampleRow) {
      const rowRect = sampleRow.getBoundingClientRect();
      if (rowRect.height > 0) cellHeight = rowRect.height;
    }
    const cols = Math.min(400, Math.max(20, Math.floor(innerWidth / Math.max(1, cellWidth))));
    const rows = Math.min(200, Math.max(5, Math.floor(innerHeight / Math.max(1, cellHeight))));
    if (cols !== tab.cols || rows !== tab.rows) {
      try {
        await ptyResize(tab.ptyId, cols, rows);
        patch(tab.id, { cols, rows });
        schedulePoll(0);
      } catch { /* gone */ }
    }
  }

  function observeSize() {
    if (!screen || typeof ResizeObserver === 'undefined') return;
    ro = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => { void recalcSize(); }, 200);
    });
    ro.observe(screen);
  }

  async function onKeyDown(e: KeyboardEvent) {
    const tab = activeTab();
    if (!tab || tab.ptyId === null || tab.exited !== null) return;
    const ptyId = tab.ptyId;
    if (tab.offset !== 0 && (e.key.length === 1 || SPECIAL_KEYS.has(e.key))) {
      try { await ptyScroll(ptyId, 0); } catch { /* gone */ }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && !e.altKey) {
      e.preventDefault();
      await ptyWrite(ptyId, '\x0c').catch(() => {});
      return;
    }

    if (SPECIAL_KEYS.has(e.key)) {
      e.preventDefault();
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        await ptyWrite(ptyId, '\r').catch(() => {});
      } else if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        await ptyWrite(ptyId, '\x7f').catch(() => {});
      } else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        await ptyWrite(ptyId, '\t').catch(() => {});
      } else {
        await ptyKey(ptyId, e.key, {
          ctrl: e.ctrlKey || e.metaKey,
          alt: e.altKey,
          shift: e.shiftKey,
        }).catch(() => {});
      }
      return;
    }

    if (e.key.length === 1 && !e.metaKey) {
      e.preventDefault();
      if (e.ctrlKey) {
        const b = ctrlByte(e.key);
        if (b !== null) await ptyWrite(ptyId, b).catch(() => {});
        return;
      }
      const text = e.altKey ? `\x1b${e.key}` : e.key;
      await ptyWrite(ptyId, text).catch(() => {});
    }
  }

  async function onPaste(e: ClipboardEvent) {
    const tab = activeTab();
    if (!tab || tab.ptyId === null) return;
    const text = e.clipboardData?.getData('text');
    if (text) {
      e.preventDefault();
      if (tab.offset !== 0) {
        try { await ptyScroll(tab.ptyId, 0); } catch { /* gone */ }
      }
      await ptyWrite(tab.ptyId, text).catch(() => {});
    }
  }

  onMount(() => {
    observeSize();
    void onPtyChange((ev) => {
      if (disposed) return;
      if (!tabs().some((t) => t.ptyId === ev.id)) return;
      schedulePoll();
    })
      .then((off) => {
        if (disposed) {
          try { off(); } catch { /* ignore */ }
          return;
        }
        offPtyChange = off;
      })
      .catch(() => {
        // Push events unavailable: the fallback interval still refreshes.
      });
    fallbackTimer = window.setInterval(() => { schedulePoll(0); }, FALLBACK_POLL_MS);
  });

  createEffect(() => {
    void props.fontSize;
    if (props.active) {
      requestAnimationFrame(() => { void recalcSize(); });
    }
  });

  // Refresh promptly when the terminal becomes visible or the active tab changes.
  createEffect(() => {
    const id = activeId();
    if (props.active && id !== null && !disposed) {
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      schedulePoll(0);
    }
  });

  // Lazy shell: only spawn the PTY once the terminal becomes visible,
  // and reseed a tab when the user returns to an empty terminal.
  createEffect(() => {
    if (props.active && !disposed && !spawning && tabs().length === 0) {
      spawning = true;
      counter += 1;
      void spawn(counter)
        .then((first) => {
          if (disposed) return;
          if (tabs().length === 0) {
            setTabs([first]);
            setActiveId(first.id);
          } else if (first.ptyId !== null) {
            void ptyClose(first.ptyId).catch(() => {});
          }
        })
        .finally(() => { spawning = false; });
    }
  });

  onCleanup(() => {
    disposed = true;
    pollQueued = false;
    window.clearInterval(fallbackTimer);
    window.clearTimeout(debounceTimer);
    debounceTimer = undefined;
    const off = offPtyChange;
    offPtyChange = undefined;
    if (off) {
      try { off(); } catch { /* ignore */ }
    }
    window.clearTimeout(resizeTimer);
    ro?.disconnect();
    for (const t of tabs()) {
      if (t.ptyId !== null) ptyClose(t.ptyId).catch(() => {});
    }
  });

  return (
    <div
      class="term"
      style={{
        '--t-bg': props.theme.bg,
        '--t-fg': props.theme.fg,
        '--t-muted': props.theme.muted,
        '--t-accent': props.theme.accent,
        'font-size': `${props.fontSize}px`,
      }}
    >
      <div class="term-tabs" role="tablist">
        <For each={tabs()}>
          {(tab) => (
            <div
              role="tab"
              tabIndex={0}
              aria-selected={activeId() === tab.id}
              class={`term-tab ${activeId() === tab.id ? 'active' : ''}`}
              onClick={() => setActiveId(tab.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveId(tab.id); } }}
            >
              <TerminalIcon size={12} />
              <span>{tab.title || tab.name}</span>
              <button type="button" class="term-btn" title={t('dr.closeTab')} aria-label={t('dr.closeTab')} onClick={(e) => { e.stopPropagation(); void closeTab(tab.id); }}>
                <X size={10} />
              </button>
            </div>
          )}
        </For>
        <button type="button" class="term-btn" title={t('dr.newTab')} aria-label={t('dr.newTab')} onClick={() => void addTab()}><Plus size={13} /></button>
        <span class="term-spacer" />
        <button type="button" class="term-btn" title={t('dr.respawn')} aria-label={t('dr.respawn')} onClick={() => void respawn()}><RotateCcw size={13} /></button>
      </div>

      <div
        class="term-screen pty-screen"
        ref={screen}
        tabIndex={0}
        onClick={focus}
        onKeyDown={(e) => void onKeyDown(e)}
        onPaste={(e) => void onPaste(e)}
        onWheel={(e) => void onWheel(e)}
      >
        <Show when={(activeTab()?.offset ?? 0) > 0}>
          <div class="pty-scrolled" onClick={() => void jumpToBottom()}>
            {t('dr.scrolled', { n: activeTab()?.offset ?? 0 })}
          </div>
        </Show>
        <Show when={activeTab()?.error}>
          <div class="drawer-text" style={{ color: props.theme.err }}>{activeTab()?.error}</div>
        </Show>
        <Show when={!activeTab()?.error}>
          <Show when={activeTab()?.exited !== null && activeTab()?.exited !== undefined}>
            <div class="drawer-text" style={{ color: props.theme.muted }}>
              {t('dr.exited', { code: activeTab()?.exited ?? 0 })}
            </div>
          </Show>
          <For each={Array.from({ length: activeTab()?.rows ?? ROWS }, (_, r) => r)}>
            {(r) => {
              const rowCells = () => {
                const tab = activeTab();
                const cols = tab?.cols ?? COLS;
                const cells = tab?.cells ?? [];
                return Array.from({ length: cols }, (_, col) => cells[r * cols + col]);
              };
              return (
                <div class="pty-row">
                  <Index each={rowCells()}>
                    {(cell, ci) => {
                      const cursor = () =>
                        Boolean(activeTab()?.cursorVisible) &&
                        activeTab()?.exited === null &&
                        r === activeTab()?.cursorRow &&
                        ci === activeTab()?.cursorCol;
                      return (
                        <span
                          class={cursor() ? 'pty-cell pty-cursor' : 'pty-cell'}
                          style={{
                            color: cell()?.inverse ? (cell()?.bg ?? props.theme.bg) : (cell()?.fg ?? undefined),
                            background: cell()?.inverse ? (cell()?.fg ?? props.theme.fg) : (cell()?.bg ?? undefined),
                            'font-weight': cell()?.bold ? 700 : undefined,
                            'font-style': cell()?.italic ? 'italic' : undefined,
                            'text-decoration': cell()?.underline ? 'underline' : undefined,
                            opacity: cell()?.dim ? 0.6 : undefined,
                          }}
                        >
                          {cell()?.ch ?? ' '}
                        </span>
                      );
                    }}
                  </Index>
                </div>
              );
            }}
          </For>
        </Show>
      </div>
    </div>
  );
}
