# Littera Architecture

> **Nota (2026-12-06):** este documento descrevia o workspace Rust (`crates/*`, egui). O shell atual é **Wails v3 + Go + SolidJS** (`main.go`, `services/`, `backend-go/`, `frontend/`). Mantido como referência histórica.

Littera is a native, GPU-accelerated desktop IDE for **Typst (`.typ`)** and **Markdown (`.md`)** with an **embedded internal terminal**, combining:

1. **Littera's UI & layered Rust architecture** (`egui` + `wgpu` via `eframe`, Ribbon, 14 WCAG-verified themes, Command Registry, loopback control channel, and MCP server).
2. **Feathers (`feather-rs`) reliability & reader-first features** (atomic saves, crash recovery, file watching, Mermaid auto-correction, Reading Mode, Lightbox, Focus/Typewriter/Pomodoro, LanguageTool, Pandoc).
3. **Academic & Zettelkasten workbench** (`[[wikilinks]]`, backlinks, Zettel IDs, Tag Manager, BibTeX/CSL citations, multi-file publication projects, writing targets & statistics, snippets).

---

## Workspace Layout & Naming Convention

Littera is organized as a single Cargo workspace. **Every library crate is named `littera-<cratename>`** under `crates/<cratename>`, and executable binaries live under `apps/`.

```text
littera/
├── Cargo.toml                  # Workspace root (resolver = "3", Rust 2024)
├── crates/
│   ├── model/                  # littera-model          (L0)
│   ├── formats/                # littera-formats        (L1)
│   ├── text/                   # littera-text           (L1)
│   ├── math/                   # littera-math           (L1)
│   ├── diagram/                # littera-diagram        (L1)
│   ├── ink/                    # littera-ink            (L1) - freehand pen/stylus SVG ink
│   ├── ocr/                    # littera-ocr            (L1) - offline image OCR (ocrs + rten)
│   ├── onenote/                # littera-onenote        (L1) - pure-Rust .one / .onepkg reader
│   ├── voice-core/             # littera-voice-core     (L1) - optional local dictation core
│   ├── voice-runtime/          # littera-voice-runtime  (L2) - optional whisper-cli runtime
│   ├── input-language/         # littera-input-language (L1) - OS keyboard/IME language detection
│   ├── update/                 # littera-update         (L1) - release update checker
│   ├── typst/                  # littera-typst          (L1) - embedded Typst compiler & LSP
│   ├── editor/                 # littera-editor         (L1) - ropey + tree-sitter IDE buffer
│   ├── terminal/               # littera-terminal       (L1) - portable-pty + alacritty_terminal
│   ├── proofing/               # littera-proofing       (L1) - Hunspell + LanguageTool
│   ├── store/                  # littera-store          (L2) - notebooks + IDE workspace + recovery
│   ├── search/                 # littera-search         (L2) - full-text search & Quick Open
│   ├── pkm/                    # littera-pkm            (L2) - wikilinks, backlinks, tags, graph
│   ├── academic/               # littera-academic       (L2) - hayagriva CSL/BibTeX, Pandoc, projects
│   ├── writing/                # littera-writing        (L2) - targets, stats, Pomodoro
│   ├── import/                 # littera-import         (L3) - OneNote, DOCX/ODT/EPUB/HTML, Textbundle
│   ├── engine/                 # littera-engine         (L4) - Session & Command Registry
│   ├── mcp/                    # littera-mcp            (L5) - Model Context Protocol server
│   └── ui-egui/                # littera-ui-egui        (L6) - full Littera UI + IDE dock
├── apps/
│   ├── littera/                 # Desktop IDE & Notebook binary (eframe + wgpu)
│   ├── littera-cli/             # CLI & headless MCP runner
│   └── littera-setup/           # Installer / setup helper (Windows/desktop)
├── i18n/                       # 16-language localization tables (ported from Littera)
└── xtask/                      # Workspace gates (layers, ci, snapshots)
```

---

## Strict Layer Discipline

`cargo xtask layers` enforces a strict directed acyclic graph: a crate may only depend on crates in a lower layer, and **no crate below L6 may depend on `egui`, `eframe`, `wgpu`, `winit`, or `rfd`**. This guarantees headless testability, clean CLI/MCP automation, and a swappable UI layer.

| Layer | Crate | Responsibility |
|---|---|---|
| **L0** | `littera-model` | Shared vocabulary: document kinds (`.md`, `.typ`, `.html`, terminal, asset), node kinds, workspace/notebook paths, Zettel IDs, tab/pane IDs, settings schema, timestamps. Zero FS, zero UI. |
| **L1** | `littera-formats` | CommonMark + GFM parsing/serialization, HTML, YAML frontmatter, citations `[@key]`, footnotes, admonitions and image sizes (`syntax`). The `[[wikilinks]]`/`![[embeds]]`/`#tags` tokenizers live in `littera-pkm`, which owns the link index. |
| **L1** | `littera-text` | Shaped text runs, BiDi/RTL layout (`parley`), grapheme-to-pixel hit testing, and the keyword tokenizer + BM25 index (`keyword`) that `littera-store` and `littera-search` share. |
| **L1** | `littera-math` | Pure-Rust TeX math typesetter (`ratex-*`) emitting drawing primitives (glyphs, lines, paths). |
| **L1** | `littera-diagram` | Pure-Rust Mermaid renderer (`mermaid-rs-renderer`), Mermaid syntax auto-correction (ported from `feathers`), and native SVG chart blocks (`bar`/`line`/`pie`). |
| **L1** | `littera-ink` | Full Littera freehand ink & stylus pressure engine (pen/highlighter strokes serialized as clean SVG alongside pages). |
| **L1** | `littera-ocr` | Full Littera offline image OCR (`ocrs` + `rten`) for extracting searchable text from embedded pictures and printouts. |
| **L1** | `littera-onenote` | Pure-Rust reader for Microsoft OneNote `.one` section files and `.onepkg` cabinet packages (read-only, zero UI). |
| **L1/L2** | `littera-voice-core` (L1), `littera-voice-runtime` (L2, depends on voice-core) | Optional local dictation (`--features voice`, disabled by default) using user-supplied `whisper-cli`/models with review-before-insert and normal Undo. |
| **L1** | `littera-input-language`, `littera-update` | OS keyboard/IME language detection (for proofing/RTL) and non-intrusive release update checker. |
| **L1** | `littera-typst` | Embedded Typst compiler (`typst`, `typst-render`, `typst-svg`, `typst-pdf`), incremental virtual `World`, diagnostic mapping (file/line/col), and optional `tinymist` LSP client. |
| **L1** | `littera-editor` | Headless IDE text buffer (`ropey`), per-document undo/redo, multi-cursor/selection, `tree-sitter` syntax highlighting (`.typ`, `.md`, fenced code), snippet expansion, typewriter/focus-sentence range math. |
| **L1** | `littera-terminal` | Headless PTY + VT100/ANSI terminal emulator (`portable-pty` + `alacritty_terminal`), multi-session lifecycle, resize, scrollback, theme-mapped ANSI color table. |
| **L1** | `littera-proofing` | Local spellchecking (Hunspell dictionaries) and opt-in LanguageTool HTTP client with per-workspace ignore lists and rule toggles. |
| **L2** | `littera-store` | Unified local workspace & Littera notebook/section/page folder storage, atomic writes + `fs2` locks, versioned crash-recovery snapshots (`session-v1.json`), `notify` file watcher, safe system trash (`trash`). |
| **L2** | `littera-search` | Bounded cancellable full-text search (1,000 matches / 10,000 files, skips >5 MiB), regex, tag/folder filters, replace-in-files with confirmation, Quick Open fuzzy index. |
| **L2** | `littera-pkm` | Reverse index for `[[wikilinks]]`, linked & unlinked backlinks, global Tag Manager (`#tags`), Zettel timestamp IDs, local/workspace link graph, safe link-rewriting on file rename. |
| **L2** | `littera-academic` | Pure-Rust bibliography & CSL engine (`hayagriva`) supporting BibTeX/CSL-JSON/Zotero/JabRef, Crossref DOI lookup, Pandoc sidecar runner (DOCX/LaTeX/ODT/EPUB/import), multi-file publication projects. |
| **L2** | `littera-writing` | Live word/char/reading-time counters, per-file & daily Writing Targets, historical writing stats, Pomodoro timer state machine. |
| **L3** | `littera-import` | Importers for OneNote (`.one`/`.onepkg`), DOCX/ODT/EPUB/HTML (via Pandoc), and Textbundle. |
| **L4** | `littera-engine` | `Session` state and the central **Command Registry** (`CommandSpec`). Catches panics as `EngineError::Panicked` so a command bug never crashes the app. |
| **L5** | `littera-mcp` | Model Context Protocol server exposing the Command Registry headlessly or attached to a live window. |
| **L6** | `littera-ui-egui` | Littera-faithful UI on `egui` + `wgpu`, with `egui_dock` IDE tabs/splits, Ribbon, 14 WCAG-verified themes, PDF viewer (`hayro`), visual snapshot tests (`egui_kittest`). |

---

## Everything Is a Command

Following Littera's pattern, every user-visible action is registered as a `CommandSpec` in `littera-engine` with:
- A stable ID (e.g., `doc.open`, `doc.save`, `typst.compile`, `typst.export_pdf`, `terminal.new`, `pkm.rename_with_links`, `writing.toggle_zen`, `theme.set`).
- Typed parameters and a human-readable label.
- Shared dispatch across the **Ribbon**, **Quick Access Toolbar**, **Command Palette (`Ctrl+K`)**, **keyboard shortcuts**, **`littera-cli`**, the **loopback control channel (`littera --control PORT`)**, and **`littera-mcp`**.

Programmatic callers never block on modal OS dialogs.

---

## State, Safety, and Recovery

Ported and unified from `feathers` (`src-tauri/src/workspace.rs` & `watching.rs`) into `littera-store`:
- **Atomic writes & file locks:** Writes flush to a temporary file in the target directory and atomically rename; `fs2` locks and disk fingerprints prevent silent overwrites when external tools edit a file.
- **Versioned crash recovery:** `session-v1.json` is written after 500 ms of idle time and before saves/quits. Corrupt session files are copied aside and reported rather than silently discarded.
- **Safe deletion:** Deletions use the OS trash (`trash`) and reject currently dirty/open buffers without confirmation.
- **External change watching:** `notify` watches active workspaces and notifies open tabs when disk content changes.

---

## Rendering & Performance Principles

- **GPU-accelerated native binary:** Single Rust executable rendered through `egui` + `wgpu` - no Electron, no WebView, no Node.js runtime.
- **Off-UI-thread compilation & indexing:** Typst compilation, Markdown parsing, `tree-sitter` reparsing, search, PKM backlink indexing, and PTY I/O run on background worker threads; the UI thread only swaps immutable snapshots/textures.
- **Visual & contrast verification:** Automated contrast checks (`every_theme_is_readable`) and `egui_kittest` GPU snapshots verify UI fidelity on every CI run.

See also:
- [UI Design & Visual Fidelity](ui-design.md)
- [Typst IDE Specification](typst-ide.md)
- [Internal Terminal Specification](terminal.md)
- [Roadmap](roadmap.md)
