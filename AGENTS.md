# GENERAL INSTRUCTIONS

* ALWAYS use codegraph_explore MCP before reading the actual codebase
* ALWAYS read codegraph MCP instructions.md when needed
* Read and change only the necessary files
* Always implement the full code before build, test and debug
* Ask clarifying questions if needed
* Build, Test, Debug only after code completion

# PROJECT OVERVIEW

FeatherMD is a fast, lightweight desktop Markdown editor with live preview, KaTeX math rendering, Mermaid diagram auto-correction, syntax highlighting (50+ languages), and multi-platform packaging (Linux, Windows, macOS).

- **Frontend**: Svelte 5 + TypeScript + Vite + CodeMirror 6 + KaTeX + Mermaid
- **Desktop Runtime**: Tauri v2 + Rust
- **Release Version**: Starting fresh at `0.1.0`

# DEVELOPMENT WORKFLOW

1. **Research First**: Query `codegraph_explore` to inspect symbols, dependencies, and blast radius before modifying files.
2. **Implement Changes**: Make atomic, clean edits to target files only.
3. **Verification Gates**:
   - `npm run check` (Svelte typecheck + TypeScript)
   - `npm test` (Vitest unit test suite)
   - `cargo test --manifest-path src-tauri/Cargo.toml` (Rust unit tests)
   - `npm run build` (Vite frontend production bundle)
4. **Clean Git & Releases**:
   - Semantic versioning applies starting from `0.1.0`.
   - Releases are triggered by pushing `v*` tags (e.g. `v0.1.0`).
   - GitHub Actions workflow `.github/workflows/release.yml` automatically validates quality gates and packages Linux (`.deb`, `.rpm`, `.AppImage`), Windows (`.msi`), and macOS (`.dmg`) release bundles.

