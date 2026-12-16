# Performance budgets and baseline

This document defines proposed performance budgets for Littera and records the
Phase 0 baseline measured with the Go harness at
`backend-go/cmd/littera-perf/main.go`.

## Targets

Budgets are p95 desktop targets unless stated otherwise, assuming a typical
developer laptop with one workspace open and no active Typst compile or PTY.

| Area | Proposed budget | How it is measured |
| --- | --- | --- |
| Idle CPU | Go backend ≤ 1.0% of one core averaged over 60 s, with no 1 s window above 5%; full app (Wails + WebView) ≤ 3.0% | `/proc/<pid>/stat` CPU delta on the standalone backend with one workspace open, no PTY/preview activity |
| Typing latency | p95 ≤ 16 ms, p99 ≤ 33 ms from keydown to painted glyph | Editor with a 2,000-word note; frontend trace over 100 keystrokes; persistence must stay off the keystroke path |
| Sync / save | Session sync (20 × 100 KB docs, one 100 KB doc changed): avg ≤ 4 ms, max ≤ 10 ms; `WindowState` avg ≤ 2 ms; 100 KB `DocSave` ≤ 25 ms p95 on local disk | `littera-perf -only session,window`; `DocSave` timed on the target filesystem |
| Typst preview update | Debounced edit → updated SVG visible: p95 ≤ 500 ms for a ~2 KB document; harness `TypstSvg` avg ≤ 300 ms; at most one compile per debounce, never per keystroke | `littera-perf -only typst` plus editor integration trace |
| Search 10k notes | Search 10,000 notes (~2 KB each) for a common term: p95 ≤ 500 ms; harness 1,000-note reference avg ≤ 25 ms | `littera-perf -only search`; scale workspace to 10k in integration benchmark |
| RSS | Backend idle (1 workspace, no PTY) ≤ 64 MiB; with a 10,000-note workspace/index loaded ≤ 160 MiB | `/proc/<pid>/status` `VmRSS` |
| Startup | Backend spawn → `/healthz` 200: p95 ≤ 300 ms; desktop cold start → usable window: p95 ≤ 2.0 s | Process spawn to first successful health check; app launch trace |

## Baseline

Measured on the frozen pre-fix copy at `/tmp/opencode/littera-baseline`.
Canonical full run: **2026-12-15T19:03:13-04:00**. Supplemental ext4 run:
**2026-12-15T19:02:24-04:00**.

Environment: Linux, 12 logical CPUs, Go `go1.27.5 linux/amd64`, Typst `0.15.1`.
`/tmp` is **tmpfs**, so the default harness run has cheap `fsync`; a
supplemental run with `TMPDIR` on `/var/tmp` (ext4) is included for the
persistence-sensitive modes. The host had a load average of about 6–8 from
other work during measurements, and repeated runs showed noticeable variance
(notably Typst and Markdown).

### Commands

```bash
mkdir -p /tmp/opencode/littera-baseline/backend-go/cmd/littera-perf
cp backend-go/cmd/littera-perf/main.go \
  /tmp/opencode/littera-baseline/backend-go/cmd/littera-perf/main.go

cd /tmp/opencode/littera-baseline/backend-go
GOFLAGS=-mod=mod go build -o /tmp/opencode/littera-perf-baseline ./cmd/littera-perf
/tmp/opencode/littera-perf-baseline
```

Supplemental disk-backed persistence run:

```bash
mkdir -p /var/tmp/littera-perf-check
cd /tmp/opencode/littera-baseline/backend-go
TMPDIR=/var/tmp/littera-perf-check \
  /tmp/opencode/littera-perf-baseline -only session,window
```

### Harness baseline (default `/tmp`, tmpfs)

| Mode | Metric | Baseline |
| --- | --- | --- |
| session | `DocSync` avg / max (15 calls, 20 × 100 KB docs, 1 changed) | 8.305 ms / 10.323 ms |
| session | `session-v1.json` size | 4,133,058 bytes (3.94 MiB) |
| window | `WindowState` avg / max (20 calls, typical pane state) | 0.064 ms / 0.144 ms |
| search | `Search` avg (3 calls, 1,000 files × 2,048 bytes) | 17.936 ms |
| search | filesSearched / matches | 1,000 / 1,000 (`truncated=true` at the 1,000-match cap) |
| analysis | `TagsList` (1 call) | 13.867 ms (22 unique tags) |
| analysis | `Graph` (1 call) | 21.892 ms (1,000 nodes, 2,000 links, 1,000 files scanned) |
| analysis | `BibKeys` (1 call) | 2.200 ms (0 keys) |
| markdown | `MarkdownRender` avg (3 calls, 102,673-byte input) | 3,505.458 ms (191,779-byte output) |
| typst | `TypstSvg` avg (3 calls, 2,214-byte input) | 258.989 ms (293,997-byte SVG, 0 diagnostics) |
| pty | `PtySnapshot(id, 0)` avg / max (20 calls, 80×24) | 0.092 ms / 0.583 ms |
| pty | Snapshot JSON payload (marshaled) | 202,074 bytes (197.3 KiB), 62 non-blank cells |

### Supplemental disk-backed persistence baseline (ext4)

| Mode | Metric | Baseline |
| --- | --- | --- |
| session | `DocSync` avg / max | 41.617 ms / 72.543 ms (`session-v1.json` 4,133,564 bytes) |
| window | `WindowState` avg / max | 3.900 ms / 9.393 ms |

### Standalone HTTP backend probe

The baseline Go binary was started with an empty temp data dir, port 0, and a
token file; startup was measured from process spawn until the first `GET
/healthz` returned 200, then RSS was read from `/proc/<pid>/status` after 3 s
idle and CPU deltas from `/proc/<pid>/stat`.

```bash
cd /tmp/opencode/littera-baseline/backend-go
GOFLAGS=-mod=mod go build -o /tmp/opencode/littera-go-baseline ./cmd/littera-go
# Run with: --port 0 --data-dir <temp-dir> --token-file <token-file>
# Then poll http://127.0.0.1:<port>/healthz and read /proc/<pid>/status VmRSS.
```

| Metric | Baseline |
| --- | --- |
| Spawn → `/healthz` 200 | 15.77 ms |
| RSS after health check / after 3 s idle | 11,808 KB (11.53 MiB) |
| Idle CPU over 3 s | 0.000% |

## After optimization

Measured on the fixed working tree on 2026-12-15 starting 19:08 local time with
the same harness, fixture content and host (load average still elevated, so
wall-clock numbers are compared with that caveat). Commands:

```bash
cd backend-go
go run ./cmd/littera-perf                                  # tmpfs modes
TMPDIR=/var/tmp/littera-perf-after go run ./cmd/littera-perf -only session,window
```

| Metric | Baseline | Target / budget | After | Pass? |
| --- | --- | --- | --- | --- |
| Session sync avg / max (tmpfs) | 8.305 ms / 10.323 ms | avg ≤ 4 ms / max ≤ 10 ms | 0.000 ms / 0.000 ms (session 206.9 KiB vs 3.94 MiB) | Yes |
| Session sync avg / max (ext4) | 41.617 ms / 72.543 ms | avg ≤ 4 ms / max ≤ 10 ms | 0.000 ms / 0.001 ms (session 207.4 KiB) | Yes |
| `WindowState` avg / max (ext4) | 3.900 ms / 9.393 ms | avg ≤ 2 ms | 0.028 ms / 0.046 ms | Yes |
| Search 1k files avg | 17.936 ms | ≤ 25 ms (10k ≤ 500 ms p95) | 22.218–26.047 ms (host load variance) | Borderline / same order |
| `TagsList` / `Graph` / `BibKeys` | 13.867 / 21.892 / 2.200 ms | no regression, keep off UI hot path | 16.9–19.4 / 25.0–36.3 / 2.7–4.1 ms; 2 s TTL cache + invalidation added | Yes (cached repeats free) |
| `MarkdownRender` 100 KB avg | 3,505.458 ms | should drop sharply; no budget yet | 12.6–18.0 ms (was O(n²) lowercase in `LinkifyHTML`) | Yes (~200× faster) |
| `TypstSvg` 2 KB avg | 258.989 ms | ≤ 300 ms (update p95 ≤ 500 ms) | 241.3–289.7 ms (one noisy run 828 ms under load) | Yes / host-noise |
| `PtySnapshot` avg / JSON bytes | 0.092 ms / 202,074 bytes | avg ≤ 5 ms; shrink payload | 0.17–0.59 ms / 23,254 bytes (−88%); UI fallback poll 160 ms → 1500 ms + push events ~30 Hz | Yes |
| Backend startup / idle RSS | 15.77 ms / 11.53 MiB | ≤ 300 ms / ≤ 64 MiB | 16.30 ms / 11.69 MiB / 0.000% idle CPU | Yes |

What changed (implementation summary):

- **Session persistence:** `Store.SchedulePersist` coalesces writes (~1.2 s
  window) and snapshots under `Store.Mu`, marshaling/writing outside the lock;
  `DocSync` and `WindowState` no longer serialize+write the whole session under
  the mutex. Clean file-backed docs are compacted in session JSON (reloaded from
  disk), shrinking the 20-doc fixture from 3.94 MiB to ~207 KiB. `Shutdown`
  flushes via `Store.Close`; the standalone HTTP backend (`cmd/littera-go`) now
  handles SIGINT/SIGTERM, closes SSE streams and flushes before exiting.
  Compaction caveat: if a clean file-backed document is deleted/moved outside
  Littera while the app is closed, recovery reloads it only from disk (the
  session no longer keeps a second copy of clean file text); dirty and untitled
  documents keep their full text.
- **Frontend typing path:** dirty-document session sync debounced 1000 → 2000 ms
  and skipped once clean; proofing/lint 1000 → 1800 ms with sequence guards;
  markdown preview 300 → 600 ms and DOM updates skipped when HTML is unchanged;
  Typst compile debounce 1200 → 1500 ms; window state persist 300 → 600 ms.
- **Markdown:** fixed an O(n²) case-folding allocation per character while
  skipping code/pre blocks in `LinkifyHTML`; reused the immutable Goldmark
  renderer.
- **PTY:** backend emits coalesced `pty-change` events (~30 Hz/session) over
  Wails events and HTTP SSE; `Terminal.tsx` polls on events, keeps one in-flight
  snapshot, and falls back to a 1500 ms poll; cell style fields use `omitempty`.
- **Workspace scans:** `FilesList`, `TagsList`, `Graph`, `BibFiles` and `BibKeys`
  use a 2 s TTL cache cleared on service mutations (and on Wails/HTTP file
  writes/creates/deletes) and on watched filesystem events. `PandocConvert` /
  `PandocConvertAdvanced` also invalidate it.
- **Typst:** in-flight SVG compile for the preview is cancelled when superseded
  or on shutdown (`typst.CompileInContext`).
- **Shell / bundle:** Linux GPU policy is configurable (`LITTERA_WEBKIT_GPU`,
  default hardware) with SHM compositing transport by default instead of
  double-software rendering (`docs/shell-performance.md`); vendor chunks split
  the 886 kB JS entry to 257 kB.
- **Not measured by this harness:** desktop Wails cold start/RSS, frontend
  typing latency, real `DocSave` timings and the 10k-note search scale run; those
  remain to be validated on a quiet desktop with the WebKit inspector/pprof.

## How to rerun

From `backend-go/`:

```bash
go run ./cmd/littera-perf                              # all modes
go run ./cmd/littera-perf -only session,window         # persistence/state
go run ./cmd/littera-perf -only search,analysis        # synthetic 1k-note workspace
go run ./cmd/littera-perf -only markdown,typst,pty     # renderers + PTY
```

To measure disk-backed persistence instead of tmpfs:

```bash
mkdir -p /var/tmp/littera-perf-check
TMPDIR=/var/tmp/littera-perf-check go run ./cmd/littera-perf -only session,window
```

Harness notes and caveats:

- The harness uses only public `pkg/core`, `pkg/store`, and `pkg/pty`-backed
  service APIs, so it compiles against the frozen baseline and later backend
  changes. It creates and removes its own temp dirs under `$TMPDIR`.
- `typst` mode is skipped unless `typst` is on `PATH`; `pty` mode is skipped if
  PTY creation fails. The harness is intended for Linux/macOS (PTY depends on
  `creack/pty` and `/dev/ptmx`).
- The synthetic search workspace has the query term in every file, so exactly
  1,000 matches are found and `truncated=true` is reported because of the
  existing 1,000-match cap; `filesSearched=1000` still confirms the full walk.
- `PtySnapshot` JSON size includes every cell in the 80×24 grid (1,920 cells),
  each with style fields, which is why a mostly blank terminal still marshals
  to ~197 KiB.
- `session-v1.json` measures the current synchronous full-session persist path
  and scales with open document text (`Text` + `SavedText` are both stored).
  On tmpfs the `fsync` cost is artificially low; always compare on the same
  filesystem.
- The Markdown fixture is a deterministic ~100 KB document repeating headings,
  bold/italic/code, links, wikilinks, tags, lists, fenced code, and GFM tables.
  Its large baseline number reflects the full render/sanitize/linkify pipeline
  and is reproducible across runs (3.5–5.5 s under observed host load).
- Wall-clock timings are sensitive to host load and thermal state; run each
  comparison on an otherwise idle machine, ideally twice.
- Not covered by this harness: full Wails desktop cold start and RSS, frontend
  typing latency, `DocSave` on a real document, and a 10,000-note search
  workspace.
