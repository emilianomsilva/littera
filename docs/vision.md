# Vision: Littera-Grade Beauty, Typst + Markdown IDE, Academic-Class Workbench

**Littera** is a fast, native, offline-first desktop IDE for **Typst (`.typ`)** and **Markdown (`.md`)** with an **embedded internal terminal**, built in pure Rust on **`egui` + `wgpu`**.

Target: combine the **visual polish and craftsmanship of Littera**, the **reader-first reliability of Feathers**, and the **academic & Zettelkasten depth** - plus **first-class Typst compilation and an internal terminal** - in one lightweight native binary.

---

## Core Pillars

1. **Uncompromising UI Beauty (Littera Standard):**
   - Integrated Title Band, Quick Access Toolbar, contextual Ribbon, and File backstage screen.
   - 14 WCAG-verified Light & Dark themes built from color `Tokens` (7:1 body contrast, 4.5:1 muted/links, zero literal colors in UI code).
   - Colored workspace/notebook trees, calm typography, and automated visual snapshot tests (`egui_kittest`).
2. **First-Class Dual-Format IDE (`.typ` + `.md`):**
   - **Typst:** Embedded pure-Rust compiler (`typst`, `typst-render`, `typst-pdf`), live paginated GPU preview, click-to-jump sync, diagnostics, optional `tinymist` LSP, and instant PDF/SVG/PNG export.
   - **Markdown:** CommonMark + GFM, live preview, Reading Mode, pure-Rust math (`RaTeX`), pure-Rust Mermaid + auto-correction, native charts, and Image Lightbox.
   - **Unified Dock (`egui_dock`):** Seamless multi-tab splits mixing `.typ`, `.md`, previews, PDF viewer (`hayro`), link graph, and **internal terminal tabs**.
3. **Internal Terminal as a Native Tab:**
   - Real OS shells (`portable-pty` + `alacritty_terminal`) living right beside documents, themed to match the active Littera palette, for `git`, build tools, scripts, and CLI agents.
4. **PKM & Academic Publishing:**
   - Zettelkasten without mutating user files: `[[wikilinks]]`, `![[embeds]]`, `#tags` Tag Manager, Zettel timestamp IDs, linked & unlinked backlinks, safe rename, and interactive link graph.
   - Pure-Rust bibliography & CSL (`hayagriva`) for BibTeX/CSL-JSON/Zotero + Crossref DOI lookup + Pandoc sidecar + multi-file publication projects.
   - Writing focus & productivity: Zen, Typewriter, Focus Sentence, Writing Targets, historical stats, Pomodoro, Snippets, Hunspell & LanguageTool.
5. **Scriptable & Local-First:**
   - Every action is a command in `littera-engine`, drivable by UI, Command Palette, `littera-cli`, loopback control channel, and `littera-mcp`.
   - Atomic saves, file locks, crash-recovery snapshots, and plain files on disk - zero proprietary database or mandatory cloud account.

---

## Non-Goals (to Stay Fast & Focused)

- No Electron, no Chromium/WebView, no Node.js runtime in the final binary.
- No mandatory cloud account or proprietary binary note format - your files remain plain `.typ`, `.md`, `.bib`, and assets on disk.
- No silent mutation of user source files: wikilinks, citations, and frontmatter are never rewritten without explicit user action.
- No heavy external toolchains bundled by default: Pandoc, LanguageTool, and `tinymist` remain clean opt-in integrations; core Typst, Markdown, Math, Mermaid, PDF, and Bibliography (`hayagriva`) work 100% out of the box in pure Rust.

See [Architecture](architecture.md), [UI Design](ui-design.md), and [Roadmap](roadmap.md) for full details.
