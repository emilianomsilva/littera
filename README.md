<div align="center">

<img src="build/appicon.png" alt="Littera" width="96" />

# Littera

**Desktop IDE for Typst (`.typ`) & Markdown (`.md`)** with live preview, embedded host terminal, Zettelkasten PKM, and Pandoc academic publishing — built with **Wails v3 + Blood + SolidJS**.

[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Go](https://img.shields.io/badge/Shell-Go%20%2F%20Wails%20v3-00ADD8?logo=go&logoColor=white)](https://wails.io)
[![Blood](https://img.shields.io/badge/Backend-Blood-8b0000)](docs/backend-blood.md)
[![SolidJS](https://img.shields.io/badge/UI-SolidJS%20%2B%20TypeScript-2c4f7c)](https://solidjs.com)
[![Typst](https://img.shields.io/badge/Typst-CLI-239DAD?logo=typst&logoColor=white)](https://typst.app)

</div>

---

## Overview

**Littera** is an offline-first desktop IDE for **Typst** and **Markdown** that combines multi-folder workspaces, live preview, an embedded interactive terminal, and academic / PKM tooling:

1. **Wails v3 Shell + Embedded Blood Backend (`main.go`, `services/`, `backend-blood/`):**
   - Distributed as a **single executable** (`littera`): the Blood backend (`littera-blood`) is embedded via `//go:embed bin/littera-blood`, extracted once to `~/.cache/littera/littera-blood-<hash>`, and supervised/auto-restarted on the same port and token. See [docs/backend-blood.md](docs/backend-blood.md).
   - Native OS file/folder pickers via `services.DialogService` (with `zenity`/`qarma`/`yad`/`kdialog` fallback in browser/dev mode).
   - Atomic temp+rename file saves, conflict detection, symlink-safe canonical path authorization, and coalesced session persistence (`session-v1.json`).
   - Host tool integration: Typst live SVG preview with in-flight superseding & PDF/page export, persistent `tinymist` LSP sessions (per-root lock), Pandoc import/export (`docx`, `odt`, `epub`, `tex`), and interactive PTY shell with incremental row snapshots and SSE updates.
   - Parallel full-text & `#tag` search, 2 s analysis cache (invalidated on self-writes and watcher events), `[[wikilink]]` rename previews/updates, and kernel file watching (`pkg/watch`).
   - The previous Go backend (`backend-go/`, `services/app.go`) has been removed and remains only in git history.
2. **SolidJS + TypeScript UI (`frontend/`):**
   - Context-aware Ribbon (`File | Home | Insert | History | Review | View`) adapting to `.typ` vs `.md`.
   - Inline **WYSIWYG Markdown editor** (Zettlr-style Preview/Raw modes: hidden markup with cursor-adjacent reveal, task checkboxes, images, KaTeX math, Mermaid, tables, admonitions, citations, wikilinks, Pandoc spans/divs).
   - 14 WCAG-verified Light/Dark themes (Light Blue default), split Editor + Unified Viewer, Reading Mode, Zen Mode (`F10`), Typewriter (`F8`), Focus Sentence (`F7`), Command Palette (`Ctrl+K`), Inspector (`TOC`, `Backlinks`, `Graph`, `Writing`), and persistent bottom Terminal/Diagnostics/Output drawer.
   - Lazy-loading workspace tree with targeted refreshes, drag-and-drop custom file ordering, inline tab rename, and double-click blank-note creation.

---

## Installation (Linux)

One-line install/update from the repository's [`scripts/install.sh`](scripts/install.sh):

```bash
curl -fsSL https://raw.githubusercontent.com/emilianomsilva/littera/main/scripts/install.sh | bash
```

For a per-user installation without `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/emilianomsilva/littera/main/scripts/install.sh | bash -s -- --user
```

The installer builds the current source and either **updates the existing Littera installation in place** (system or user) or performs a clean install when none is found. Sessions, workspaces, and preferences are preserved. It does not run the build as root.

From a local checkout:

```bash
git clone https://github.com/emilianomsilva/littera.git
cd littera
./scripts/install.sh --user
```

Requirements for building from source: Linux, Blood 0.0.25+, Go 1.26+, Node.js/npm, Git, a C compiler, and the GTK4/WebKitGTK 6.0 development packages. See [`docs/installation.md`](docs/installation.md) for options, prerequisites, update behavior, and uninstall instructions.

The Linux desktop entry registers `MimeType=text/typst;` only, so installing Littera does not override your default Markdown or plain-text viewer.

---

## Project Layout

```text
littera/
├── main.go                 # Wails v3 shell, embedded Blood sidecar supervisor
├── services/               # Native OS dialogs (DialogService) & Wails helpers
├── backend-blood/          # Blood backend (HTTP/SSE API, fs, search, LSP, PTY, watch)
├── frontend/
│   ├── src/                # SolidJS components, themes, HTTP/SSE API client
│   └── bindings/           # Generated Wails v3 TypeScript bindings
├── scripts/
│   ├── install.sh          # Build + install/update single binary (local checkout or curl)
│   ├── build-blood.sh      # Build bin/littera-blood
│   ├── hardening-smoke.sh  # Adversarial HTTP smoke test against Blood backend
│   ├── perf-blood.sh       # Performance smoke test against Blood backend
│   └── verify.sh           # Local verification gate (frontend + Blood + Wails shell)
└── build/                  # Wails v3 packaging configs (Linux, Windows, macOS)
```

---

## Development Gates

```bash
./scripts/verify.sh            # frontend typecheck/build + blood check/lint/test/smoke + go vet/build
./scripts/build-blood.sh       # rebuild bin/littera-blood
./scripts/perf-blood.sh        # Blood backend perf smoke
./scripts/hardening-smoke.sh   # Blood backend adversarial HTTP smoke
```

Seção de performance: consulte [`docs/performance.md`](docs/performance.md) e
[`docs/shell-performance.md`](docs/shell-performance.md).
Funcionalidades das Fases 1 e 3 (Typst principal/export SVG/PNG, `tinymist` LSP
opcional, propriedades de projeto, KaTeX/Mermaid e editor de tabelas):
[`docs/features-phase1-3.md`](docs/features-phase1-3.md).

---

## License & Attribution

- **Littera** is licensed under [AGPL-3.0-or-later](LICENSE).
- UI layout and themes are inspired by [Zettlr](https://www.zettlr.com/).
- Author: **Emiliano M. Silva** 🇧🇷
