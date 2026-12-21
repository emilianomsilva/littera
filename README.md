<div align="center">

<img src="build/appicon.png" alt="Littera" width="96" />

# Littera

**Desktop IDE for Typst (`.typ`) & Markdown (`.md`)** with live preview, embedded host terminal, Zettelkasten PKM, and Pandoc academic publishing — built with **Wails v3 + Go + SolidJS**.

[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![Wails v3](https://img.shields.io/badge/Shell-Wails%20v3-red)](https://wails.io)
[![SolidJS](https://img.shields.io/badge/UI-SolidJS%20%2B%20TypeScript-2c4f7c)](https://solidjs.com)
[![Typst](https://img.shields.io/badge/Typst-CLI-239DAD?logo=typst&logoColor=white)](https://typst.app)

</div>

---

## Overview

**Littera** is an offline-first desktop IDE for **Typst** and **Markdown** that combines multi-folder workspaces, live preview, an embedded interactive terminal, and academic / PKM tooling:

1. **Wails v3 + Go Backend (`main.go`, `services/`, `backend-go/`):**
   - Atomic file saves, conflict detection, symlink-safe canonical path authorization, and crash-recovery session persistence (`session-v1.json`).
   - Host tool integration (`os/exec`): Typst live SVG preview with diagnostics & PDF export, Pandoc import/export (`docx`, `odt`, `epub`, `tex`), and interactive PTY shell (`creack/pty` + VT/ANSI emulator with scrollback).
   - Bounded cancellable full-text & `#tag` search, `[[wikilink]]` rename previews/updates, and recursive `fsnotify` file watching.
   - Optional standalone HTTP server (`backend-go/cmd/littera-go`) for browser preview mode.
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

Requirements for building from source: Linux, Go 1.26+, Node.js/npm, Git, a C compiler, and the GTK4/WebKitGTK 6.0 development packages. See [`docs/installation.md`](docs/installation.md) for options, prerequisites, update behavior, and uninstall instructions.

---

## Project Layout

```text
littera/
├── main.go                 # Wails v3 application entry point & event bridge
├── services/               # Wails-bound AppService + native OS dialogs
├── backend-go/
│   ├── cmd/littera-go/     # Standalone HTTP backend for browser preview
│   └── pkg/
│       ├── core/           # Shared business logic (used by Wails & HTTP)
│       ├── api/            # HTTP/SSE API server
│       ├── store/          # Session & document state + path authorization
│       ├── fsapi/          # Workspace & atomic file operations + OS trash
│       ├── paths/          # Path validation, containment, atomic writes
│       ├── search/         # Full-text search, tag extraction, wikilinks
│       ├── markdown/       # Goldmark GFM rendering + link/tag linkification
│       ├── typst/          # Typst binary wrapper & diagnostic parser
│       ├── pandoc/         # Pandoc import/export wrapper
│       ├── pty/            # Host PTY manager + VT/ANSI terminal buffer
│       ├── toolchain/      # Host tool status & allowlisted downloader
│       ├── watch/          # Recursive fsnotify + polling fallback hub
│       └── host/           # Host shell & binary lookup
├── frontend/
│   ├── src/                # SolidJS components, themes, API client
│   └── bindings/           # Generated Wails v3 TypeScript bindings
├── scripts/
│   ├── install.sh          # Build + install/update (local checkout or curl)
│   └── verify.sh           # Local verification gate
└── build/                  # Wails v3 packaging configs (Linux, Windows, macOS)
```

---

## Development Gates

```bash
./scripts/verify.sh            # typecheck/build + go vet + race tests + perf smoke
(cd backend-go && GOFLAGS=-mod=mod go run ./cmd/littera-perf)  # optional full perf harness
wails3 generate bindings
wails3 build
wails3 package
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
