import { For } from 'solid-js';
import type { ThemeTokens } from '../themes';

export interface Toast {
  id: number;
  kind: 'error' | 'ok' | 'info';
  text: string;
}

export default function Toasts(props: { toasts: Toast[]; theme?: ThemeTokens }) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        right: '16px',
        bottom: '48px',
        display: 'flex',
        'flex-direction': 'column',
        gap: '8px',
        'z-index': 200,
      }}
    >
      <For each={props.toasts}>
        {(t) => {
          const accent =
            t.kind === 'error'
              ? props.theme?.err ?? '#DC2626'
              : t.kind === 'ok'
                ? props.theme?.ok ?? '#15803D'
                : props.theme?.border ?? 'var(--border)';
          return (
            <div
              style={{
                padding: '10px 14px',
                'border-radius': '8px',
                'font-size': '13px',
                background: 'var(--panel)',
                color: t.kind === 'info' ? 'var(--text)' : accent,
                border: `1px solid ${accent}`,
                'box-shadow': '0 4px 16px rgba(0,0,0,0.18)',
                'max-width': '360px',
              }}
            >
              {t.text}
            </div>
          );
        }}
      </For>
    </div>
  );
}
