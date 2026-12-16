# Academic Publishing: Citations, Projects & Pandoc (`littera-academic`)

Littera combines a publication workbench with Typst's native Rust bibliography ecosystem, giving both **`.typ`** and **`.md`** documents first-class academic workflows.

---

## 1. Pure-Rust Bibliography & CSL (`hayagriva`)

Because Typst's own citation engine **`hayagriva`** is written in pure Rust, `littera-academic` uses it directly for **both `.typ` and `.md`** with zero external runtime:

- **Supported bibliography sources:** `.bib` (BibTeX / BibLaTeX), `.yml` (Hayagriva YAML), and `.json` (CSL-JSON exported from Zotero, JabRef, Mendeley, etc.).
- **CSL styles:** Full Citation Style Language support (APA, Chicago, IEEE, MLA, Vancouver, or custom `.csl` files configured per workspace or in document frontmatter).
- **Markdown inline syntax:** `[@key]`, `[@key, p. 23]`, `[@a; @b]` multi-cite, and `[^fn]` footnotes. Renders as `[Author Year]` (or numeric) linked to an auto-appended Bibliography section; hovering displays the full formatted reference; missing keys render as a quiet warning badge without ever throwing or blocking preview.
- **Typst native syntax:** `@key` and `#bibliography("refs.bib", style: "apa")` share the exact same autocomplete index and hover preview.
- **Autocomplete & DOI Lookup:**
  - Typing `[@` in `.md` or `@` in `.typ` opens a fuzzy reference picker (title, author, year, citekey).
  - One-click **Cite from DOI** command (`academic.cite_from_doi`) queries Crossref, inserts the citation at caret, and appends a collision-free `@article` entry to the workspace `.bib`.

---

## 2. Multi-File Publication Projects

Any workspace folder can be marked as a **Publication Project** (via a `.littera-project.toml` descriptor):
- **Typst projects:** Designate a `main.typ` entry point so editing any chapter (`chapters/02-methods.typ`) compiles and previews the complete document live.
- **Markdown / Pandoc projects:** Ordered chapter list, shared frontmatter metadata (title, authors, abstract, date, bibliography, CSL), and reusable export profiles (Pandoc YAML defaults + LaTeX/DOCX templates).

---

## 3. Export & Import Pipelines

- **Native exports (zero external binaries):**
  - `.typ` → **PDF** (`typst-pdf`), **SVG**, **PNG**.
  - `.md` → **Standalone HTML** (embedded local images, math, diagram SVGs, active theme CSS) and **Typst/PDF** (optional Markdown-to-Typst bridge).
- **Pandoc sidecar (opt-in, ported from `feathers` `pandoc.rs`):**
  - Shell-free subprocess invocation with format allow-lists, 10 MiB caps, timeouts, temp-file hygiene, and `--extract-media`.
  - Exports live buffers (including unsaved edits) to **DOCX**, **ODT**, **LaTeX**, **EPUB**, and **Textbundle**.
  - Imports **DOCX / ODT / EPUB / HTML** into new editable `.md` tabs with extracted images saved to workspace attachments.
  - Missing Pandoc displays a guided install hint rather than failing cryptically.
- **Frontmatter (`littera-formats`):** Leading YAML `---` blocks (BOM/CRLF tolerant) render as a clean metadata card in preview and feed export titles/authors/bibliography without altering user source files.

---

## Acceptance Criteria

- A document containing citations, math, Mermaid diagrams, and local images exports cleanly to PDF (Typst), standalone HTML, and DOCX (Pandoc) with resolved bibliographies.
- Missing citation keys or missing Pandoc never crash or block preview/editing.
- Disabled Pandoc/network features add zero startup cost and zero background processes.
