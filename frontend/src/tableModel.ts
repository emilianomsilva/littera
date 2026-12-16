/**
 * Pure model helpers for editing GFM (GitHub Flavored Markdown) tables.
 *
 * A table is represented as logical cell values (no surrounding pipes, no
 * backslash escaping for `|`). `serializeTable` turns it back into Markdown
 * and `parseTableAtCursor` reads it from document lines.
 */

export type TableAlign = 'none' | 'left' | 'center' | 'right';

export interface MarkdownTable {
  headers: string[];
  aligns: TableAlign[];
  rows: string[][];
  /** 0-based index of the header line. */
  startLine: number;
  /** 0-based exclusive end index (one past the last table line). */
  endLine: number;
}

const DELIMITER_CELL_RE = /^(:?)-{3,}(:?)$/;
const BLOCK_START_RE =
  /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)|(?:[-*_][ \t]*){3,}$)/;

function isTableAlign(value: unknown): value is TableAlign {
  return value === 'none' || value === 'left' || value === 'center' || value === 'right';
}

function padCells(cells: readonly string[] | null | undefined, colCount: number): string[] {
  const source = cells ?? [];
  const out: string[] = [];
  for (let i = 0; i < colCount; i++) {
    const value = source[i];
    out.push(typeof value === 'string' ? value : value == null ? '' : String(value));
  }
  return out;
}

function padAligns(
  aligns: readonly TableAlign[] | null | undefined,
  colCount: number,
): TableAlign[] {
  const source = aligns ?? [];
  const out: TableAlign[] = [];
  for (let i = 0; i < colCount; i++) {
    const value = source[i];
    out.push(isTableAlign(value) ? value : 'none');
  }
  return out;
}

function cloneTable(table: MarkdownTable): MarkdownTable {
  return {
    headers: table.headers.slice(),
    aligns: table.aligns.slice(),
    rows: table.rows.map((row) => row.slice()),
    startLine: table.startLine,
    endLine: table.endLine,
  };
}

/** True if the line contains a `|` that is not escaped by a preceding `\`. */
function hasUnescapedPipe(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '|') return true;
  }
  return false;
}

/**
 * Split a table row line into logical cell values.
 * Handles optional leading/trailing pipes and escaped pipes (`\|`).
 */
function splitRowCells(line: string): string[] {
  const s = line.trim();
  if (s === '') return [];
  const cells: string[] = [];
  let current = '';
  let i = 0;
  if (s.startsWith('|')) i = 1;
  let lastWasDelimiter = false;
  for (; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === '|') {
        current += '|';
        i++;
        continue;
      }
      if (next === '\\') {
        current += '\\';
        i++;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      lastWasDelimiter = i === s.length - 1;
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  if (lastWasDelimiter && cells.length > 1) {
    cells.pop();
  }
  return cells;
}

function parseDelimiterCells(cells: string[]): TableAlign[] | null {
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    const match = DELIMITER_CELL_RE.exec(cell);
    if (!match) return null;
    const left = match[1] === ':';
    const right = match[2] === ':';
    aligns.push(left && right ? 'center' : left ? 'left' : right ? 'right' : 'none');
  }
  return aligns;
}

/** Lines that are part of a fenced code block (including fence marker lines). */
function computeFenceMask(lines: string[]): boolean[] {
  const mask = new Array<boolean>(lines.length).fill(false);
  let fenceChar: string | null = null;
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (fenceChar !== null) {
      mask[i] = true;
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fenceChar = open[1][0];
      fenceLen = open[1].length;
      mask[i] = true;
    }
  }
  return mask;
}

/**
 * Parse a GFM table containing or immediately adjacent to `cursorLine`.
 * Returns null when the cursor is not in/next to a valid table or is inside
 * a fenced code block.
 */
export function parseTableAtCursor(lines: string[], cursorLine: number): MarkdownTable | null {
  if (!Number.isInteger(cursorLine) || cursorLine < 0 || cursorLine >= lines.length) {
    return null;
  }
  const inFence = computeFenceMask(lines);
  if (inFence[cursorLine]) return null;

  const tables: MarkdownTable[] = [];
  let i = 0;
  while (i < lines.length - 1) {
    if (inFence[i] || inFence[i + 1] || !hasUnescapedPipe(lines[i])) {
      i++;
      continue;
    }
    const delimiterAligns = parseDelimiterCells(splitRowCells(lines[i + 1]));
    if (!delimiterAligns) {
      i++;
      continue;
    }
    const headerCells = splitRowCells(lines[i]);
    if (headerCells.length === 0 || headerCells.length !== delimiterAligns.length) {
      i++;
      continue;
    }
    const colCount = headerCells.length;
    const rows: string[][] = [];
    let j = i + 2;
    while (j < lines.length) {
      const line = lines[j];
      if (inFence[j]) break;
      if (line.trim() === '') break;
      if (!hasUnescapedPipe(line)) break;
      if (BLOCK_START_RE.test(line)) break;
      rows.push(padCells(splitRowCells(line), colCount));
      j++;
    }
    tables.push({
      headers: padCells(headerCells, colCount),
      aligns: delimiterAligns.slice(),
      rows,
      startLine: i,
      endLine: j,
    });
    i = j;
  }

  for (const table of tables) {
    if (cursorLine >= table.startLine && cursorLine < table.endLine) {
      return cloneTable(table);
    }
  }

  // Adjacent: one line directly before the header or one line directly after
  // the last body row. Prefer the table above the cursor on ties (e.g. a blank
  // line separating two tables).
  let above: MarkdownTable | null = null;
  let below: MarkdownTable | null = null;
  for (const table of tables) {
    if (!above && cursorLine === table.endLine) above = table;
    if (!below && cursorLine === table.startLine - 1) below = table;
  }
  const adjacent = above ?? below;
  return adjacent ? cloneTable(adjacent) : null;
}

function normalizeShape(table: MarkdownTable): MarkdownTable {
  const sourceHeaders = table.headers ?? [];
  const colCount = Math.max(1, sourceHeaders.length);
  const headers = padCells(sourceHeaders, colCount);
  if (sourceHeaders.length === 0) headers[0] = '';
  const aligns = padAligns(table.aligns, colCount);
  const rows = (table.rows ?? []).map((row) => padCells(row, colCount));
  return {
    headers,
    aligns,
    rows,
    startLine: typeof table.startLine === 'number' ? table.startLine : -1,
    endLine: typeof table.endLine === 'number' ? table.endLine : -1,
  };
}

/**
 * Return a fresh copy with at least 1 column and 1 body row, every row padded
 * or truncated to the header column count, and `aligns` matching columns.
 */
export function normalizeTable(table: MarkdownTable): MarkdownTable {
  const next = normalizeShape(table);
  if (next.rows.length === 0) {
    next.rows.push(new Array<string>(next.headers.length).fill(''));
  }
  return next;
}

/** Create an empty table (default 3 columns x 2 body rows). */
export function createEmptyTable(
  bodyRows = 2,
  columns = 3,
  startLine = -1,
  endLine = -1,
): MarkdownTable {
  const cols = Math.max(1, Math.floor(Number.isFinite(columns) ? columns : 3));
  const rowCount = Math.max(1, Math.floor(Number.isFinite(bodyRows) ? bodyRows : 2));
  return {
    headers: new Array<string>(cols).fill(''),
    aligns: new Array<TableAlign>(cols).fill('none'),
    rows: Array.from({ length: rowCount }, () => new Array<string>(cols).fill('')),
    startLine,
    endLine,
  };
}

function escapeCell(value: string): string {
  const normalized = value.replace(/\r\n?|\n/g, ' ').trim();
  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '\\') {
      const next = normalized[i + 1];
      if (next === undefined || next === '\\' || next === '|') {
        out += '\\\\';
      } else {
        out += '\\';
      }
    } else if (ch === '|') {
      out += '\\|';
    } else {
      out += ch;
    }
  }
  return out;
}

function serializeAlign(align: TableAlign): string {
  switch (align) {
    case 'left':
      return ':---';
    case 'center':
      return ':---:';
    case 'right':
      return '---:';
    default:
      return '---';
  }
}

/**
 * Serialize a table as clean, deterministic GFM Markdown.
 * Literal pipes are escaped as `\|`, newlines become spaces, and columns are
 * normalized to the header count.
 */
export function serializeTable(table: MarkdownTable): string {
  const colCount = Math.max(1, table.headers.length);
  const headers = padCells(table.headers, colCount);
  const aligns = padAligns(table.aligns, colCount);
  const cellLine = (cells: readonly string[]): string =>
    `| ${cells.map(escapeCell).join(' | ')} |`;
  const rawLine = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const out: string[] = [
    cellLine(headers),
    rawLine(aligns.map(serializeAlign)),
  ];
  for (const row of table.rows) {
    out.push(cellLine(padCells(row, colCount)));
  }
  return out.join('\n');
}

function clampInsertIndex(atIndex: number | undefined, length: number): number {
  if (atIndex === undefined || !Number.isFinite(atIndex)) return length;
  const idx = Math.trunc(atIndex);
  return Math.max(0, Math.min(length, idx));
}

/** Insert an empty body row at `atIndex` (default: append). */
export function addRow(table: MarkdownTable, atIndex?: number): MarkdownTable {
  const next = normalizeShape(table);
  const index = clampInsertIndex(atIndex, next.rows.length);
  next.rows.splice(index, 0, new Array<string>(next.headers.length).fill(''));
  return next;
}

/** Remove body row at `index`, keeping at least one row. */
export function removeRow(table: MarkdownTable, index: number): MarkdownTable {
  const next = normalizeTable(table);
  if (next.rows.length <= 1) return next;
  if (!Number.isInteger(index) || index < 0 || index >= next.rows.length) return next;
  next.rows.splice(index, 1);
  return next;
}

/** Insert an empty column at `atIndex` (default: append). */
export function addColumn(table: MarkdownTable, atIndex?: number): MarkdownTable {
  const next = normalizeTable(table);
  const index = clampInsertIndex(atIndex, next.headers.length);
  next.headers.splice(index, 0, '');
  next.aligns.splice(index, 0, 'none');
  for (const row of next.rows) {
    row.splice(index, 0, '');
  }
  return next;
}

/** Remove column at `index`, keeping at least one column. */
export function removeColumn(table: MarkdownTable, index: number): MarkdownTable {
  const next = normalizeTable(table);
  if (next.headers.length <= 1) return next;
  if (!Number.isInteger(index) || index < 0 || index >= next.headers.length) return next;
  next.headers.splice(index, 1);
  next.aligns.splice(index, 1);
  for (const row of next.rows) {
    row.splice(index, 1);
  }
  return next;
}

/** Move the column at `from` to position `to` (both 0-based, inclusive range). */
export function moveColumn(table: MarkdownTable, from: number, to: number): MarkdownTable {
  const next = normalizeTable(table);
  const count = next.headers.length;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= count ||
    to < 0 ||
    to >= count ||
    from === to
  ) {
    return next;
  }
  const move = <T,>(arr: T[]): void => {
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
  };
  move(next.headers);
  move(next.aligns);
  for (const row of next.rows) {
    move(row);
  }
  return next;
}

/** Set a header cell value. */
export function setHeader(table: MarkdownTable, col: number, value: string): MarkdownTable {
  const next = normalizeTable(table);
  if (!Number.isInteger(col) || col < 0 || col >= next.headers.length) return next;
  next.headers[col] = value;
  return next;
}

/** Set a body cell value at `(row, col)`. */
export function setCell(
  table: MarkdownTable,
  row: number,
  col: number,
  value: string,
): MarkdownTable {
  const next = normalizeTable(table);
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(col) ||
    row < 0 ||
    row >= next.rows.length ||
    col < 0 ||
    col >= next.headers.length
  ) {
    return next;
  }
  next.rows[row][col] = value;
  return next;
}

/** Set the alignment for a column. */
export function setAlign(table: MarkdownTable, col: number, align: TableAlign): MarkdownTable {
  const next = normalizeTable(table);
  if (!Number.isInteger(col) || col < 0 || col >= next.headers.length) return next;
  if (!isTableAlign(align)) return next;
  next.aligns[col] = align;
  return next;
}
