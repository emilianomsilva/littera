# PKM & Zettelkasten (`littera-pkm` & `littera-search`)

Littera brings first-class knowledge management to both `.md` and `.typ` workspaces without ever silently rewriting user files.

---

## 1. Syntax & Semantics (`littera-formats` + `littera-pkm`)

- **Wikilinks:** `[[Note]]`, `[[Note|alias]]`, `[[Note#Heading]]`, `[[Note#Heading|alias]]`.
  - Resolved links navigate directly to the target tab/heading (`pkm.open_link`).
  - Unresolved links render with a muted missing-link token; clicking creates the note in the workspace via `littera-store`.
- **Transclusions / Embeds:** `![[Note]]` transcludes a framed preview (first 200 lines + `Open source` action); `![[image.png]]` / `![[image.png|600]]` embeds images (see [Images & Lightbox](images.md)).
- **Tags:** `#tag` and `#nested/tag` (carefully excluding Markdown headings `# Heading` and numeric hashes `#123`) plus frontmatter `tags:` arrays.
- **Zettel IDs:** One-click generation of `YYYYMMDDHHmmss` timestamp IDs (`pkm.new_zettel`, `pkm.insert_zettel_id`) for unique note linking.

---

## 2. Sidebar Panels & Interactive Tools (`littera-ui-egui`)

- **Backlinks Panel:**
  - **Linked Mentions:** All files linking to the active document with surrounding context snippets.
  - **Unlinked Mentions:** Standalone title/alias matches outside `[[...]]` (excluding self-hits, capped at 50) with a one-click **Link** button that wraps the mention in `[[stem]]`.
- **Global Tag Manager:**
  - Lists all `#tags` across the workspace with document counts, optional accent colors (from Littera `Tokens`), and click-to-filter in Search/Tree.
- **Link Graph Tab:**
  - Opens as a tab inside `egui_dock` (GPU-rendered via `egui::Painter`): local 1-hop neighborhood or full-workspace force-directed graph, clickable nodes, tag filtering, and smooth zoom/pan.
- **Safe Rename with Link Updates:**
  - Renaming a file in the tree computes affected `[[wikilinks]]` across the workspace and shows an explicit confirmation dialog with the exact count before rewriting. Dirty buffers are skipped or explicitly confirmed - never silent bulk mutation.

---

## 3. Search & Quick Open (`littera-search`)

- **Quick Open & Command Palette (`Ctrl+K`):** Fuzzy search across workspace files, headings, tags, recent documents, and all `littera-engine` commands.
- **Bounded Cancellable Global Search:**
  - Runs on a background worker thread, capped at 1,000 matches / 10,000 files, skips files >5 MiB, ignores `.git`, `node_modules`, `target`, `dist`, and symlinks.
  - Supports **Regex** (validated), **`#tag` filter**, **folder substring filter**, match preview snippets with highlights, and **Replace in Files** with per-file confirmation.

---

## Acceptance Criteria

- In a 1,000-note workspace: backlink reverse index updates in **< 500 ms** after save, Quick Open responds in **< 100 ms**, and rename previews affected link counts accurately before applying.
- Search cancellation is immediate when the query changes.
