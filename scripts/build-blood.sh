#!/usr/bin/env bash
# Build the Blood backend sidecar to bin/littera-blood (or $1 if given).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/bin/littera-blood}"

command -v blood >/dev/null 2>&1 || { echo "blood compiler not found on PATH" >&2; exit 1; }

mkdir -p "$(dirname "$OUT")"
(cd "$ROOT/backend-blood" && blood build littera.main -o "$OUT")
echo "built $OUT"
