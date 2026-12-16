# UI Design & Visual Fidelity (Littera Standard)

Littera uses a **Tauri v2 + SolidJS** frontend (`prototypes/solidjs-ui/` is the approved reference implementation) connected to the headless Rust backend (`littera-engine`), preserving calm editorial polish, high-contrast legibility, and full layout customizability.

---

## 1. Shell, Resizable Panes & Persistent State

- **Title Band:** Colored accent band across the top holding the Quick Access Toolbar (Undo, Redo, Save, Quick Open `Ctrl+K`), active document title + format badge, **14-Theme Switcher** (default: **Light Blue**), and Zen Mode (`F10`).
- **Dynamic Ribbon (`File | Home | Insert | History | Review | View`):** Collapsible Office-style ribbon with vector icons, grouped controls, and context-aware `Home` groups that adapt to `.typ` vs `.md`, plus single-panel toggles for the right inspector.
- **File Backstage (`File`):** New document templates (**Typst Article**, **Zettel Note**), OneNote/Pandoc import, export, and 16-language selector.
- **Resizable, Collapsible, Closable Panes:**
  - **Left Sidebar:** `Files | Search | Tags` (multiple simultaneous open folder workspaces, tabs reorderable via drag-and-drop).
  - **Center Split:** Closable file tabs, Source editor with gutter linting beside the live **Unified `Viewer`** (shared across `.typ`, `.md`, `.pdf`, `.bib` with Zoom, Dark Page, Reading Mode, TOC button, Diagram Toolbar, and Lightbox).
  - **Right Inspector:** Single-panel toggleable view (`Backlinks` with unlinked mentions, `TOC`, `Graph`, `Orthography`, `Writing`).
  - **Bottom Drawer:** `Terminal | Diagnostics | Output`.
- **Persistent UI State:** Theme, language, open workspaces, open tabs, pane sizes, collapsed/closed states, and user settings **must persist across restarts**.

Littera preserves Littera's signature layout while extending the central canvas into a multi-tab IDE dock:

```text
+------------------------------------------------------------------------------+
| [Title Band]  Quick Access Toolbar | Workspace / File Title | Search | Theme |
+------------------------------------------------------------------------------+
| [Ribbon Tabs] File | Home | Insert | View | Typst | Academic | Terminal      |
| [Ribbon Strip] Contextual command groups with vector icons & tooltips        |
+-------------------+----------------------------------------------------------+
| [Left Sidebar]    | [Central IDE Dock - egui_dock]                           |
| - Workspace /     |  [Tab: paper.typ] [Tab: notes.md] [Tab: bash #1] [+]     |
|   Notebooks tree  |  +------------------------+----------------------------+ |
| - Outline (TOC)   |  | Editor (Code / Live)   | Live Preview (Typst/MD/PDF)| |
| - Search          |  | Line numbers, syntax,  | Zoom, pages, diagrams,     | |
| - Backlinks/Tags  |  | diagnostics, focus     | lightbox, scroll sync      | |
| - LanguageTool    |  +------------------------+----------------------------+ |
+-------------------+----------------------------------------------------------+
| [Status Bar] Format (.typ/.md) | Save state | Words/Goal | Pomodoro | Build  |
+------------------------------------------------------------------------------+
```

### Key Chrome Rules
- **Title Band:** Colored brand/accent band across the top holding the Quick Access Toolbar (Undo, Redo, Save, New Terminal, Quick Open), active document title, global Search trigger, and the **Theme Switcher**.
- **Contextual Ribbon:** Collapsible Office/Littera-style ribbon. Tabs adapt gracefully to the active pane (e.g., `Typst` highlights when a `.typ` tab is focused; `Terminal` highlights when a terminal tab is focused). Can be collapsed to a slim bar or hidden entirely in **Zen / Reading Mode**.
- **File Screen:** Backstage view (opened via the `File` ribbon tab) listing recent workspaces, notebooks, project templates (`.typ` article/report/slides, `.md` Zettel/note), and disk locations. Anything unimplemented says so honestly instead of hiding or failing silently.
- **Coloured Navigation Tree:** Supports both **IDE project folders** and **Littera-style colored notebooks/sections/section groups/unlimited nested pages**, with crisp code-drawn vector icons and clear active/hover row highlights.
- **Full Littera Page Canvas Preserved:** Littera pages keep movable/resizable **containers**, **freehand ink drawing** (`littera-ink`, pen/tablet pressure), **visual Littera tags** (*To Do, Important, Question, Remember, Definition, Highlight, Contact, Address, Phone, Web site, Idea, Critical*), **stickers**, **PDF printout** (`hayro`), **offline OCR** (`littera-ocr`), and **16-language i18n** (`i18n/*.tsv`).
- **Page / Document Source View (`< >`):** One-click toggle to inspect the folder assets owned by a page/document alongside its raw source (frontmatter + body, SVG ink, images).

---

## 2. The 14-Theme System & Token Discipline

Ported directly from Littera's `theme.rs`:

- **14 themes:** **Light** and **Dark**, each with **7 accents**:
  1. `Default` (brand purple on neutral surfaces)
  2. `Red` (red / salmon on tinted red surfaces)
  3. `Green` (green / mint on tinted green surfaces)
  4. `Yellow` (dark amber / yellow on tinted yellow surfaces)
  5. `Blue` (blue / sky on tinted blue surfaces)
  6. `Gray` (slate / light slate on neutral surfaces)
  7. `Purple` (purple / lighter purple on tinted purple surfaces)
- **System-follow mode:** The Theme Switcher displays a 2×7 grid of swatches (surface color ringed and dotted in its accent) plus a **Follow system light/dark** toggle.
- **Zero literal colors in drawing code:** Every widget, editor syntax token, dock tab, ribbon button, diagram, and terminal ANSI palette reads from `Tokens` generated by `littera-ui-egui::theme`.

### Mandatory WCAG Contrast Targets

The `every_theme_is_readable` unit test validates every color pair across all 14 themes on every build:

| UI Pair | Minimum Contrast Ratio |
|---|---|
| Body text on panel or editor | **7.0 : 1** |
| Strong / heading text on panel | **7.0 : 1** |
| Text on hovered or selected tree/tab row | **7.0 : 1** |
| Secondary (muted) text on panel | **4.5 : 1** |
| Links and wikilinks on editor/preview | **4.5 : 1** |
| Warning / diagnostic text on panel | **4.5 : 1** |
| Accent color, folder/section icons, success indicators | **3.0 : 1** |
| Subtle guide/rule lines (`rule_line`) | **1.25 : 1** to **4.5 : 1** |

---

## 3. IDE Extensions Without Losing Visual Calm

To keep the IDE feeling as clean and inviting as Littera:
- **Dock & Tabs (`egui_dock`):** Tabs use `Tokens` surfaces with subtle top/bottom accent indicators (matching Littera's ribbon tab language), crisp file-type badges (`.typ`, `.md`, `>_` terminal, graph), dirty-state dots, and close buttons on hover.
- **Typography:** Crisp proportional UI font, dedicated reading serif/sans options for Reading Mode, and a clean monospace font (with ligature/nerd-font support where available) reserved for code blocks, `.typ`/`.md` source editing, and the internal terminal. Colour emoji (`epaint` `color_fonts`) and BiDi/RTL (`littera-text` / `parley`) are enabled across all platforms.
- **Quiet Diagnostics:** Typst compiler errors, Markdown lint, and LanguageTool suggestions appear as subtle squiggles and gutter markers - never jarring modal popups.
- **Focus & Zen Modes:** One shortcut (`F10` / `Ctrl+Shift+Z`) hides the Ribbon, Sidebar, and Status Bar, leaving a serene `65-75ch` centered writing or reading sheet.

---

## 4. Visual Regression Protection

- **`every_theme_is_readable`:** Fails `cargo test` if any color token change breaks WCAG targets in any of the 14 themes.
- **`egui_kittest` GPU snapshots (`wgpu`):** Golden screenshots of the main shell (Ribbon + Tree + `.typ` split + `.md` preview + Terminal tab) in Light and Dark modes are compared in CI to prevent layout, spacing, or typography regressions.
