<div align="center">

# FeatherMD

**Lightweight Markdown editor** with live preview, KaTeX math rendering, and Mermaid diagrams.

[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)](https://rust-lang.org)
[![Tauri](https://img.shields.io/badge/Tauri-000000?logo=tauri&logoColor=white)](https://tauri.app)
[![Svelte](https://img.shields.io/badge/Svelte-FF3E00?logo=svelte&logoColor=white)](https://svelte.dev)
[![CodeMirror](https://img.shields.io/badge/CodeMirror-D70000?logo=codemirror&logoColor=white)](https://codemirror.net)
[![KaTeX](https://img.shields.io/badge/KaTeX-008080?logo=katex&logoColor=white)](https://katex.org)
[![Mermaid](https://img.shields.io/badge/Mermaid-FF3670?logo=mermaid&logoColor=white)](https://mermaid.js.org)

</div>


## Features

- **Markdown editing** — syntax-aware source editor (CodeMirror) with line numbers, highlighting, and 50+ language support in fenced code blocks
- **Live preview** — editor / preview / split-pane view modes with synchronized scrolling and a resizable divider
- **Save & Save As** — explicit save (`Ctrl+S`), Save As (`Ctrl+Shift+S`), optional autosave, and dirty-tab protection before closing or reloading
- **Conflict-aware auto-reload** — external edits to clean files reload instantly; dirty files prompt before being replaced
- **KaTeX math** — render LaTeX formulas inline and in display mode (`$...$` and `$$...$$`)
- **Mermaid diagrams** — embed ` ```mermaid ` code blocks for flowcharts, sequence diagrams, and more
- **Dynamic Mermaid Auto-Fixer** — multi-pass auto-correction engine that repairs syntax typos and unquoted node shapes on the fly
- **Multi-platform** — Linux (.deb / .rpm / .AppImage), Windows (.msi), macOS (.dmg)
- **Find in document** — search with real-time match highlighting
- **Print / PDF export** — styled print pipeline via Tauri's print API
- **Multi-language UI** — English, Spanish, and Portuguese

## Deployment Status

FeatherMD v0.1.0 is the initial release. The canonical repository is
[`emilianomsilva/feather-md`](https://github.com/emilianomsilva/feather-md). All
frontend checks, Rust unit tests, and multi-platform packaging (Linux, Windows,
macOS) are automated and verified via GitHub Actions.

See [`DEPLOYMENT_HANDOFF.md`](DEPLOYMENT_HANDOFF.md) for release specifications
and verification details.

## Install

> **Note & Disclaimer:** FeatherMD is a new open-source project and does not yet possess commercial EV code-signing certificates for Windows or Apple Developer signing certificates for macOS. Because release binaries are un-signed:
> - **Windows**: Windows SmartScreen or Windows Defender Firewall may display an "Unrecognized app" warning. Click **More info** $\rightarrow$ **Run anyway** to launch the installer.
> - **macOS**: Apple Gatekeeper may display an "Unidentified developer" prompt. Right-click (or Control-click) `FeatherMD.app` in `/Applications` and select **Open**.
>
> The source code is 100% transparent and open source under AGPL-3.0 — you can inspect, review, or [build from source](#build-from-source) at any time.

### Linux

```bash
curl -fsSL https://raw.githubusercontent.com/emilianomsilva/feather-md/main/scripts/feather-md | sudo bash
```

Or download the latest `.deb`, `.rpm`, or `.AppImage` from [GitHub Releases](https://github.com/emilianomsilva/feather-md/releases).

### Windows

Download the latest `.msi` installer from [GitHub Releases](https://github.com/emilianomsilva/feather-md/releases), or use winget:

```bash
winget install artyfex.FeatherMD
```

### macOS

Download the latest `.dmg` installer from [GitHub Releases](https://github.com/emilianomsilva/feather-md/releases), open the disk image, and drag FeatherMD to your `/Applications` folder. Refer to the disclaimer above for opening un-signed binaries on macOS.

| Platform | Bundle |
|----------|--------|
| Windows | `.msi` |
| Linux (Debian/Ubuntu) | `.deb` |
| Linux (Fedora/RHEL) | `.rpm` |
| Linux (any) | `.AppImage` |
| macOS | `.dmg` |

## Build from source

Clone and install directly on your machine with the universal script:

```bash
git clone https://github.com/emilianomsilva/feather-md.git
cd feather-md
scripts/feather-md --local
```

On Linux this installs to `~/.local/bin/feathermd` plus a launcher and icons under `~/.local/share/` — no packaging step and no root required. Distribution packages (`.deb`, `.rpm`, `.AppImage`, `.msi`, `.dmg`) are produced by CI exclusively for [GitHub Releases](https://github.com/emilianomsilva/feather-md/releases).

To build without installing, use `scripts/feather-md --build-only`; the binary lands at `target/release/feathermd`. Other useful flags: `--uninstall`, `--clean`, `--purge-data`, `--rebuild`.

## Development

Requires **Node.js 22+** (the test stack — jsdom/undici — does not support older versions).

```bash
npx tauri dev        # Hot-reload dev server
npm run check        # Type-check (svelte-check + tsc)
npm test             # Frontend unit tests
```

## Author

**Emiliano M. Silva** — [artyfex@gmail.com](mailto:artyfex@gmail.com)

## License

[AGPL-3.0-or-later](LICENSE) — see the [LICENSE](LICENSE) file for details.
