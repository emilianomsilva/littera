# Phase 1 & 3 Features (Single-User Roadmap)

This document records the Phase 1 (professional Typst) and Phase 3 (advanced
Markdown) features implemented on the current Wails + Go + SolidJS stack.

## Phase 1 — Typst

### Project main-file compilation with unsaved overlays
- A publication project is a folder with `.littera-project.json`; its `main`
  field can point to a Typst entry file (set via **Project Properties…** in a
  project folder's context menu).
- When a project `main` is configured and the project root is authorized, live
  preview (`TypstSvg`), PDF export and SVG/PNG export compile from that main
  file. All unsaved open buffers inside the project root are overlaid in a
  bounded temporary shadow tree (hardlinks/copies, max 5000 files / 100 MiB)
  so `#include`/`#import`/images/bibliography resolve as in a normal project
  build while original files on disk are never modified.
- Files outside the project root are ignored for overlays; path escapes and
  symlink escapes are rejected by `pkg/typst`/`pkg/project`.

### SVG and PNG page export
- Export popover for `.typ` documents now offers:
  - Typst PDF (existing)
  - SVG pages (`.svg`)
  - PNG at 96 / 144 / 300 DPI
- Single-page output writes exactly the chosen destination path; multi-page
  output writes sibling files suffixed `-01`, `-02`, … (e.g. `out-01.png`).
  Each destination is re-authorized with `authorizeSafeDest` and written
  atomically.
- Core/API: `TypstExportPages(path, content, dest, format, ppi)` via Wails and
  `POST /v1/typst/export-pages`.

### Project properties modal
- **Project Properties…** context-menu entry on project folders opens a modal
  to edit title, main file, ordered chapters (`.md`/`.typ`), CSL style,
  template, PDF engine and bibliography files.
- Paths are normalized to project-relative forward-slash paths; absolute paths
  outside the root and `..` components are rejected before saving via
  `ProjectSave`.

### Optional `tinymist` LSP integration
- Host binary lookup: `tinymist` on `PATH`, or `LITTERA_TINYMIST_BIN` (with
  optional `LITTERA_TINYMIST_ARGS`, default `lsp`). Nothing is downloaded or
  started unless a Typst LSP action is used. `Typst Lsp Status` checks
  availability without starting the server.
- Backend client (`pkg/tinymist`): JSON-RPC over stdio with `Content-Length`
  framing, initialize/initialized handshake, document sync (`didOpen`/
  `didChange` full text), server-request replies, timeouts/cancellation,
  restart after crash, and bounded shutdown.
- Core/HTTP/Wails methods: `TypstLspStatus`, `TypstLspComplete`,
  `TypstLspHover`, `TypstLspDefinition`, `TypstLspFormat`.
- Editor integration (Typst files only, when tinymist is available):
  - Completion via CodeMirror autocomplete (debounced/coalesced, abort on doc
    change; handles completion lists, docs, insertText, snippets cleaned).
  - Hover documentation tooltip (`hoverTooltip`, text-safe).
  - `F12` go-to-definition (same file jumps and centers; other files open via
    `littera:open-path-line`).
  - Formatting: `Shift+Alt+F`, `Ctrl/Cmd+Shift+F`, or command palette
    **Typst: Format Document (tinymist)**.

## Phase 3 — Advanced Markdown

### Math and Mermaid in preview
- KaTeX renders `$...$` inline and `$$...$$` display math in the Markdown
  preview, skipping code/pre/script/style and existing KaTeX nodes, respecting
  escaped `\$`, and avoiding currency false positives.
- Mermaid renders fenced ` ```mermaid ` blocks from both backend Goldmark HTML
  and the local fallback parser, using lazy-loaded libraries, strict security
  mode, dark/light theme re-rendering, unique block IDs, stale-result guards,
  and a plain-text fallback on render errors.
- Both libraries are dynamic imports; the app main bundle does not preload
  KaTeX or Mermaid chunks.

### Preview parity and scroll synchronization
- Local/relative images in the side preview resolve through the backend
  image endpoint (`ImagesRead`, document-folder confined) to data URLs —
  the same resolution the editor uses.
- Preview DOM transforms (`markdownEnhance.ts`) bring the preview to editor
  parity for admonitions, Pandoc spans/fenced divs, `==highlight==` and
  citation chips, which Goldmark alone does not render.
- Scroll sync is bidirectional and caret-driven: the editor caret anchors
  the preview to the heading at/above the caret line (headings are stamped
  with their source line), with proportional wheel mirroring as fallback and
  echo suppression so the panes never fight each other.

### Interactive Markdown table editor
- New pure table model (`frontend/src/tableModel.ts`) parses GFM tables at the
  cursor (alignments, escaped pipes, fenced-code exclusion) and serializes
  deterministic GFM.
- **Table: Edit Table at Cursor** (command palette) or **Edit table at
  cursor…** in the table popover opens a modal grid where cells, rows, columns
  and column alignment can be changed/reordered; Apply replaces the table in
  the editor as one undoable change. With no table at the cursor a new 3×2
  table can be inserted.

### Inline WYSIWYG editor (Zettlr "preview mode")
Markdown documents open in **Preview (WYSIWYG)** rendering mode by default,
matching Zettlr's editor; **Raw** shows the plain Markdown syntax with the
same highlighting. The rendering mode is shown in the status bar
(`Rendering: Preview` / `Rendering: Raw`) and can be toggled from there, the
View menu, the toolbar Pilcrow button, the Command Palette
(**View: Toggle Markdown WYSIWYG Preview**) and Preferences → Editor.

- **CodeMirror layer (`frontend/src/wysiwyg/`):** a custom CodeMirror 6
  decoration/widget layer ported from Zettlr's renderer architecture. Every
  widget hides whenever a selection touches its source range, revealing the
  Markdown for editing; headings and horizontal rules reveal when the cursor is
  adjacent, and clicking a rendered widget selects its source.
- **Parser extensions (`parser.ts`, `parserExtensions.ts`):** GFM base
  (tables, tasks, strikethrough, sub/superscript, emoji) plus YAML
  frontmatter, inline/block math, `==highlight==`, wikilinks `[[link|alias]]`,
  `#tags`, footnotes, admonitions `> [!NOTE]`, citations `[@key]` / `@key`,
  and Pandoc attributes, bracketed spans and fenced divs.
- **Renderers (`renderers/`):**
  - Headings: hide `# ` marks; Zettlr heading scale (`2em`, `1.8em`, `1.5em`,
    `1.3em`, `1em`).
  - Emphasis: hide `**`/`*`/`~~`/`==` marks, escape backslashes, inline/fenced
    code marks and info strings, footnote brackets, blockquote `>` marks (with
    left accent bar wrapper), and replace bullet markers with `•`.
  - Links: show the label of `[label](url)` and hide link targets; render
    `[[target|alias]]` as the alias (or target) with wikilink navigation
    (`Ctrl/Cmd/Alt+click`).
  - Images: real `<figure>` previews resolved through the Go backend
    (`/v1/images/read`, document-folder confined), editable captions, size
    badge, open-externally control, Pandoc `width`/`height` attributes, and
    broken-image fallback.
  - Math: KaTeX-rendered `$…$` inline and `$$…$$` display equations.
  - Mermaid: fenced `mermaid` code blocks rendered to SVG (lazy-loaded,
    theme-aware, safe fallback).
  - Tasks: clickable checkboxes that toggle `[ ]` / `[x]`.
  - Citations: styled citation chips (error style for unknown keys in the
    workspace bibliography).
  - Tables: styled HTML table widget with column alignment; click to edit raw
    or use the existing table modal.
  - Admonitions: callout boxes with per-type colors and custom titles.
  - Horizontal rules: `<hr>` replacement.
  - Pandoc: bracketed spans (`.mark`, `.underline`, `.smallcaps`, arbitrary
    classes/attributes) and fenced-div wrappers.
  - Iframes: safe click-to-render placeholder with sandboxed frame.
  - Persistent marks: inline-code background, fenced-code block background,
    super/subscript.
  - Frontmatter: the leading YAML block renders as a metadata card in the
    side preview / print output, with tag chips wired to tag search.
  - Multi-cursor editing: Ctrl/Cmd+click adds a cursor, Ctrl/Cmd+Alt+↑/↓ adds
    one above/below, Alt+drag makes a rectangular selection; formatting
    commands wrap every selection. (Ctrl/Cmd/Alt+click on a wikilink, tag or
    URL still opens it instead of adding a cursor.)
- **Options:** Preferences → Editor exposes the Preview/Raw selector, "Show
  Markdown syntax when the cursor is adjacent" and per-element render toggles
  (headings, emphasis/lists/blockquotes, links, images, math, tasks,
  citations, tables, admonitions, horizontal rules, Pandoc, iframes). Options
  persist in `localStorage` (`littera.wysiwyg.v1`).
- **Theming:** `frontend/src/wysiwyg.css` uses Littera's theme CSS variables
  (`--accent`, `--editor`, `--strong`, `--panel`, …) so all Light/Dark city
  themes follow automatically.

## Evaluated and deferred

### Bidirectional Typst preview↔source synchronization
Evaluated and deferred. `typst compile --format svg` emits glyph outlines and
paths without source spans, so click-in-preview-to-line requires either an
embedded compiler with span tracking or tinymist's preview server/source map.
Current navigation already provides diagnostics click-to-line, `F12`
go-to-definition, and the TOC outline. Revisit if tinymist's preview server is
integrated for a dedicated editor surface.

## Verification

- `./scripts/verify.sh` runs frontend typecheck/build, backend `go vet`,
  race tests (including `pkg/tinymist`, `pkg/typst`, `pkg/project`, `pkg/core`
  integration tests with real Typst and a fake LSP server), services tests,
  root Wails build, and the performance smoke harness.
