import type { EditorSelection } from '@codemirror/state';

/**
 * Checks if any selection range within `selection` overlaps the provided range.
 * When `includeAdjacent` is true, a cursor touching either endpoint counts as
 * overlapping (Zettlr's `previewModeShowSyntaxWhenCursorIsAdjacent = true`).
 *
 * Ported from Zettlr's `markdown-editor/util/range-in-selection.ts`.
 */
export function rangeInSelection(
  selection: EditorSelection,
  rangeFrom: number,
  rangeTo: number,
  includeAdjacent = false,
): boolean {
  if (includeAdjacent) {
    return !selection.ranges.some((range) => range.to < rangeFrom || range.from > rangeTo);
  }
  return !selection.ranges.some((range) => range.to <= rangeFrom || range.from >= rangeTo);
}
