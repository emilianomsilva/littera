# Typst IDE Specification (`littera-typst` & `littera-editor`)

Littera treats **Typst (`.typ`)** as a first-class document and programming format alongside Markdown, powered by an embedded pure-Rust compiler and optional `tinymist` LSP integration.

---

## 1. Embedded Compilation Engine (`littera-typst`)

- **Zero external dependency required:** Uses the official Rust crates (`typst`, `typst-render`, `typst-svg`, `typst-pdf`) compiled directly into `littera-typst`.
- **Incremental `World` implementation:**
  - Resolves workspace files, relative imports, images, and `.bib`/`.yml` bibliography files from live in-memory buffers (unsaved edits compile immediately without writing to disk).
  - Loads system fonts + bundled fallback fonts (`typst-kit` / fontdb) cached once per session.
  - Supports Typst `@preview/...` package resolution with local cache (offline-first when cached; opt-in download when online).
- **Non-blocking worker thread:** Keystrokes debounce (~80-150 ms) and trigger incremental compilation on a dedicated worker thread; stale compilations are superseded cleanly so typing stays at 60-120 FPS.
- **Structured diagnostics:** Compiler errors and warnings are mapped to `(file, byte_span, line, col, severity, message, hints)` and surfaced in:
  1. Inline squiggles and gutter icons in the editor.
  2. A collapsible **Diagnostics** panel/popover with click-to-jump.
  3. Statusbar build indicator (`✓ Compiled in 18 ms` / `⚠ 2 warnings` / `✕ 1 error`).

---

## 2. Editing Experience (`.typ` in `littera-editor`)

- **Rope-backed buffer (`ropey`):** Handles large multi-chapter Typst documents without input lag.
- **Syntax highlighting (`tree-sitter-typst`):** Distinguishes markup mode (`= Heading`, `*bold*`, `_emph_`), math mode (`$ ... $`), and code mode (`#let`, `#set`, `#show`, `#import`, functions, strings, comments), mapped exclusively to Littera `Tokens`.
- **IDE ergonomics:** Line numbers, current-line highlight, bracket/delimiter matching, auto-indent, comment toggling (`Ctrl+/`), snippets (`#figure`, `#table`, `#bibliography`, equations), and Find & Replace.
- **LSP Integration (Phase 3 - `tinymist` opt-in/bundled):**
  - Autocomplete for Typst stdlib functions, local `#let` bindings, `@label` cross-references, `@citekey` citations, and file paths.
  - Hover documentation, go-to-definition, signature help, and formatting (`typstyle`).

---

## 3. Live Preview & Synchronization

- **Paginated GPU preview:** Compiled pages render via `typst-render` (HiDPI-aware bitmaps uploaded as `egui::TextureHandle`) or `typst-svg` for crisp zooming.
- **Preview controls:** Continuous scroll or single-page view, zoom (`Fit Width`, `Fit Page`, `50%-400%`), page counter/jumper, and optional **inverted dark preview** toggle (so bright white pages don't glare in dark themes while preserving true colors on export).
- **Two-way sync (Jump-to-Source / Jump-to-Preview):**
  - Clicking in the preview jumps the editor caret to the corresponding source span (`typst` span mapping).
  - Moving the editor caret scrolls the preview smoothly to the corresponding page/position.
- **PDF inspection:** Exported PDFs (and external PDF attachments) can also be viewed directly inside a tab via Littera's pure-Rust `hayro` PDF renderer.

---

## 4. Export & Multi-File Projects

- **Native Typst exports (zero external tools):**
  - **PDF** (`typst-pdf`) with embedded fonts, outlines/bookmarks, and metadata.
  - **SVG** (per-page vector export).
  - **PNG** (configurable DPI).
- **Typst Ribbon tab:** Quick actions for `Compile`, `Export PDF`, `Export SVG/PNG`, `Insert Figure`, `Insert Table`, `Insert Equation`, `Insert Citation`, `Set Main File` (for multi-file projects where `chapters/ch1.typ` compiles through `main.typ`).
- **Bibliography synergy:** Shares `littera-academic` (`.bib` / CSL-JSON / DOI lookup) so the same bibliography workflow works seamlessly in both `.typ` (`#bibliography("refs.bib")`, `@key`) and `.md` (`[@key]`).
