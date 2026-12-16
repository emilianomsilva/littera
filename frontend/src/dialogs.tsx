import { createEffect, createSignal, Show } from 'solid-js';
import { t } from './i18n';

// In-app replacements for window.confirm / window.prompt, whose native
// WebKit dialogs show an ugly "JavaScript - wails://localhost" title.
// Promise-based: callers await the user's choice.

interface DialogRequest {
  id: number;
  kind: 'confirm' | 'prompt';
  title: string;
  message?: string;
  defaultValue?: string;
  okLabel: string;
  cancelLabel: string;
  resolve: (v: boolean | string | null) => void;
}

const [current, setCurrent] = createSignal<DialogRequest | null>(null);
const queue: DialogRequest[] = [];
let idc = 0;

function dequeue(): void {
  setCurrent(queue.shift() ?? null);
}

function enqueue(req: Omit<DialogRequest, 'id'>): void {
  queue.push({ ...req, id: ++idc });
  if (!current()) dequeue();
}

export function confirmDialog(opts: {
  title: string;
  message: string;
  okLabel?: string;
  cancelLabel?: string;
}): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    enqueue({
      kind: 'confirm',
      title: opts.title,
      message: opts.message,
      okLabel: opts.okLabel ?? t('dg.ok'),
      cancelLabel: opts.cancelLabel ?? t('gs.cancel'),
      resolve: (v) => resolve(v === true),
    });
  });
}

export function promptDialog(opts: {
  title: string;
  defaultValue?: string;
  okLabel?: string;
  cancelLabel?: string;
}): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    enqueue({
      kind: 'prompt',
      title: opts.title,
      defaultValue: opts.defaultValue ?? '',
      okLabel: opts.okLabel ?? t('dg.ok'),
      cancelLabel: opts.cancelLabel ?? t('gs.cancel'),
      resolve: (v) => resolve(typeof v === 'string' ? v : null),
    });
  });
}

export function DialogsHost() {
  const [input, setInput] = createSignal('');

  createEffect(() => {
    const dlg = current();
    setInput(dlg?.kind === 'prompt' ? (dlg.defaultValue ?? '') : '');
    if (dlg && dlg.kind === 'prompt') {
      requestAnimationFrame(() => {
        document.querySelector<HTMLInputElement>('.l-dialog-input')?.select();
      });
    }
  });

  const cancel = () => {
    const dlg = current();
    if (!dlg) return;
    dequeue();
    dlg.resolve(dlg.kind === 'confirm' ? false : null);
  };

  const accept = (value?: string) => {
    const dlg = current();
    if (!dlg) return;
    dequeue();
    if (dlg.kind === 'confirm') dlg.resolve(true);
    else dlg.resolve(value ?? input());
  };

  return (
    <Show when={current()}>
      {(dlg) => (
        <div
          class="l-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={dlg().title}
          onClick={cancel}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              cancel();
            } else if (e.key === 'Enter' && dlg().kind === 'prompt') {
              e.stopPropagation();
              accept();
            }
          }}
        >
          <div class="l-modal" style={{ width: 'min(420px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
            <div class="l-modal-header"><span>{dlg().title}</span></div>
            <div class="l-modal-body">
              <Show when={dlg().message}>
                <p style={{ margin: 0, 'font-size': '13px', 'white-space': 'pre-wrap' }}>{dlg().message}</p>
              </Show>
              <Show when={dlg().kind === 'prompt'}>
                <input
                  aria-label={dlg().title}
                  class="l-input l-dialog-input"
                  value={input()}
                  onInput={(e) => setInput(e.currentTarget.value)}
                />
              </Show>
              <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
                <button type="button" class="l-btn" onClick={cancel}>
                  {dlg().cancelLabel}
                </button>
                <button type="button" class="l-btn primary" onClick={() => accept()}>
                  {dlg().okLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}
