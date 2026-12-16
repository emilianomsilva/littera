# Writing Focus & Proofing (`littera-writing` & `littera-proofing`)

Distraction-free writing, productivity tracking, snippets, and linguistic proofing - unified from **Feathers** - designed to be opt-in with zero overhead when disabled.

---

## 1. Focus Modes (`littera-editor` + `littera-ui-egui`)

All focus modes work seamlessly on both `.md` and `.typ` editors without remounting the buffer (preserving undo history and selection):

- **Zen Mode (`F10` / `Ctrl+Shift+Z`):** Hides the Ribbon, Sidebar, Dock chrome, and Status Bar, centering the active editor at `65-75ch` on a calm themed surface. `Esc` or `F10` restores the full IDE layout.
- **Typewriter Mode (`F8`):** Keeps the active line smoothly centered around ~40% of the viewport height with vertical breathing padding above and below.
- **Focus Sentence / Paragraph (`F7`):** Dims text outside the current sentence (or paragraph) using Littera's muted `Tokens` color while keeping the active sentence at full 7:1 contrast.

---

## 2. Writing Targets, Statistics & Pomodoro (`littera-writing`)

- **Live Counts (Status Bar):** Real-time words, characters, and estimated reading time computed incrementally off the UI thread.
- **Writing Targets:**
  - Per-file word/character target (e.g., 1,500 words) with a subtle progress ring/bar in the tree and status bar.
  - Daily session goal (`+N today · pct%`) with local per-day baselines stored in app-data JSON (never injected into user files).
- **Historical Statistics:** Local writing log showing daily/monthly word counts and a compact sparkline/chart in the Statistics dialog.
- **Pomodoro Timer (opt-in):** Configurable focus/break intervals (default 25/5 min) in the status bar with subtle completion chime/toast and optional auto-pause on window blur.

---

## 3. Snippets (`littera-editor`)

- User-defined reusable text/code snippets for `.md` and `.typ` (e.g., frontmatter templates, `#figure(...)`, callout blocks, table skeletons).
- Supports snippet placeholders (`$1`, `$2`, `$0` final caret, `$CURRENT_YEAR`, `$CURRENT_DATE`, `$FILENAME`, `$UUID`, `$ZETTEL_ID`).
- Triggered via prefix + `Tab` or the Command Palette (`Ctrl+K`).

---

## 4. Proofing: Local Spellcheck & LanguageTool (`littera-proofing`)

- **Local Spellcheck (Hunspell / Littera `proofing`):** Offline multi-language dictionaries with subtle squiggles and right-click replacement suggestions.
- **LanguageTool (opt-in, off by default):**
  - Configurable local or remote LanguageTool server URL, 1.5 s edit debounce, 20k-char cap per request.
  - Distinct wavy underline style + statusbar issue count pill (`littera-ui-egui`).
  - **Orthography Panel** in sidebar listing issues with context, one-click replacement, jump-to-issue, **per-workspace ignore list** (`ABC+` adds word under caret), and **rule toggles** to silence noisy rules globally or per workspace.
  - Disabled = zero network requests and zero background overhead.

---

## Acceptance Criteria

- Typewriter + Focus Sentence + Zen maintain 60+ FPS on a 1 MiB document.
- Goals, statistics, and ignore lists survive reloads and crash recovery without touching `.md`/`.typ` files.
- LanguageTool disabled guarantees zero outbound HTTP traffic.
