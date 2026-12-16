import { Show } from 'solid-js';
import type { ThemeTokens } from '../themes';
import { t } from '../i18n';

interface StatusBarProps {
  theme: ThemeTokens;
  hasDoc: boolean;
  markdownDoc: boolean;
  wysiwygPreview: boolean;
  onToggleWysiwyg: () => void;
  cursorLine: number;
  cursorCol: number;
  wordCount: number;
  charCount: number;
  dirty: boolean;
  fileTarget: number;
  typewriter: boolean;
  focusMode: boolean;
  onToggleTypewriter: () => void;
  onToggleFocus: () => void;
}

export default function StatusBar(props: StatusBarProps) {
  const targetPct = () => {
    if (!props.fileTarget || props.fileTarget <= 0) return null;
    return Math.min(999, Math.round((props.wordCount / props.fileTarget) * 100));
  };
  return (
    <footer class="l-statusbar">
      <div class="l-status-group">
        <Show when={props.hasDoc} fallback={<span>{t('st.ready')}</span>}>
          <span style={{ color: props.dirty ? props.theme.warn : props.theme.ok }}>
            {props.dirty ? t('st.unsaved') : t('st.saved')}
          </span>
          <span>Ln {props.cursorLine}, Col {props.cursorCol}</span>
          <span>{props.wordCount.toLocaleString()} {t('common.words')}</span>
          <span>{props.charCount.toLocaleString()} {t('common.chars')}</span>
          <Show when={targetPct() !== null}>
            <span
              style={{ color: (targetPct() ?? 0) >= 100 ? props.theme.ok : props.theme.accent }}
              title={t('st.target', { n: props.fileTarget.toLocaleString() })}
            >
              {props.wordCount.toLocaleString()} / {props.fileTarget.toLocaleString()} ({targetPct()}%)
            </span>
          </Show>
        </Show>
      </div>
      <div class="l-status-group">
        <Show when={props.markdownDoc}>
          <button
            type="button"
            class="l-icon-btn"
            style={{
              width: 'auto',
              padding: '0 6px',
              height: '18px',
              'font-size': '11px',
              color: props.wysiwygPreview ? props.theme.accent : undefined,
            }}
            onClick={props.onToggleWysiwyg}
            title={t('st.renderingTitle')}
          >
            {t('st.rendering', { mode: props.wysiwygPreview ? t('st.previewMode') : t('st.rawMode') })}
          </button>
        </Show>
        <button
          type="button"
          class="l-icon-btn"
          style={{ width: 'auto', padding: '0 6px', height: '18px', 'font-size': '11px', color: props.typewriter ? props.theme.accent : undefined }}
          onClick={props.onToggleTypewriter}
          title={`${t('view.typewriter')} (F8)`}
        >
          {t('view.typewriter')}{props.typewriter ? ' ON' : ''}
        </button>
        <button
          type="button"
          class="l-icon-btn"
          style={{ width: 'auto', padding: '0 6px', height: '18px', 'font-size': '11px', color: props.focusMode ? props.theme.accent : undefined }}
          onClick={props.onToggleFocus}
          title={`${t('view.focus')} (F7)`}
        >
          {t('view.focus')}{props.focusMode ? ' ON' : ''}
        </button>
      </div>
    </footer>
  );
}
