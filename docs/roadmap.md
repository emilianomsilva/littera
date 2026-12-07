# Implementation Roadmap

> **Nota (2026-12-06):** este roadmap descrevia o workspace Rust (`crates/*`, egui). O shell atual é **Wails v3 + Go + SolidJS** (`main.go`, `services/`, `backend-go/`, `frontend/`) — sem Rust/Tauri. Mantido como referência histórica.

This roadmap tracks the transformation of **Littera** into a native Rust (`egui` + `wgpu`) IDE for `.typ` and `.md` with an internal terminal, preserving Littera's visual polish and integrating Feathers capabilities.

---

## Status

Last reviewed 2026-12-04. "Done" means built, tested and reachable from the Command Registry (so from the CLI and MCP) and,
where the spec asks for a screen, from the IDE window (`littera --ide FOLDER`, `Ctrl+Shift+O`, or opening a `.typ` or loose `.md` file).

| Phase | Status |
|---|---|
| 0 Legacy baseline | Done. The Tauri/Svelte prototype stays under `src-tauri/` and `src/`, outside the workspace gates, until its behaviour tests are ported (see Backlog). |
| 1 Port + dock | Done: the port is green (layers, clippy, tests); `egui_dock` hosts documents, terminals, the Typst preview and Diagnostics as tabs and splits; atomic saves, `session-v1.json` recovery and external-change banners work per tab. |
| 2 Editor + Typst | Done except the contextual Ribbon tab and a dedicated CI benchmark: `littera-editor` is wired to the window (syntax colours, line numbers, squiggles, comment toggle, auto-indent, snippets, typewriter, focus sentence); `littera-typst` compiles unsaved buffers on a worker thread, maps diagnostics, provides bidirectional preview↔source span sync (`SyncMap`), optional `tinymist` LSP (`LspClient` + `typstyle` fallback for completion, hover, definition and formatting), and exports PDF, SVG and PNG. |
| 3 Markdown / Reading Mode / Images | Done except Textbundle and performance benchmarks: Markdown preview split with scroll sync, Reading Mode (Paper/Sepia/Dark Slate surfaces, progress bar, floating contents, footnote popover, `Esc`), Lightbox, image paste/drop with SHA-256 deduplication into `assets/`, broken-image badge with Retry, diagram toolbar, and self-contained HTML export are built in `crates/ui-egui/src/ide/markdown.rs` and `crates/academic/src/html.rs`. |
| 4 Terminal | Done: a PTY tab with the theme's ANSI colours, selection, scrollback, resize, split below and right, and the consent rule for automation. |
| 5 PKM / Writing / Proofing | Done except 1 MiB 60 FPS measurement: commands, cores and side panels (`crates/ui-egui/src/ide/panels.rs`: Backlinks with unlinked mentions and Link button, Tag Manager, Link Graph, Find in Files, Orthography with status-bar issue pill, and Rename-with-links dialog) are built. |
| 6 Academic / LSP / Release | `littera-academic` (hayagriva, CSL styles, Crossref, Pandoc, projects, self-contained HTML), the `[@` citation picker in the editor, and hoverable citations in the Markdown preview are done. `tinymist` is not. CI and release workflows build `.deb`, `.rpm`, `.AppImage`, `.msi` and `.dmg`; the last two have never run. |

### Backlog

What is left, by phase. Each item names the spec that defines it.

**Phase 2 / `docs/typst-ide.md`:** a Ribbon tab `Typst` (the window has a toolbar that shows Typst actions for a Typst document, but the Ribbon is still the notebook one); a dedicated benchmark job in CI (the warm-compile test in `littera-typst` is the current timing check).

**Phase 3 / `docs/reading-mode.md`, `docs/images.md`, `docs/diagrams.md`:** Textbundle import and export; bounded LRU eviction verification for the image texture cache.

**Phase 4 / `docs/terminal.md`:** middle-click paste (egui gives no access to the selection clipboard); IME input; a test that no shell survives closing the
app on Windows (ConPTY); `Ctrl+Shift+V` is left to the platform's paste event.

**Phase 5 / `docs/pkm-links.md`, `docs/writing-focus.md`:** Typewriter, Focus Sentence and Zen measured at 60 FPS on a 1 MiB document.

**Phase 6 / `docs/academic-export.md`:** HTML publishing profile integration in `.littera-project.toml`.

**Shell / `docs/ui-design.md`:** the scroll position of each tab is not kept in `session-v1.json` (the unsaved text is); in the IDE `Ctrl+K` is the Command
Palette, while the notebook window keeps `Ctrl+K` for its Link dialog, as before; the title band's theme switcher and a File screen with `.typ` and `.md` templates for the IDE (the notebook window has both);
the Ribbon's contextual `Typst` and `Terminal` tabs; the remaining `Color32::*` literals in `ui-egui` outside `theme.rs`, `colour_picker.rs` and
`textcolour.rs`, to move into `Tokens` or to document as exceptions; golden screenshots and a visual regression job; translations of the 72 `ide.*`
strings into the 13 non-English languages (they read in English until then); live control: an MCP or `--control` command that returns a `UiEffect` (open a tab,
split a terminal) is not yet carried out by a running window.

**Acceptance criteria not yet measured (`docs/vision.md`):** a 1 MiB Markdown file with 20 Mermaid diagrams and 50 images at 60 FPS; the Lightbox
opening in under 50 ms; `yes | head -n 50000` in the terminal; idle CPU near zero with a terminal open (the terminal tab looks again every 40 ms while it is
visible, because its reader thread cannot wake the window).

**Release / `docs/testing.md`:** coverage measurement; the first run of the Windows and macOS packaging; signing and notarisation.

**Housekeeping:** `littera-update` carries about 14,600 lines for the Craft suite that Littera does not use; the legacy tests in `tests/*.test.ts` are
to be ported to Rust (most behaviour already is: Pomodoro, writing statistics, citations, snippets, quick open, search and replace, focus sentence and
typewriter, backlinks, charts, Mermaid; not ported: the Svelte store tests); then `src-tauri/`, `src/`, `package.json` and the npm configuration go;
`app.rs` (21,000 lines) is to be split, which the IDE avoided by living in `crates/ui-egui/src/ide/`.

---

## Phase 0 - Legacy Baseline & Reference Audit (Done)

- Feathers v0.1.x prototype (Tauri v2 + Svelte 5 + Rust) validated core algorithms and safety guarantees:
  - Rust backend: atomic saves + `fs2` locks + `session-v1.json` crash recovery (`workspace.rs`), `notify` file watching (`watching.rs`), Mermaid auto-correction (`mermaid.rs`), Pandoc sidecar (`pandoc.rs`).
  - Frontend specs & prototypes: Reading Mode, Lightbox, Mermaid/Charts, PKM links/backlinks/graph, Focus/Typewriter/Pomodoro/LanguageTool, Citations/Export.
- Reference architectures audited (`references/littera-main.zip`, `references/upstream-editor.zip`).
- Full documentation updated for the `littera-*` Rust workspace.

---

## Phase 1 - Complete Littera Port (`littera-*`) & IDE Dock Foundation (P0)

**Goal:** 100% functional port of Littera renamed to `littera-*` with every existing Littera capability intact, extended with `egui_dock` IDE tabs/splits and Feathers' file safety layer.

- **Crates:** Full Littera port (`littera-model`, `littera-formats`, `littera-text`, `littera-math`, `littera-diagram`, `littera-ink`, `littera-ocr`, `littera-onenote`, `littera-voice-core`, `littera-voice-runtime`, `littera-input-language`, `littera-update`, `littera-proofing`, `littera-search`, `littera-store`, `littera-import`, `littera-engine`, `littera-mcp`, `littera-ui-egui`, `apps/littera`, `apps/littera-cli`, `apps/littera-setup`, `xtask`).
- **Deliverables:**
  1. Port the complete Littera Cargo workspace, renaming every crate to `littera-*` and preserving `cargo xtask layers`, `vendor/` patches, `i18n/` (16 languages), `assets/` (fonts, stickers, models), and `--features voice`.
  2. Preserve 100% of Littera's UI & features: Title Band, Quick Access Toolbar, contextual Ribbon, File screen, 14 WCAG-verified themes (`every_theme_is_readable`), colored notebooks/sections/nested pages, movable page containers, freehand ink (`littera-ink`), offline OCR (`littera-ocr`), visual tags, stickers, PDF printout (`hayro`), OneNote `.one`/`.onepkg` import, `< >` page source view, `--control PORT`, and `littera-mcp`.
  3. Integrate `egui_dock` into `littera-ui-egui` as the central multi-tab/split host supporting heterogeneous tab types (Littera page, `.typ` IDE, `.md` IDE, PDF, Terminal, Graph).
  4. Merge Feathers' `workspace.rs` (atomic writes, `fs2` locks, `session-v1.json` crash recovery, safe OS trash) and `watching.rs` (`notify`) into `littera-store`, enabling both Littera notebooks and free-form IDE project folders.
- **Acceptance:** All ported Littera tests, `every_theme_is_readable`, `cargo xtask layers`, and `egui_kittest` snapshots pass; app boots natively on `wgpu` with Littera's full feature set plus `egui_dock` tabs and safe file watching.

---

## Phase 2 - IDE Code Editor & Typst Engine (P0)

**Goal:** Full `.typ` editing, real-time embedded compilation, paginated preview, and native PDF/SVG/PNG export.

- **Crates:** `littera-editor`, `littera-typst`.
- **Deliverables:**
  1. Build `littera-editor` on `ropey` + `tree-sitter` (`.typ`, `.md`, and fenced code languages), with line numbers, undo/redo, selection, Find & Replace, bracket matching, and token-based theming.
  2. Build `littera-typst` on `typst`, `typst-render`, `typst-svg`, `typst-pdf` with an incremental in-memory `World` (unsaved buffers compile live) and off-thread debounced compilation.
  3. Build Typst preview pane in `littera-ui-egui`: paginated GPU textures, zoom/fit controls, dark-preview invert toggle, click-to-jump source sync, and inline/gutter diagnostics.
  4. Wire `Typst` Ribbon tab (`Compile`, `Export PDF`, `Export SVG/PNG`, `Set Main File`, insert helpers) and `hayro` PDF viewer tab.
- **Acceptance:** Editing a multi-file `.typ` document compiles incrementally in <100 ms on warm cache, displays inline diagnostics on syntax errors without freezing typing, syncs clicks to source, and exports valid PDF/SVG/PNG with zero external binaries.

---

## Phase 3 - Markdown Parity, Reading Mode, Math, Diagrams & Images (P0)

**Goal:** Surpass Feathers for daily Markdown reading and authoring using pure-Rust renderers.

- **Crates:** `littera-formats`, `littera-math`, `littera-diagram`.
- **Deliverables:**
  1. Port Littera's `formats`, `math` (`RaTeX`), and `diagram` (`mermaid-rs-renderer`), and integrate Feathers' Mermaid auto-correction (`mermaid.rs`) + native SVG chart blocks (`bar`/`line`/`pie`).
  2. Implement Markdown split preview and **Reading Mode** (`docs/reading-mode.md`): `65-75ch` typography, paper/sepia/dark reading surfaces, reading progress bar, floating TOC, two-way scroll sync, footnote popovers, admonitions.
  3. Implement **Images & Lightbox** (`docs/images.md`): lazy GPU textures, `figure/figcaption`, `![[img|600]]` sizing, paste/drop to attachments folder with hash dedup, keyboard-accessible Lightbox zoom/pan/gallery.
  4. Implement **Diagram Toolbar** (`docs/diagrams.md`): hover zoom/fit/100%, copy/export SVG/PNG, theme-aware rerendering, collapsible error callout with show-source.
- **Acceptance:** 1 MiB Markdown doc with 20 Mermaid diagrams and 50 images scrolls smoothly at 60 FPS; Lightbox and TOC are keyboard-navigable; HTML/PDF exports are self-contained.

---

## Phase 4 - Embedded Internal Terminal (P0)

**Goal:** Native interactive terminal inside IDE tabs and split panes.

- **Crates:** `littera-terminal`, `littera-ui-egui::terminal_view`.
- **Deliverables:**
  1. Implement `littera-terminal` using `portable-pty` + `alacritty_terminal` with async PTY reader threads and clean process-group teardown.
  2. Implement `egui` grid renderer with full ANSI color/attribute support, cursor styles, scrollback, mouse selection, clipboard, and dynamic `(cols, rows)` resize.
  3. Map terminal ANSI palette dynamically to all 14 Littera themes.
  4. Register `terminal.*` commands in `littera-engine` (`Ctrl+\``, Ribbon → Terminal, open in workspace root or active file folder).
- **Acceptance:** `vim`, `htop`, `git diff`, and `cargo test` run cleanly inside a tab or bottom split; resizing reflows smoothly; closing tab/app leaves zero orphan shells.

---

## Phase 5 - Zettelkasten PKM, Writing Focus & Proofing (P1)

**Goal:** Full knowledge management and distraction-free writing suite.

- **Crates:** `littera-search`, `littera-pkm`, `littera-writing`, `littera-proofing`.
- **Deliverables:**
  1. `littera-search`: bounded cancellable full-text search (regex, `#tag` & folder filters, replace-in-files with confirmation) + fuzzy Quick Open.
  2. `littera-pkm`: `[[wikilinks]]`, `![[embeds]]`, `#tags` global **Tag Manager**, Zettel timestamp IDs, **Backlinks** (linked + unlinked mentions with one-click link), safe workspace-wide link update on rename, and interactive **Link Graph** tab.
  3. `littera-writing`: Zen mode (`F10`), Typewriter mode (`F8`), Focus Sentence dim (`F7`), live counts, **Writing Targets** (per-file & daily goals), historical writing statistics, **Pomodoro** timer, and **Snippets** with placeholders.
  4. `littera-proofing`: local Hunspell spellcheck + opt-in **LanguageTool** client with orthography panel, per-workspace ignore list, and rule toggles.
- **Acceptance:** 1,000-note vault updates backlinks in <500 ms and Quick Open in <100 ms; Typewriter/Zen stay at 60 FPS; disabled LanguageTool performs zero network calls.

---

## Phase 6 - Academic Publishing, Typst LSP, MCP & Release Hardening (P1)

**Goal:** End-to-end academic publication pipeline, IDE intelligence, agent automation, and multi-platform releases.

- **Crates:** `littera-academic`, `littera-import`, `littera-mcp`.
- **Deliverables:**
  1. `littera-academic`: Pure-Rust bibliography & CSL rendering via **`hayagriva`** (BibTeX, CSL-JSON, Zotero/JabRef files), Crossref DOI one-click lookup, Pandoc sidecar (DOCX/LaTeX/ODT/EPUB/import), and **Multi-File Publication Projects** (for both Typst and Pandoc).
  2. Optional **`tinymist` LSP** integration in `littera-typst` for Typst autocomplete, hover docs, go-to-definition, and formatting.
  3. `littera-mcp`: expose `littera-engine` Command Registry over MCP (headless or live window) + `littera-cli` automation.
  4. `littera-import`: OneNote (`.one`/`.onepkg`), DOCX/ODT/EPUB/HTML, and Textbundle importers.
  5. Multi-platform CI/CD packaging (Linux `.deb`/`.rpm`/`.AppImage`, Windows `.msi`, macOS `.dmg`), OS file associations (`.typ`, `.md`), and visual snapshot regression gate.
- **Acceptance:** A document with citations, math, Mermaid, and images exports cleanly to PDF (Typst), HTML, and DOCX (Pandoc); MCP drives commands without UI hangs; all platform bundles pass smoke tests.
