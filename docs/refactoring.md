# Migration & Safety Notes (`feathers` → `littera`)

This document records the transition from the initial **Feathers v0.1.x** prototype (Tauri v2 + Svelte 5 + TypeScript + CodeMirror 6) to the **Littera** native Rust workspace (`egui` + `wgpu`), ensuring zero loss of data-safety guarantees or validated behavior.

---

## 1. What Moves Directly from `feathers` (Rust Backend)

The existing `src-tauri/src/` modules already contain battle-tested Rust logic that ports directly into the new `littera-*` workspace crates (stripping only the `tauri::command` wrappers):

| Legacy Module (`src-tauri/src/`) | Target Crate | Preserved Guarantees |
|---|---|---|
| `workspace.rs` | `littera-store` | Atomic temp-file + rename saves, `fs2` file locks, disk fingerprint conflict detection, versioned `session-v1.json` crash recovery (500 ms idle), safe OS trash (`trash`), symlink-safe canonical paths. |
| `watching.rs` | `littera-store` | `notify`-based external modification watcher with debounced change events per open document. |
| `mermaid.rs` | `littera-diagram` | Deterministic Mermaid syntax normalization and auto-correction before pure-Rust rendering. |
| `pandoc.rs` | `littera-academic` | Shell-free Pandoc invocation, format allow-lists, 10 MiB caps, temp-file hygiene, `--extract-media` handling for DOCX/ODT/LaTeX/EPUB export and import. |
| `commands/files.rs`, `commands/tabs.rs` | `littera-engine` | Scoped file operations, single-owner document registry, tab lifecycle semantics. |

---

## 2. What Is Replaced by Native Rust Crates

| Legacy Frontend Layer (TS/Svelte) | Native Rust Replacement (`littera-*`) |
|---|---|
| Svelte 5 + CSS WebView | `littera-ui-egui` (Littera Ribbon + 14 WCAG-verified themes + `egui_dock`) |
| CodeMirror 6 | `littera-editor` (`ropey` + `tree-sitter` for `.typ`, `.md`, fenced code) |
| Marked + DOMPurify | `littera-formats` (CommonMark + GFM + frontmatter + wikilinks/citations AST) |
| KaTeX (JS) | `littera-math` (`ratex-*` pure-Rust TeX math typesetter) |
| Mermaid (JS) | `littera-diagram` (`mermaid-rs-renderer` pure-Rust renderer) |
| Browser Print Dialog | `littera-typst` (`typst-pdf`) + `hayro` PDF viewer + HTML/Pandoc export |
| Web Workers (`markdown.worker.ts`, `metadata.worker.ts`) | Native Rust worker threads (`std::thread` / `crossbeam` channels) |
| `localStorage` prefs/goals | Versioned settings/stats JSON in platform app-data directory (`littera-store`) |

---

## 3. State, Recovery, and Data-Safety Invariants

All safety invariants established in Feathers remain mandatory in `littera-store`:
1. **Atomic saves & conflict protection:** Never truncate user files in place. If the on-disk fingerprint changed since the last read/save, prompt for **Reload**, **Overwrite**, or **Save As**.
2. **Crash recovery (`session-v1.json`):** Written after 500 ms of idle time and before saves/quit. Corrupt recovery files are copied aside and reported; recovered drafts are compared against disk rather than blindly marked clean.
3. **Bounded search:** `littera-search` remains cancellable, capped at 1,000 matches / 10,000 files, skips files >5 MiB, and ignores `.git`, `node_modules`, `target`, `dist`, and symlinks.
4. **Safe deletion:** Uses the OS trash (`trash`) and refuses to delete open/dirty buffers without explicit confirmation.
5. **No silent source mutation:** Wikilinks, citations, frontmatter, and Mermaid errors are never rewritten silently in user files.

---

## 4. Verification & Performance Targets

Every milestone must pass:
- `cargo xtask layers` (zero layer violations; L0-L5 strictly UI-free)
- `cargo test --workspace` (unit, integration, `every_theme_is_readable`, `egui_kittest` snapshots)
- `cargo clippy --workspace --all-targets -- -D warnings`

Performance targets on release builds (100 KiB & 1 MiB documents, 20 diagrams, 10,000-file workspace):
- Cold startup to editable window: **< 300 ms**
- Input-to-next-frame latency p95: **< 16 ms** (60+ FPS)
- Cached tab-switch latency: **< 20 ms**
- Warm incremental Typst recompile: **< 100 ms**
- No unbounded RSS growth across 50 open/close tab cycles.
