# Internal Terminal Specification (`littera-terminal`)

Littera includes a **first-class embedded terminal** that opens directly as an **internal tab** (or split pane) inside the IDE dock - ideal for running `git`, `typst`, `pandoc`, `cargo`, scripts, or AI CLI agents without leaving the workspace.

---

## 1. Architecture (`littera-terminal` + `littera-ui-egui`)

The terminal is split cleanly across the layer boundary:

- **Headless core (`crates/terminal`, Layer L1):**
  - **PTY backend:** Uses `portable-pty` to spawn real interactive OS shells:
    - Linux / macOS: `$SHELL` (fallback `/bin/bash` or `/bin/sh`) as a login/interactive shell.
    - Windows: PowerShell (`pwsh` / `powershell.exe`) or `cmd.exe` via ConPTY.
  - **VT100 / ANSI emulation:** Uses `alacritty_terminal` to parse ANSI escape sequences, maintain the visible cell grid, scrollback ring buffer, cursor state, alternate screen (for `vim`, `htop`, `less`, `lazygit`), bracketed paste, and mouse reporting.
  - **Async I/O thread:** A dedicated reader thread drains PTY stdout into the `alacritty_terminal` state under a lightweight lock and wakes the `egui` repaint loop (`ctx.request_repaint()`) only when new output arrives - zero busy-polling when idle.
- **UI widget (`crates/ui-egui/src/terminal_view.rs`, Layer L6):**
  - Renders the terminal cell grid onto an `egui::Painter` using monospace glyphs, cell backgrounds, bold/italic/underline/strikethrough attributes, and blinking block/beam/underline cursor.
  - Translates `egui` keyboard events, IME commits, mouse selection, wheel scrollback, and clipboard (`Ctrl+Shift+C` / `Ctrl+Shift+V` + middle-click paste on Linux) into PTY byte streams.

---

## 2. Tab & Workspace Integration

- **Heterogeneous IDE tabs:** A terminal is a standard tab in `egui_dock` - it can live beside `.typ` and `.md` tabs, be dragged into a bottom or side split pane, or run in multiple concurrent tabs (`bash #1`, `bash #2`, etc.).
- **Smart working directory:**
  - Opens in the active workspace root by default, or in the parent directory of the currently focused `.typ`/`.md` file via `terminal.new_here`.
- **Dynamic resize:** When the tab or split pane resizes, `littera-ui-egui` computes `(cols, rows)` from monospace cell metrics and sends `Resize` to both `portable-pty` and `alacritty_terminal`.
- **Theme synchronization:** The 16 ANSI colors + default foreground/background/cursor/selection colors are derived from the active Littera `Tokens` theme (all 14 Light/Dark themes), guaranteeing readability without jarring black-box contrast when using light themes.

---

## 3. Commands & Automation

Registered in `littera-engine`:
- `terminal.new` - open a new terminal tab in the workspace root (`Ctrl+\`` or Ribbon → Terminal).
- `terminal.new_here` - open a terminal tab in the active document's folder.
- `terminal.split_bottom` / `terminal.split_right` - open a terminal split beside the current editor.
- `terminal.send_text` - send a command string to a terminal tab (useful for build tasks and `littera-mcp` automation with user consent).
- `terminal.clear` - clear scrollback buffer.
- `terminal.close` - cleanly terminate the PTY child process group (`SIGHUP`/ConPTY close) and close the tab.

---

## 4. Acceptance Criteria

- Interactive TUI apps (`vim`, `less`, `htop`, colored `git diff`, `cargo test`) render accurately with proper alternate-screen restoration.
- Resizing a split pane reflows output smoothly without corrupting the prompt.
- Closing a terminal tab or quitting Littera leaves zero orphan shell processes.
- Idle terminal consumes ~0% CPU; rapid output (e.g., `yes | head -n 50000`) stays responsive without freezing the editor.
