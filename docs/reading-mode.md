# Reading Mode (`littera-ui-egui` & `littera-formats`)

A serene, reader-first presentation layer for Markdown (`.md`) documents inside `littera-ui-egui`, inspired by Bear, Typora, and Littera's direct-on-page typography.

---

## 1. Target Reading UX

- **One-click Reading View toggle:** Hides editing chrome (Ribbon, Sidebar, Status Bar) and centers the rendered document at `65-75ch` with generous line-height (`1.65-1.75`) and comfortable vertical rhythm.
- **Reading surfaces:** Inherits all 14 Littera themes plus dedicated reading paper tints (`Paper`, `Sepia`, `Dark Slate`), all passing WCAG 7:1 body contrast.
- **Reading Toolbar (auto-hiding top pill):** Reading surface toggle, column width (`Narrow` / `Standard` / `Wide`), font scale (`zoom`), floating TOC toggle, and quick exit (`Esc`).
- **Floating Table of Contents (TOC):** Lists `h1-h3` headings from `littera-formats`, highlights the currently visible section as you scroll, and smooth-scrolls on click or keyboard navigation.
- **Reading Progress & Two-Way Sync:**
  - Subtle accent progress bar along the top edge.
  - In split view, moving the editor caret smoothly scrolls the preview, and scrolling the preview highlights the active section in the Outline panel.

---

## 2. Rich Markdown Elements (Pure Rust)

- **Math (`littera-math`):** Inline `$...$` and display `$$...$$` equations typeset via pure-Rust `RaTeX` into crisp GPU primitives.
- **Tables:** Horizontal scroll container for wide tables with sticky header rows.
- **Code Blocks:** Syntax highlighted via `tree-sitter`, with line-wrap toggle and one-click `Copy` button.
- **Footnotes:** Inline hover popover showing footnote content plus `↩` jump links.
- **Admonitions / Callouts:** Distinct vector icons and Littera token accents for `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, and `CAUTION`.
- **BiDi / RTL (`littera-text`):** Proper directional layout via `parley` for Arabic, Hebrew, and mixed scripts.
- **Link handling:** `#anchor` smooth scroll, `[[wikilinks]]` and relative `.md`/`.typ` links open in tabs, `https://`/`mailto:` open externally via OS handler.

---

## 3. Acceptance Criteria

- A 1 MiB Markdown document scrolls smoothly at 60 FPS with accurate active-section TOC tracking.
- Scroll position is preserved per open tab across tab switches and crash recovery.
- `Esc` exits Reading Mode immediately and restores the previous IDE layout.
