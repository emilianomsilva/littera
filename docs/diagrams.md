# Diagrams & Charts (`littera-diagram`)

Pure-Rust diagram and chart rendering for Markdown previews and exports, combining **Littera's `mermaid-rs-renderer`** with **Feathers' Mermaid auto-correction** (`mermaid.rs`) and native chart blocks.

---

## 1. Mermaid Rendering & Auto-Correction

- **Pure-Rust renderer:** Uses `mermaid-rs-renderer` (zero browser/JS runtime required) to render flowcharts, sequence diagrams, pie charts, class/state diagrams, and more into vector SVG/drawing primitives.
- **Auto-correction pipeline:** Ports `src-tauri/src/mermaid.rs` into `littera-diagram::autofix` to normalize common syntax issues before rendering - **without ever mutating the user's source file**.
- **Theme-aware caching:** Rendered diagrams are cached by `(theme_id, width_bucket, source_hash)` with a bounded memory budget and off-thread worker rendering so scrolling stays smooth.
- **Non-fatal error UX:** Invalid diagrams render a collapsible error callout showing the first diagnostic line plus a `Show Source` toggle. Preview never crashes; exports flag unresolved diagram errors clearly.

---

## 2. Interactive Diagram Toolbar (`littera-ui-egui`)

Hovering or focusing any rendered diagram reveals a clean, Littera-themed floating toolbar:
- `Zoom In` (`+`), `Zoom Out` (`-`), `Fit Width`, `100%` (`0`).
- Drag-to-pan when zoomed above 100%.
- `Copy SVG`, `Export SVG`, `Export PNG`.
- `Open in Tab` (inspect large diagrams full-screen inside an `egui_dock` tab).
- `Show Source` toggle.

---

## 3. Native Chart Blocks (Pure Rust, Zero External JS)

- **````chart` blocks:** Simple declarative line-based specs (`type: bar | line | pie`, `title:`, `labels:`, `values:`) rendered directly to theme-matched SVG/GPU vectors in `littera-diagram`.
- **Export parity:** Standalone HTML and Pandoc exports embed self-contained SVGs (or high-DPI PNGs when required by DOCX/LaTeX) for all Mermaid diagrams and native charts.

---

## Acceptance Criteria

- A 20-diagram Markdown fixture renders lazily near the viewport without frame drops.
- Switching between any of the 14 Littera themes updates diagram colors automatically.
- Exported HTML contains self-contained SVGs with no external asset dependencies.
