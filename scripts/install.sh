#!/usr/bin/env bash
# Build and install/update Littera on Linux.
#
# By default the current source tree is built, an existing installation is
# updated in place, and a fresh clean install is performed when none exists.
# User documents, sessions and preferences are never modified.
set -Eeuo pipefail

SCRIPT_PATH="${BASH_SOURCE[0]:-}"
ROOT=""
if [[ -n "$SCRIPT_PATH" && -f "$SCRIPT_PATH" ]]; then
  CANDIDATE_ROOT="$(cd "$(dirname "$SCRIPT_PATH")/.." 2>/dev/null && pwd || true)"
  if [[ -f "$CANDIDATE_ROOT/go.mod" && -d "$CANDIDATE_ROOT/frontend" ]]; then
    ROOT="$CANDIDATE_ROOT"
  fi
fi
BOOTSTRAP=0
[[ -n "$ROOT" ]] || BOOTSTRAP=1
CHECKOUT=""
REPO_URL="${LITTERA_REPO_URL:-https://github.com/emilianomsilva/littera.git}"
REPO_REF="${LITTERA_REF:-main}"
APP_NAME="littera"
MODE="auto"
DO_BUILD=1
WORK=""
TMP_BIN=""
TMP_DESKTOP=""
TMP_ICON=""
TMP_SVG=""
NEED_SUDO=0
APP_ID="com.littera.ide"
DESKTOP_NAME="$APP_ID.desktop"

usage() {
  cat <<'EOF'
Usage: scripts/install.sh [options]

Builds Littera from this repository (or from GitHub when piped through curl)
and installs it, replacing an existing installation when present. On first
run with no existing app it performs a clean install.

Options:
  --system      Install for all users (/usr/local/bin or /usr/bin, /usr/share)
  --user        Install for the current user only (~/.local, no sudo)
  --no-build    Use the existing bin/littera binary instead of rebuilding
  -h, --help    Show this help

Automatic target detection:
  1. Existing system installation (update it)
  2. Existing user installation (update it)
  3. No installation: system install if root/sudo is available, else user install
EOF
}

log() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# Never run the build as root. The script elevates only the final install
# steps via sudo; building as root leaves frontend/dist root-owned and breaks
# subsequent builds run by the repository owner.
if [[ "$EUID" -eq 0 ]]; then
  if [[ -n "${SUDO_USER:-}" ]]; then
    die "run this script as your normal user, without sudo (sudo is invoked only when installing system-wide)"
  fi
  if [[ -n "$ROOT" ]]; then
    REPO_OWNER_UID="$(stat -c '%u' "$ROOT" 2>/dev/null || echo 0)"
    if [[ "$REPO_OWNER_UID" -ne 0 ]]; then
      die "run this script as your normal user, without sudo (sudo is invoked only when installing system-wide)"
    fi
  fi
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --system) MODE="system" ;;
    --user) MODE="user" ;;
    --no-build) DO_BUILD=0 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (use --help)" ;;
  esac
  shift
done

[[ "$(uname -s)" == "Linux" ]] || die "this installer currently supports Linux only"

if [[ "$BOOTSTRAP" -eq 1 ]]; then
  [[ "$DO_BUILD" -eq 1 ]] || die "--no-build requires running scripts/install.sh from a local checkout"
  command -v git >/dev/null 2>&1 || die "git is required for remote installation; install git or run from a local checkout"
  log "Fetching Littera source from $REPO_URL ($REPO_REF)..."
  CHECKOUT="$(mktemp -d "${TMPDIR:-/tmp}/littera-source.XXXXXX")"
  if ! GIT_TERMINAL_PROMPT=0 git clone --depth 1 --branch "$REPO_REF" "$REPO_URL" "$CHECKOUT/littera"; then
    rm -rf "$CHECKOUT"
    CHECKOUT=""
    die "could not fetch $REPO_URL ($REPO_REF)"
  fi
  ROOT="$CHECKOUT/littera"
fi

SYSTEM_BIN=""
for candidate in /usr/local/bin/littera /usr/bin/littera; do
  if [[ -e "$candidate" || -L "$candidate" ]]; then
    SYSTEM_BIN="$candidate"
    break
  fi
done
USER_BIN="$HOME/.local/bin/littera"
HAS_SYSTEM_APP=0
if [[ -n "$SYSTEM_BIN" || -e "/usr/share/applications/$DESKTOP_NAME" || -e /usr/share/applications/littera.desktop ]]; then
  HAS_SYSTEM_APP=1
fi
HAS_USER_APP=0
if [[ -e "$USER_BIN" || -e "$HOME/.local/share/applications/$DESKTOP_NAME" || -e "$HOME/.local/share/applications/littera.desktop" ]]; then
  HAS_USER_APP=1
fi

if [[ "$MODE" == "auto" ]]; then
  if [[ "$HAS_SYSTEM_APP" -eq 1 ]]; then
    MODE="system"
  elif [[ "$HAS_USER_APP" -eq 1 ]]; then
    MODE="user"
  elif [[ "$EUID" -eq 0 ]] || command -v sudo >/dev/null 2>&1; then
    MODE="system"
  else
    MODE="user"
  fi
fi

if [[ "$MODE" == "system" ]]; then
  BINDIR="$(dirname "${SYSTEM_BIN:-/usr/local/bin/littera}")"
  APPDIR="/usr/share/applications"
  ICONBASE="/usr/share/icons/hicolor"
  if [[ "$EUID" -ne 0 ]]; then
    command -v sudo >/dev/null 2>&1 || die "system install needs root or sudo; use --user for a per-user install"
    NEED_SUDO=1
  fi
else
  BINDIR="$HOME/.local/bin"
  APPDIR="$HOME/.local/share/applications"
  ICONBASE="$HOME/.local/share/icons/hicolor"
fi
ICONDIR="$ICONBASE/1024x1024/apps"
SCALABLE_ICONDIR="$ICONBASE/scalable/apps"
BIN_DEST="$BINDIR/$APP_NAME"
DESKTOP_DEST="$APPDIR/$DESKTOP_NAME"
LEGACY_DESKTOP="$APPDIR/$APP_NAME.desktop"
ICON_DEST="$ICONDIR/$APP_ID.png"
SVG_DEST="$SCALABLE_ICONDIR/$APP_ID.svg"

if [[ -e "$BIN_DEST" || -e "$DESKTOP_DEST" || -e "$LEGACY_DESKTOP" ]]; then
  ACTION="update"
else
  ACTION="install"
fi

run_priv() {
  if [[ "$NEED_SUDO" -eq 1 ]]; then
    sudo "$@"
  else
    "$@"
  fi
}

cleanup() {
  [[ -n "$WORK" ]] && rm -rf "$WORK"
  [[ -n "$CHECKOUT" ]] && rm -rf "$CHECKOUT"
  if [[ -n "$TMP_BIN" || -n "$TMP_DESKTOP" || -n "$TMP_ICON" || -n "$TMP_SVG" || -n "${TMP_BLOOD:-}" ]]; then
    run_priv rm -f "$TMP_BIN" "$TMP_DESKTOP" "$TMP_ICON" "$TMP_SVG" "${TMP_BLOOD:-}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

log "Repository: $ROOT"
log "Target: $MODE ($BIN_DEST)"

# --- build ---------------------------------------------------------------
if [[ "$DO_BUILD" -eq 0 ]]; then
  BUILT_BIN="$ROOT/bin/$APP_NAME"
  [[ -x "$BUILT_BIN" ]] || die "--no-build requires an executable $BUILT_BIN"
  log "Using existing binary: $BUILT_BIN"
else
  command -v go >/dev/null 2>&1 || die "Go is required to build Littera"
  command -v npm >/dev/null 2>&1 || die "npm is required to build the frontend"
  for build_path in "$ROOT/frontend" "$ROOT/frontend/dist" "$ROOT/frontend/dist/assets"; do
    if [[ -e "$build_path" && ! -w "$build_path" ]]; then
      die "$build_path is not writable by $(id -un). Fix ownership first: sudo chown -R $(id -un):$(id -gn) \"$ROOT/frontend/dist\""
    fi
  done
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/littera-install.XXXXXX")"
  BUILT_BIN="$WORK/$APP_NAME"

  log "Building frontend..."
  (
    cd "$ROOT/frontend"
    if [[ ! -d node_modules ]]; then
      if [[ -f package-lock.json ]]; then
        npm ci
      else
        npm install
      fi
    fi
    npm run build
  )

  log "Building Blood sidecar (embedded into littera)..."
  command -v blood >/dev/null 2>&1 || die "blood compiler is required to build littera-blood"
  mkdir -p "$ROOT/bin"
  (cd "$ROOT/backend-blood" && blood build littera.main -o "$ROOT/bin/littera-blood")

  log "Building Littera binary..."
  (
    cd "$ROOT"
    CGO_ENABLED="${CGO_ENABLED:-1}" go build \
      -tags production \
      -trimpath \
      -buildvcs=false \
      -ldflags="-w -s" \
      -o "$BUILT_BIN" \
      .
  )
  [[ -x "$BUILT_BIN" ]] || die "build finished without producing $BUILT_BIN"
fi

# --- prepare desktop entry ----------------------------------------------
ICON_SRC="$ROOT/build/appicon.png"
SVG_SRC="$ROOT/littera.svg"
[[ -f "$ICON_SRC" ]] || die "missing application icon: $ICON_SRC"
[[ -f "$SVG_SRC" ]] || die "missing scalable application icon: $SVG_SRC"
[[ -n "$WORK" ]] || WORK="$(mktemp -d "${TMPDIR:-/tmp}/littera-install.XXXXXX")"

DESKTOP_EXEC="$BIN_DEST"
if [[ "$DESKTOP_EXEC" =~ [[:space:]] ]]; then
  DESKTOP_EXEC="\"${DESKTOP_EXEC//\"/\\\"}\""
fi
cat > "$WORK/$DESKTOP_NAME" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Littera
GenericName=Typst & Markdown IDE
Comment=Desktop IDE for Typst and Markdown with live preview
Exec=$DESKTOP_EXEC %F
TryExec=$BIN_DEST
Icon=$APP_ID
Terminal=false
Categories=Development;
Keywords=typst;markdown;editor;ide;notes;zettelkasten;
MimeType=text/typst;
StartupNotify=true
StartupWMClass=$APP_ID
EOF

# --- install atomically --------------------------------------------------
log "Preparing install directories..."
run_priv mkdir -p "$BINDIR" "$APPDIR" "$ICONDIR" "$SCALABLE_ICONDIR"

TMP_BIN="$BINDIR/.littera.install.$$"
TMP_DESKTOP="$APPDIR/.$DESKTOP_NAME.install.$$"
TMP_ICON="$ICONDIR/.$APP_ID.png.install.$$"
TMP_SVG="$SCALABLE_ICONDIR/.$APP_ID.svg.install.$$"

run_priv cp "$BUILT_BIN" "$TMP_BIN"
run_priv chmod 0755 "$TMP_BIN"
run_priv rm -f "$BINDIR/littera-blood"
run_priv cp "$WORK/$DESKTOP_NAME" "$TMP_DESKTOP"
run_priv chmod 0644 "$TMP_DESKTOP"
run_priv cp "$ICON_SRC" "$TMP_ICON"
run_priv chmod 0644 "$TMP_ICON"
run_priv cp "$SVG_SRC" "$TMP_SVG"
run_priv chmod 0644 "$TMP_SVG"

# Atomic rename replaces a running executable without ETXTBSY.
run_priv mv -f "$TMP_BIN" "$BIN_DEST"
run_priv mv -f "$TMP_DESKTOP" "$DESKTOP_DEST"
run_priv mv -f "$TMP_ICON" "$ICON_DEST"
run_priv mv -f "$TMP_SVG" "$SVG_DEST"
TMP_BIN=""
TMP_DESKTOP=""
TMP_ICON=""
TMP_SVG=""

# Remove the old installers' duplicate lowercase desktop entry.
run_priv rm -f "$LEGACY_DESKTOP"

# Refresh desktop/icon caches when the helpers are available.
if command -v update-desktop-database >/dev/null 2>&1; then
  run_priv update-desktop-database -q "$APPDIR" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1 && [[ -d "$ICONBASE" ]]; then
  run_priv gtk-update-icon-cache -q -t -f "$ICONBASE" >/dev/null 2>&1 || true
fi

if [[ "$ACTION" == "update" ]]; then
  log "Updated Littera at $BIN_DEST"
else
  log "Installed Littera at $BIN_DEST"
fi
log "Desktop entry: $DESKTOP_DEST"
log "Icon: $ICON_DEST"
log "Scalable icon: $SVG_DEST"
log "Your workspaces, sessions and preferences were left untouched."

case ":$PATH:" in
  *":$BINDIR:"*) ;;
  *) warn "$BINDIR is not in your PATH; launch from the desktop menu or run $BIN_DEST directly" ;;
esac
if command -v pgrep >/dev/null 2>&1 && pgrep -x "$APP_NAME" >/dev/null 2>&1; then
  warn "Littera is currently running; restart it to use the new version"
fi
