# Images & Lightbox (`littera-ui-egui` & `littera-store`)

Fast, GPU-backed image handling for both Markdown (`.md`) and Typst (`.typ`) documents, supporting PNG, JPEG, GIF, WebP, SVG, and JPEG XL (`jxl-oxide`, inherited from Littera).

---

## 1. Syntax & Rendering

- **Backward-compatible Markdown syntax:**
  - Standard: `![alt](path)`
  - Explicit sizing: `![alt|w=600](path)`, `![alt|h=400](path)`
  - Wikilink embeds: `![[image.png]]`, `![[image.png|600]]`
- **GPU texture decoding:** Local images are decoded asynchronously off the UI thread via `image` + `jxl-oxide` + `egui_extras` (`svg_text`) and uploaded lazily as `egui::TextureHandle`s with bounded LRU cache eviction.
- **Captions & layout stability:** Intrinsic dimensions are probed before full decode to avoid scroll jumps; `alt` text renders as a clean caption below the figure.
- **Broken images:** Never disappear silently - display a calm inline badge showing `alt + path` and a `Retry` action.
- **Paste & drag-and-drop:** Pasting or dropping an image into `.md` or `.typ` copies it into the workspace/page `assets/` folder with SHA-256 deduplication and inserts the appropriate relative link (`![](assets/...)` for `.md`, `#image("assets/...")` for `.typ`).

---

## 2. Keyboard-Accessible Lightbox

Clicking any image in Markdown preview, Reading Mode, or Source View opens a full-window GPU Lightbox overlay:
- Mouse wheel zoom & drag-to-pan.
- `←` / `→` navigate across all images in the active document.
- `+` / `-` / `0` zoom controls; `Esc` closes and restores focus cleanly.
- Action bar: `Open in External App`, `Copy Image` (via `arboard`), `Reveal in Folder`, `Save As`.

---

## 3. Export Behavior

- **Typst (`.typ`):** Embeds local raster and vector images natively via `typst-pdf` / `typst-svg`.
- **Markdown HTML / Pandoc:** Embeds local images safely (inlining small SVGs, downscaling extreme bitmaps >2500 px for PDF/DOCX where appropriate) while leaving remote `https://` URLs untouched.

---

## Acceptance Criteria

- A document with 50 mixed local images (PNG/WebP/SVG/JXL) scrolls smoothly without layout shift or unbounded GPU memory growth.
- Lightbox opens in **< 50 ms** and is 100% operable by keyboard.
- Pasting the same image twice reuses the existing hashed file in `assets/`.
