import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Check, Pencil, X } from 'lucide-solid';
import type { WorkspaceFolder } from '../data';
import { t } from '../i18n';
import { errMsg, renameWorkspaceTag, type TagCountDto } from '../api';

interface TagManagerModalProps {
  open: boolean;
  tags: TagCountDto[];
  workspaces: WorkspaceFolder[];
  onClose: () => void;
  onPickTag: (tag: string) => void;
  onChanged: () => void;
  onToast: (kind: 'ok' | 'error' | 'info', text: string) => void;
}

export default function TagManagerModal(props: TagManagerModalProps) {
  const [filter, setFilter] = createSignal('');
  const [editing, setEditing] = createSignal<string | null>(null);
  const [newName, setNewName] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  createEffect(() => {
    if (!props.open) {
      setFilter('');
      setEditing(null);
      setNewName('');
    }
  });

  const visible = createMemo(() => {
    const q = filter().trim().toLowerCase();
    const list = q ? props.tags.filter((t) => t.tag.toLowerCase().includes(q)) : props.tags;
    return list.slice(0, 200);
  });

  async function applyRename(oldTag: string) {
    const next = newName().trim().replace(/^#+/, '');
    if (!next) {
      props.onToast('error', 'Enter a new tag name');
      return;
    }
    if (props.workspaces.length === 0) {
      props.onToast('info', 'Open a folder workspace first');
      return;
    }
    setBusy(true);
    try {
      let files = 0;
      let occ = 0;
      const skipped: string[] = [];
      for (const ws of props.workspaces) {
        const r = await renameWorkspaceTag(ws.path, oldTag, next);
        files += r.filesUpdated;
        occ += r.occurrences;
        skipped.push(...r.skipped);
      }
      setEditing(null);
      setNewName('');
      props.onChanged();
      if (occ === 0) props.onToast('info', `No occurrences of ${oldTag} found`);
      else props.onToast('ok', `Renamed ${oldTag} → #${next} (${occ} in ${files} files)`);
      if (skipped.length > 0) props.onToast('error', `Skipped ${skipped.length} file(s)`);
    } catch (e) {
      props.onToast('error', `Rename failed: ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show when={props.open}>
      <div class="l-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('tm.title')} onClick={props.onClose}>
        <div class="l-modal" style={{ width: 'min(480px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
          <div class="l-modal-header">
            <span>{t('tm.title')} ({props.tags.length})</span>
            <button type="button" class="l-btn" onClick={props.onClose}>{t('fm.close')}</button>
          </div>
          <div class="l-modal-body">
            <input
              aria-label="Filter tags"
              class="l-input"
              placeholder={t('tm.filter')}
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
            />
            <Show when={visible().length > 0} fallback={
              <div style={{ 'font-size': '12px', color: 'var(--muted)' }}>{t('tm.empty')}</div>
            }>
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'max-height': '50vh', overflow: 'auto' }}>
                <For each={visible()}>
                  {(tag) => (
                    <div class="l-card" style={{ 'flex-direction': 'row', 'align-items': 'center', 'justify-content': 'space-between' }}>
                      <Show when={editing() !== tag.tag} fallback={
                        <div style={{ display: 'flex', gap: '6px', 'align-items': 'center', flex: 1 }}>
                          <input
                            aria-label={t('tm.filter')}
                            class="l-input"
                            style={{ flex: 1 }}
                            value={newName()}
                            onInput={(e) => setNewName(e.currentTarget.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') void applyRename(tag.tag); if (e.key === 'Escape') setEditing(null); }}
                            disabled={busy()}
                          />
                          <button type="button" class="l-btn primary" disabled={busy()} onClick={() => void applyRename(tag.tag)} title={t('tm.apply')}>
                            <Check size={13} />
                          </button>
                          <button type="button" class="l-btn" disabled={busy()} onClick={() => setEditing(null)} title={t('gs.cancel')}>
                            <X size={13} />
                          </button>
                        </div>
                      }>
                        <button
                          type="button"
                          class="l-icon-btn"
                          style={{ width: 'auto', color: 'var(--accent)', 'font-weight': 600, 'font-size': '12.5px' }}
                          title={t('tm.filter')}
                          onClick={() => { props.onPickTag(tag.tag); props.onClose(); }}
                        >
                          {tag.tag} <span style={{ color: 'var(--muted)', 'font-size': '11px' }}>({tag.count})</span>
                        </button>
                        <button
                          type="button"
                          class="l-icon-btn"
                          title={t('tm.renameTitle', { tag: tag.tag })}
                          onClick={() => { setEditing(tag.tag); setNewName(tag.tag.replace(/^#+/, '')); }}
                        >
                          <Pencil size={13} />
                        </button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <div style={{ 'font-size': '11px', color: 'var(--muted)' }}>
              {t('tm.note')}
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
