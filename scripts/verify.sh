#!/usr/bin/env bash
# Full local verification gate for Littera (Blood backend + Wails shell + frontend).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export GOFLAGS="${GOFLAGS:--mod=mod}"

echo "== frontend: typecheck + production build =="
(cd frontend && npx tsc --noEmit && npx vite build)

echo "== blood backend =="
if command -v blood >/dev/null 2>&1; then
  (cd backend-blood && blood check && blood lint && blood test)
  mkdir -p "$ROOT/bin"
  (cd backend-blood && blood build littera.main -o "$ROOT/bin/littera-blood")
  "$ROOT/scripts/hardening-smoke.sh" "$ROOT/bin/littera-blood"
else
  echo "blood compiler not found on PATH; skipping Blood backend gate"
fi

echo "== wails shell: vet + build =="
go vet ./services/... .
VERIFY_BIN="$(mktemp "${TMPDIR:-/tmp}/littera-verify.XXXXXX")"
trap 'rm -f "$VERIFY_BIN"' EXIT
go build -o "$VERIFY_BIN" .

echo "verify: OK"
