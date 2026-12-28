#!/usr/bin/env bash
# Adversarial HTTP smoke for the Blood sidecar: malformed queries, broken JSON,
# extreme numbers and bad paths must never trap the server.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="${1:-$ROOT/bin/littera-blood}"
[[ -x "$BIN" ]] || { echo "missing $BIN (run scripts/build-blood.sh)" >&2; exit 1; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/littera-hardening.XXXXXX")"
PID=""
trap '[[ -n "${PID:-}" ]] && kill "$PID" 2>/dev/null || true; rm -rf "$WORK"' EXIT
WS="$WORK/ws"; DATA="$WORK/data"
mkdir -p "$WS" "$DATA"
printf '# Note\n\nhello needle\n' > "$WS/note.md"

"$BIN" --port 0 --data-dir "$DATA" > "$WORK/out.txt" 2>&1 &
PID=$!
port=""; token=""
for _ in $(seq 1 200); do
  port=$(grep LITTERA_GO_PORT "$WORK/out.txt" 2>/dev/null | cut -d= -f2 || true)
  token=$(grep LITTERA_GO_TOKEN "$WORK/out.txt" 2>/dev/null | cut -d= -f2 || true)
  [[ -n "$port" && -n "$token" ]] && break
  sleep 0.02
done
[[ -n "$port" && -n "$token" ]] || { echo "sidecar did not start" >&2; cat "$WORK/out.txt" >&2 || true; exit 1; }
B="http://127.0.0.1:$port"; H="Authorization: Bearer $token"
REQS=0

alive() {
  kill -0 "$PID" 2>/dev/null || { echo "FAIL: sidecar exited (see below)" >&2; tail -n 30 "$WORK/out.txt" >&2 || true; exit 1; }
}

req() { # method path [data]
  local method="$1" path="$2" data="${3-}"
  if [[ -n "$data" ]]; then
    curl -sS -m 10 -o /dev/null -X "$method" -H "$H" -H "Content-Type: application/json" --data-binary "$data" "$B$path"
  else
    curl -sS -m 10 -o /dev/null -X "$method" -H "$H" "$B$path"
  fi
  REQS=$((REQS + 1))
  alive
}

reqf() { # method path file
  local method="$1" path="$2" file="$3"
  curl -sS -m 10 -o /dev/null -X "$method" -H "$H" -H "Content-Type: application/json" --data-binary "@$file" "$B$path"
  REQS=$((REQS + 1))
  alive
}

req POST /v1/workspaces/open "{\"path\":\"$WS\"}"

# Malformed query strings: pairs without '=', bad percent escapes, invalid UTF-8.
req GET "/v1/files/list?root"
req GET "/v1/files/list?root=%"
req GET "/v1/files/list?root=%FF"
req GET "/v1/files/list?root=%2"
req GET "/v1/tags/list?root"
req GET "/v1/graph?root"
req GET "/v1/bib/keys?root"
req GET "/v1/bootstrap?window"
req GET "/v1/bootstrap?window=%FF"
req GET "/v1/fs/exists?path"
req GET "/v1/targets/get?path"
req GET "/v1/pty/1/snapshot?known=999999999999999999999999"
req GET "/v1/pty/@bad/scroll?lines=999999999999999999999999"

# Broken/non-object JSON bodies across inline and worker routes.
printf '{' > "$WORK/bad.json"
printf 'null' > "$WORK/null.json"
printf '[]' > "$WORK/array.json"
printf '"string"' > "$WORK/string.json"
printf '{"documents":123,"window":42}' > "$WORK/types.json"
printf '{"documents":[{"id":123,"text":null,"revision":"x"}]}' > "$WORK/docs.json"
printf '{"path":123,"content":[],"cols":"a","rows":null,"lines":9223372036854775807}' > "$WORK/fields.json"
printf '{"id":999999999999999999999999999999,"path":null,"content":"# hi"}' > "$WORK/ids.json"
printf '\xff\xfe\x00{' > "$WORK/bytes.json"
for f in bad null array string types docs fields ids bytes; do
  for path in \
    /v1/search /v1/replace /v1/wikilinks/preview /v1/projects/save \
    /v1/projects/combine /v1/citations/format /v1/window/state \
    /v1/documents/sync /v1/documents/save /v1/documents/migrate \
    /v1/transfer/create /v1/transfer/receive /v1/images/save \
    /v1/images/read /v1/targets/set /v1/lint/markdown /v1/lint/typst \
    /v1/proofing/readability /v1/markdown/render /v1/mermaid/fix; do
    reqf POST "$path" "$WORK/$f.json"
  done
done

# Adversarial content for parsers (multibyte, brackets, fences, frontmatter).
python3 - "$WORK" <<'PY'
import json, sys
work = sys.argv[1]
def w(name, obj):
    with open(f"{work}/{name}.json", "w") as f:
        json.dump(obj, f, ensure_ascii=False)
weird = "\ufeff---\ntags: [\n---\n\n[[[[ ``` \n# \n[[ünïcode|alias]]\n<link href=\"javascript:alert(1)\">\n😀"
w("render", {"content": weird})
w("searchq", {"root": "/tmp", "query": "(((", "useRegex": True, "caseSensitive": True})
w("lintmd", {"root": "", "text": weird})
w("linttyp", {"text": weird + "\nTODO\n// comment\n/* open"})
w("readability", {"text": weird * 200})
w("spell", {"text": "zzzz " * 500, "lang": "en"})
w("tagrename", {"root": "/tmp", "oldTag": "#", "newTag": ":::"})
w("wikiprev", {"root": "/tmp", "oldPath": "", "newPath": "/"})
w("types", {"path": "/tmp", "words": 9223372036854775807})
w("searchcancel", {"window": "\u0000"})
PY
for f in render searchq lintmd linttyp readability spell tagrename wikiprev types searchcancel; do
  case "$f" in
    render) path=/v1/markdown/render ;;
    searchq) path=/v1/search ;;
    lintmd) path=/v1/lint/markdown ;;
    linttyp) path=/v1/lint/typst ;;
    readability) path=/v1/proofing/readability ;;
    spell) path=/v1/proofing/spell ;;
    tagrename) path=/v1/tags/rename ;;
    wikiprev) path=/v1/wikilinks/preview ;;
    types) path=/v1/targets/set ;;
    searchcancel) path=/v1/search/cancel ;;
  esac
  reqf POST "$path" "$WORK/$f.json"
done

# Extreme PTY numbers and scroll deltas.
pty_json="$(curl -sS -m 5 -H "$H" -H 'Content-Type: application/json' -X POST "$B/v1/pty" --data-binary '{"cols":-9223372036854775808,"rows":9223372036854775807}')"
REQS=$((REQS + 1)); alive
pty_id="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("id",0))' "$pty_json" 2>/dev/null || echo 0)"
req POST "/v1/pty/$pty_id/scroll" '{"lines":9223372036854775807}'
req POST "/v1/pty/$pty_id/scroll" '{"lines":-9223372036854775807}'
req POST "/v1/pty/$pty_id/resize" '{"cols":9223372036854775807,"rows":-9223372036854775808}'
req POST "/v1/pty/$pty_id/snapshot" '{"known":18446744073709551615}'
req POST "/v1/pty/$pty_id/close" '{}'

# Doc revision at u64::MAX then accept-reload (revision increment must not trap).
doc_json="$(curl -sS -m 5 -H "$H" -H 'Content-Type: application/json' -X POST "$B/v1/documents/open" --data-binary "{\"path\":\"$WS/note.md\"}")"
REQS=$((REQS + 1)); alive
python3 - "$WORK" "$doc_json" <<'PY'
import json, sys
work, raw = sys.argv[1], sys.argv[2]
d = json.loads(raw)
if not isinstance(d, dict) or "id" not in d:
    raise SystemExit(0)
d["text"] = "changed by hardening smoke\n"
d["revision"] = 18446744073709551615
with open(f"{work}/sync-max.json", "w") as f:
    json.dump({"documents": [d]}, f)
with open(f"{work}/reload-id.json", "w") as f:
    json.dump({"id": d["id"]}, f)
PY
if [[ -f "$WORK/sync-max.json" && -f "$WORK/reload-id.json" ]]; then
  reqf POST /v1/documents/sync "$WORK/sync-max.json"
  reqf POST /v1/documents/accept-reload "$WORK/reload-id.json"
fi

# Bad paths and unsupported values.
req POST /v1/workspaces/open '{"path":"relative/path"}'
req POST /v1/workspaces/open '{"path":"/tmp/../etc"}'
req POST /v1/workspaces/open '{"path":"/nonexistent/littera-hardening"}'
req POST /v1/fs/read '{"path":"relative"}'
req POST /v1/fs/read '{"path":"/etc/passwd"}'
req POST /v1/fs/read '{"path":"/tmp/x\u0000y"}'
req POST /v1/watch '{"path":"/nonexistent/littera-hardening"}'
req POST /v1/unwatch '{"path":"/nonexistent/littera-hardening"}'
req POST /v1/typst/export-pages '{"format":"svg","dest":"/nonexistent/x.txt","content":"x","path":"/tmp/a.typ","ppi":9223372036854775807}'
req POST /v1/transfer/receive '{"token":"\u0000"}'
req POST /v1/transfer/ack '{"token":"\u0000"}'

# Unauthenticated and odd-header requests.
curl -sS -m 5 -o /dev/null "$B/v1/bootstrap?window" || true
curl -sS -m 5 -o /dev/null -X OPTIONS -H "Origin: http://evil.example" "$B/v1/search" || true
REQS=$((REQS + 2)); alive

curl -sS -m 3 -o /dev/null "$B/healthz"
alive
echo "hardening: OK ($REQS requests)"
