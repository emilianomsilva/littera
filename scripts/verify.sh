#!/usr/bin/env bash
# Full local verification gate for Littera (Go backend + Wails services + frontend).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export GOFLAGS="${GOFLAGS:--mod=mod}"

echo "== frontend: typecheck + production build =="
(cd frontend && npx tsc --noEmit && npx vite build)

echo "== backend: vet + race tests =="
(cd backend-go && go vet ./... && go test -race ./...)

echo "== root services: vet + tests + build =="
go vet ./services/... .
go test ./services/...
VERIFY_BIN="$(mktemp "${TMPDIR:-/tmp}/littera-verify.XXXXXX")"
trap 'rm -f "$VERIFY_BIN"' EXIT
go build -o "$VERIFY_BIN" .

echo "== performance smoke (harness) =="
(cd backend-go && go run ./cmd/littera-perf -only session,window,markdown,pty)

echo "verify: OK"
