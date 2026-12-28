#!/usr/bin/env bash
# Performance smoke for the Blood sidecar: starts it on a synthetic workspace
# and prints timings for startup, cached scans, search, doc sync and perf log.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="${1:-$ROOT/bin/littera-blood}"
[[ -x "$BIN" ]] || { echo "missing $BIN (run scripts/build-blood.sh)" >&2; exit 1; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/littera-perf-blood.XXXXXX")"
trap 'kill "${PID:-}" 2>/dev/null || true; rm -rf "$WORK"' EXIT
WS="$WORK/ws"; DATA="$WORK/data"
mkdir -p "$WS" "$DATA"
python3 - "$WS" <<'PY'
import sys
root = sys.argv[1]
body = ("# Note\nPlain filler sentence about notes, folders, typography and writing flow. "
        "The rest keeps the synthetic note near two kilobytes.\n") * 8
for i in range(1000):
    open(f"{root}/note{i:04d}.md", "w").write(body + f"\nneedle{i}\n")
PY

start=$(date +%s%N)
"$BIN" --port 0 --data-dir "$DATA" > "$WORK/out.txt" 2>&1 &
PID=$!
port=""; token=""
for _ in $(seq 1 200); do
  port=$(grep LITTERA_GO_PORT "$WORK/out.txt" 2>/dev/null | cut -d= -f2 || true)
  token=$(grep LITTERA_GO_TOKEN "$WORK/out.txt" 2>/dev/null | cut -d= -f2 || true)
  [[ -n "$port" && -n "$token" ]] && break
  sleep 0.02
done
B="http://127.0.0.1:$port"; H="Authorization: Bearer $token"
curl -s -m 3 "$B/healthz" > /dev/null
end=$(date +%s%N); echo "startup_ms=$(( (end - start) / 1000000 ))"

curl -s -m 5 -H "$H" -X POST "$B/v1/workspaces/open" -d "{\"path\":\"$WS\"}" > /dev/null
for mode in 1 2; do
  s=$(date +%s%N)
  curl -s -m 10 -H "$H" "$B/v1/files/list?root=$WS" > /dev/null
  e=$(date +%s%N); echo "files_list_${mode}_ms=$(( (e - s) / 1000000 ))"
done
for mode in 1 2; do
  s=$(date +%s%N)
  curl -s -m 10 -H "$H" "$B/v1/tags/list?root=$WS" > "$WORK/tags.json"
  e=$(date +%s%N); echo "tags_list_${mode}_ms=$(( (e - s) / 1000000 ))"
done
s=$(date +%s%N)
curl -s -m 15 -H "$H" -X POST "$B/v1/search" -d "{\"root\":\"$WS\",\"query\":\"needle\"}" > "$WORK/search.json"
e=$(date +%s%N)
echo "search_ms=$(( (e - s) / 1000000 )) $(python3 - "$WORK/search.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
print(f"files={d['filesSearched']} matches={len(d['matches'])} server_ms={d['elapsedMs']}")
PY
)"
if command -v typst >/dev/null 2>&1; then
  s=$(date +%s%N)
  curl -s -m 15 -H "$H" -X POST "$B/v1/typst/svg" -d '{"path":"'$WS'/note.md","content":"= Perf\nHello"}' > "$WORK/svg.json"
  e=$(date +%s%N); echo "typst_svg_ms=$(( (e - s) / 1000000 ))"
fi
echo "perf_log=$(curl -s -m 3 -H "$H" "$B/v1/debug/perf")"
