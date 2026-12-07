import { Show, For } from 'solid-js';
import { ChevronUp, ChevronDown, X } from 'lucide-solid';
import Terminal from './Terminal';
import type { TerminalTheme } from '../terminalThemes';
import { t } from '../i18n';

export type DrawerTab = 'Terminal' | 'Diagnostics' | 'Output';

export interface TypstDiag {
  line: number;
  column: number;
  message: string;
  severity: string;
}

interface DrawerProps {
  open: boolean;
  collapsed: boolean;
  height: number;
  tab: DrawerTab;
  termTheme: TerminalTheme;
  fontSize: number;
  cwd?: string;
  typstDiags: TypstDiag[];
  typstCompiling: boolean;
  typstMs: number | null;
  typstAvailable: boolean | null;
  writingDiags: TypstDiag[];
  writingEnabled: boolean;
  viewerOpen: boolean;
  proofStatus: { hunspell: boolean; aspell: boolean; languageTool: boolean } | null;
  activeDocName?: string;
  onTab: (t: DrawerTab) => void;
  onCollapse: (v: boolean) => void;
  onClose: () => void;
  onDrag: (onMove: (e: MouseEvent) => void) => void;
  onResize: (h: number) => void;
  onGotoLine?: (line: number) => void;
}

export default function Drawer(props: DrawerProps) {
  const showTerminal = () => props.open && !props.collapsed && props.tab === 'Terminal';

  return (
    <>
      <Show when={props.open && !props.collapsed}>
        <div
          class="l-resizer-h"
          onMouseDown={(e) => {
            e.preventDefault();
            const startY = e.clientY;
            const startH = props.height;
            props.onDrag((ev) => props.onResize(Math.min(380, Math.max(90, startH - (ev.clientY - startY)))));
          }}
        />
      </Show>
      <div
        class="bottom-drawer"
        style={{
          display: props.open ? 'flex' : 'none',
          height: props.collapsed ? '30px' : `${props.height}px`,
        }}
      >
        <div class="drawer-tabs" style={{ 'justify-content': 'space-between' }}>
          <div style={{ display: 'flex', gap: '14px' }}>
            <For each={['Terminal', 'Diagnostics', 'Output'] as DrawerTab[]}>
              {(tab) => (
                <button
                  type="button"
                  class="pane-icon-btn"
                  style={{ width: 'auto', padding: '0 4px', color: props.tab === tab ? 'var(--strong)' : 'var(--muted)', 'font-weight': props.tab === tab ? 600 : 400 }}
                  onClick={() => { props.onTab(tab); props.onCollapse(false); }}
                >
                  {tab}
                  <Show when={tab === 'Diagnostics' && props.typstDiags.length > 0}>
                    <span style={{ 'margin-left': '4px', 'font-size': '10px', color: props.termTheme.err }}>
                      ({props.typstDiags.length})
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
          <div style={{ display: 'flex', gap: '2px' }}>
            <button type="button" class="pane-icon-btn" onClick={() => props.onCollapse(!props.collapsed)} title={t('dr.collapse')} aria-label={t('dr.collapse')}>
              {props.collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            <button type="button" class="pane-icon-btn" onClick={props.onClose} title={t('dr.close')} aria-label={t('dr.close')}><X size={13} /></button>
          </div>
        </div>
        <div
          class="terminal-body"
          style={{
            display: props.collapsed ? 'none' : 'flex',
            '--term-bg': props.termTheme.bg,
            '--term-fg': props.termTheme.fg,
          }}
        >
          {/* Keep Terminal mounted so live PTY shells survive drawer collapse/tab switches. */}
          <div style={{ display: showTerminal() ? 'flex' : 'none', flex: 1, 'min-height': 0, width: '100%' }}>
            <Terminal theme={props.termTheme} fontSize={props.fontSize} cwd={props.cwd} active={showTerminal()} />
          </div>

          <Show when={!props.collapsed && props.tab === 'Diagnostics'}>
            <div class="drawer-text" style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', padding: '8px 12px', overflow: 'auto', flex: 1 }}>
              <Show when={props.viewerOpen} fallback={
                <span style={{ color: props.termTheme.muted, 'font-size': '12px' }}>{t('dr.openPreview')}</span>
              }>
              <Show when={props.typstCompiling}><span style={{ color: props.termTheme.muted }}>{t('dr.compiling')}</span></Show>
              <Show when={!props.typstCompiling && props.typstDiags.length === 0}>
                <span style={{ color: props.termTheme.ok }}>
                  {props.activeDocName
                    ? (props.typstAvailable === false ? t('dr.noBin') : `No diagnostics${props.typstMs !== null ? ` · compiled in ${props.typstMs} ms` : ''} · ${props.activeDocName}`)
                    : t('dr.noFile')}
                </span>
              </Show>
              <For each={props.typstDiags}>
                {(d) => (
                  <button
                    type="button"
                    onClick={() => { if (d.line > 0) props.onGotoLine?.(d.line); }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: '2px 0',
                      'text-align': 'left',
                      font: 'inherit',
                      cursor: d.line > 0 ? 'pointer' : 'default',
                      color: d.severity === 'warning' ? props.termTheme.accent : props.termTheme.err,
                    }}
                  >
                    {d.severity} {d.line > 0 ? `:${d.line}:${d.column}` : ''} — {d.message}
                  </button>
                )}
              </For>
              </Show>
              <div style={{ 'font-size': '11px', 'font-weight': 700, color: 'var(--muted)', 'text-transform': 'uppercase', 'letter-spacing': '0.04em', 'margin-top': '8px' }}>
                {t('dr.writing')} ({props.writingDiags.length})
              </div>
              <Show when={!props.writingEnabled} fallback={
                <Show when={props.writingDiags.length === 0}>
                  <span style={{ color: props.termTheme.muted, 'font-size': '12px' }}>
                    {props.proofStatus === null
                      ? t('dr.writingCheck')
                      : !props.proofStatus.hunspell && !props.proofStatus.aspell && !props.proofStatus.languageTool
                        ? t('dr.writingMissing')
                        : t('dr.writingNone')}
                  </span>
                </Show>
              }>
                <span style={{ color: props.termTheme.muted, 'font-size': '12px' }}>{t('dr.writingDisabled')}</span>
              </Show>
              <For each={props.writingDiags}>
                {(d) => (
                  <button
                    type="button"
                    onClick={() => { if (d.line > 0) props.onGotoLine?.(d.line); }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: '2px 0',
                      'text-align': 'left',
                      font: 'inherit',
                      cursor: d.line > 0 ? 'pointer' : 'default',
                      color: props.termTheme.accent,
                    }}
                  >
                    writing {d.line > 0 ? `:${d.line}:${d.column}` : ''} — {d.message}
                  </button>
                )}
              </For>
            </div>
          </Show>

          <Show when={!props.collapsed && props.tab === 'Output'}>
            <div class="drawer-text" style={{ color: props.termTheme.muted, flex: 1 }}>
              {props.typstCompiling ? '[typst] compiling…' : props.typstMs !== null ? `[typst] compiled in ${props.typstMs} ms` : props.typstAvailable === false ? '[typst] binary not found' : '[typst] idle'}
            </div>
          </Show>
        </div>
      </div>
    </>
  );
}
