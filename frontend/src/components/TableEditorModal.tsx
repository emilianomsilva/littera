import {
  Index,
  Show,
  createEffect,
  createSignal,
  createUniqueId,
  onCleanup,
  onMount,
  type JSX,
} from 'solid-js';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  Check,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-solid';
import type { MarkdownTable, TableAlign } from '../tableModel';
import {
  addColumn,
  addRow,
  createEmptyTable,
  moveColumn,
  normalizeTable,
  removeColumn,
  removeRow,
  setAlign,
  setCell,
  setHeader,
} from '../tableModel';
import '../table-editor.css';

export interface TableEditorModalProps {
  open: boolean;
  /** Table to edit, or null to start from a default 3 columns x 2 body rows grid. */
  initial: MarkdownTable | null;
  onClose: () => void;
  /** Called with the edited table (startLine/endLine preserved); the parent serializes/applies it. */
  onApply: (table: MarkdownTable) => void;
}

function GridInput(props: {
  value: string;
  class: string;
  classList?: Record<string, boolean>;
  placeholder?: string;
  ariaLabel: string;
  onInput: (value: string) => void;
}) {
  let el!: HTMLInputElement;
  // Sync from state only when the DOM value differs, so typing in the middle
  // of a cell never resets the caret.
  createEffect(() => {
    const value = props.value;
    if (el && el.value !== value) el.value = value;
  });
  return (
    <input
      ref={el}
      type="text"
      class={props.class}
      classList={props.classList}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      spellcheck={false}
      onInput={(e) => props.onInput(e.currentTarget.value)}
    />
  );
}

function AlignButton(props: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <button
      type="button"
      class="l-table-editor-tool"
      classList={{ active: props.active }}
      aria-label={props.label}
      aria-pressed={props.active}
      title={props.label}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

export default function TableEditorModal(props: TableEditorModalProps) {
  const [table, setTable] = createSignal<MarkdownTable>(createEmptyTable(2, 3));
  const titleId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;

  // Reset local state whenever the modal opens or the source table changes.
  createEffect(() => {
    const open = props.open;
    const initial = props.initial;
    if (!open) return;
    setTable(initial ? normalizeTable(initial) : createEmptyTable(2, 3));
    queueMicrotask(() => {
      if (!props.open) return;
      const target = dialogRef?.querySelector<HTMLInputElement>('.l-table-editor-header-input');
      target?.focus();
      target?.select();
    });
  });

  const updateHeader = (col: number, value: string) =>
    setTable((prev) => setHeader(prev, col, value));
  const updateCell = (row: number, col: number, value: string) =>
    setTable((prev) => setCell(prev, row, col, value));
  const updateAlign = (col: number, align: TableAlign) =>
    setTable((prev) => setAlign(prev, col, align));
  const insertRowBelow = (row: number) => setTable((prev) => addRow(prev, row + 1));
  const appendRow = () => setTable((prev) => addRow(prev));
  const deleteRow = (row: number) => setTable((prev) => removeRow(prev, row));
  const appendColumn = () => setTable((prev) => addColumn(prev));
  const deleteColumn = (col: number) => setTable((prev) => removeColumn(prev, col));
  const moveColumnLeft = (col: number) => setTable((prev) => moveColumn(prev, col, col - 1));
  const moveColumnRight = (col: number) => setTable((prev) => moveColumn(prev, col, col + 1));

  const apply = () => {
    const next = normalizeTable(table());
    props.onApply(next);
    props.onClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!props.open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      apply();
    }
  };

  onMount(() => {
    window.addEventListener('keydown', onKeyDown, true);
    onCleanup(() => window.removeEventListener('keydown', onKeyDown, true));
  });

  const onBackdropClick = (e: MouseEvent) => {
    if (e.target === e.currentTarget) props.onClose();
  };

  return (
    <Show when={props.open}>
      <div class="l-table-editor-backdrop" onClick={onBackdropClick}>
        <div
          class="l-table-editor-dialog"
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
        >
          <div class="l-table-editor-header">
            <div class="l-table-editor-heading">
              <div class="l-table-editor-title" id={titleId}>
                Table editor
              </div>
              <div class="l-table-editor-hint">
                Edit cells, alignment and column order. Press Ctrl/⌘+Enter to apply.
              </div>
            </div>
            <button
              type="button"
              class="l-table-editor-icon-btn"
              aria-label="Close table editor"
              title="Close (Esc)"
              onClick={props.onClose}
            >
              <X size={16} />
            </button>
          </div>

          <div class="l-table-editor-body">
            <div class="l-table-editor-scroll">
              <table class="l-table-editor-grid">
                <thead>
                  <tr>
                    <th class="l-table-editor-corner" scope="col">
                      #
                    </th>
                    <Index each={table().headers}>
                      {(header, ci) => (
                        <th class="l-table-editor-col-head" scope="col">
                          <GridInput
                            class="l-table-editor-input l-table-editor-header-input"
                            classList={{
                              'align-center': table().aligns[ci] === 'center',
                              'align-right': table().aligns[ci] === 'right',
                            }}
                            value={header()}
                            placeholder={`Header ${ci + 1}`}
                            ariaLabel={`Column ${ci + 1} header`}
                            onInput={(value) => updateHeader(ci, value)}
                          />
                          <div class="l-table-editor-col-controls">
                            <div
                              class="l-table-editor-align"
                              role="group"
                              aria-label={`Column ${ci + 1} alignment`}
                            >
                              <AlignButton
                                active={table().aligns[ci] === 'none'}
                                label="Default alignment"
                                onClick={() => updateAlign(ci, 'none')}
                              >
                                <Minus size={13} />
                              </AlignButton>
                              <AlignButton
                                active={table().aligns[ci] === 'left'}
                                label="Align left"
                                onClick={() => updateAlign(ci, 'left')}
                              >
                                <AlignLeft size={13} />
                              </AlignButton>
                              <AlignButton
                                active={table().aligns[ci] === 'center'}
                                label="Align center"
                                onClick={() => updateAlign(ci, 'center')}
                              >
                                <AlignCenter size={13} />
                              </AlignButton>
                              <AlignButton
                                active={table().aligns[ci] === 'right'}
                                label="Align right"
                                onClick={() => updateAlign(ci, 'right')}
                              >
                                <AlignRight size={13} />
                              </AlignButton>
                            </div>
                            <div class="l-table-editor-col-move">
                              <button
                                type="button"
                                class="l-table-editor-tool"
                                title="Move column left"
                                aria-label={`Move column ${ci + 1} left`}
                                disabled={ci === 0}
                                onClick={() => moveColumnLeft(ci)}
                              >
                                <ArrowLeft size={13} />
                              </button>
                              <button
                                type="button"
                                class="l-table-editor-tool"
                                title="Move column right"
                                aria-label={`Move column ${ci + 1} right`}
                                disabled={ci >= table().headers.length - 1}
                                onClick={() => moveColumnRight(ci)}
                              >
                                <ArrowRight size={13} />
                              </button>
                            </div>
                            <button
                              type="button"
                              class="l-table-editor-tool danger"
                              title="Delete column"
                              aria-label={`Delete column ${ci + 1}`}
                              disabled={table().headers.length <= 1}
                              onClick={() => deleteColumn(ci)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </th>
                      )}
                    </Index>
                    <th class="l-table-editor-add-col-head" scope="col">
                      <button
                        type="button"
                        class="l-table-editor-add-col-btn"
                        title="Add column"
                        aria-label="Add column"
                        onClick={appendColumn}
                      >
                        <Plus size={13} /> Column
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <Index each={table().rows}>
                    {(row, ri) => (
                      <tr>
                        <th class="l-table-editor-row-head" scope="row">
                          <span class="l-table-editor-row-num">{ri + 1}</span>
                          <div class="l-table-editor-row-tools">
                            <button
                              type="button"
                              class="l-table-editor-tool"
                              title="Insert row below"
                              aria-label={`Insert row below row ${ri + 1}`}
                              onClick={() => insertRowBelow(ri)}
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              type="button"
                              class="l-table-editor-tool danger"
                              title="Delete row"
                              aria-label={`Delete row ${ri + 1}`}
                              disabled={table().rows.length <= 1}
                              onClick={() => deleteRow(ri)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </th>
                        <Index each={row()}>
                          {(cell, ci) => (
                            <td class="l-table-editor-cell">
                              <GridInput
                                class="l-table-editor-input"
                                classList={{
                                  'align-center': table().aligns[ci] === 'center',
                                  'align-right': table().aligns[ci] === 'right',
                                }}
                                value={cell()}
                                placeholder="…"
                                ariaLabel={`Row ${ri + 1}, column ${ci + 1}`}
                                onInput={(value) => updateCell(ri, ci, value)}
                              />
                            </td>
                          )}
                        </Index>
                        <td class="l-table-editor-row-tail" />
                      </tr>
                    )}
                  </Index>
                </tbody>
              </table>
            </div>
            <div class="l-table-editor-actions-row">
              <button type="button" class="l-btn l-table-editor-add-row" onClick={appendRow}>
                <Plus size={14} /> Add row
              </button>
            </div>
          </div>

          <div class="l-table-editor-footer">
            <div class="l-table-editor-footer-hint">Esc cancels · Ctrl/⌘+Enter applies</div>
            <div class="l-table-editor-footer-actions">
              <button type="button" class="l-btn" onClick={props.onClose}>
                Cancel
              </button>
              <button type="button" class="l-btn primary" onClick={apply}>
                <Check size={14} /> Apply table
              </button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
