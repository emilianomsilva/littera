# Installing and updating Littera

Littera ships a Linux installer at [`scripts/install.sh`](../scripts/install.sh).
The same script supports clean installs, in-place updates of existing
installations, and installation from a one-line `curl` command.

## Quick install / update

System-wide (uses `sudo` only for the final file installation):

```bash
curl -fsSL https://raw.githubusercontent.com/emilianomsilva/littera/main/scripts/install.sh | bash
```

Per-user installation without `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/emilianomsilva/littera/main/scripts/install.sh | bash -s -- --user
```

The remote command downloads the current `main` branch into a temporary build
directory, builds the frontend and Go binary, cleans up the temporary checkout,
and installs the result. It never runs the build itself as root.

## Local checkout

```bash
git clone https://github.com/emilianomsilva/littera.git
cd littera
./scripts/install.sh            # auto-detect existing install/update target
./scripts/install.sh --user     # force user-local install
./scripts/install.sh --system   # force system-wide install
```

### Build requirements

- Linux
- Go 1.26 or newer
- Node.js with npm
- Git (required for the remote `curl` workflow)
- C compiler and GTK4/WebKitGTK 6.0 development headers, for example on
  Debian/Ubuntu: `libgtk-4-dev libwebkitgtk-6.0-dev`
- Runtime libraries: `libgtk-4-1` and `libwebkitgtk-6.0-4` (package names vary
  by distribution)

The script only invokes `sudo` for the final system-wide file operations. Do
not run the script itself with `sudo`; building as root would leave
`frontend/dist` owned by root and break later builds by your user.

## Update behavior

On each run the installer looks for an existing installation:

1. System binary at `/usr/local/bin/littera` or `/usr/bin/littera`
2. User binary at `~/.local/bin/littera`

If one exists, it is **updated in place** using atomic file replacement, so an
older version with a different path is not left behind in the chosen location.
If no installation exists, a clean install is performed.

Owned files:

| Scope | Binary | Desktop entry | Icons |
| --- | --- | --- | --- |
| System | `/usr/local/bin/littera` (or existing `/usr/bin/littera`) | `/usr/share/applications/com.littera.ide.desktop` | `/usr/share/icons/hicolor/{1024x1024,scalable}/apps/com.littera.ide.{png,svg}` |
| User | `~/.local/bin/littera` | `~/.local/share/applications/com.littera.ide.desktop` | `~/.local/share/icons/hicolor/{1024x1024,scalable}/apps/com.littera.ide.{png,svg}` |

The installer also removes the legacy duplicate `littera.desktop` entry and
refreshes the desktop/icon caches when the helper tools are available.

User data such as workspaces, session state, and preferences is never modified.
A running Littera process is not killed; restart it after updating.

If you switch between `--user` and system-wide installs, the previous copy in the
other location is intentionally left in place. Remove the unwanted copy using
the paths in the table above (or the uninstall commands below).

## Options

```text
--system      Install for all users (/usr/local/bin or /usr/bin, /usr/share)
--user        Install for the current user only (~/.local, no sudo)
--no-build    Use an existing bin/littera from a local checkout
-h, --help    Show help
```

## Uninstall

User-local:

```bash
rm -f ~/.local/bin/littera
rm -f ~/.local/share/applications/com.littera.ide.desktop
rm -f ~/.local/share/applications/littera.desktop
rm -f ~/.local/share/icons/hicolor/1024x1024/apps/com.littera.ide.png
rm -f ~/.local/share/icons/hicolor/scalable/apps/com.littera.ide.svg
update-desktop-database ~/.local/share/applications 2>/dev/null || true
```

System-wide:

```bash
sudo rm -f /usr/local/bin/littera
sudo rm -f /usr/share/applications/com.littera.ide.desktop
sudo rm -f /usr/share/applications/littera.desktop
sudo rm -f /usr/share/icons/hicolor/1024x1024/apps/com.littera.ide.png
sudo rm -f /usr/share/icons/hicolor/scalable/apps/com.littera.ide.svg
sudo update-desktop-database /usr/share/applications 2>/dev/null || true
```

Remove `~/.local/share/com.littera.ide` only if you also want to delete sessions
and preferences.
