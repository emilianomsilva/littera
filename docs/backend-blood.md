# Blood backend

Littera's backend is implemented in Blood in `backend-blood/` (Blood 0.0.25).
The previous Go backend (`backend-go/`, `services/app.go`) has been removed
and remains only in git history.

## How it runs

The Wails shell (`main.go`) **embeds** `bin/littera-blood` directly via
`//go:embed bin/littera-blood`, so Littera is distributed and installed as a
single `littera` executable. On launch:

1. If `$LITTERA_BLOOD_BIN` is set and exists, that binary is used (dev override).
2. Otherwise the embedded binary is extracted once to
   `~/.cache/littera/littera-blood-<hash>` (reused on subsequent launches).

The shell spawns it as a sidecar process, reads the `LITTERA_GO_PORT=` /
`LITTERA_GO_TOKEN=` handshake lines, and opens the window at
`/?goPort=…&goToken=…`. The frontend forces its HTTP transport
(`frontend/src/api.ts`), so the SolidJS UI communicates with the backend over
localhost HTTP + SSE with CORS preflight (`OPTIONS`) and SSE CORS headers
enabled for `127.0.0.1`, `localhost`, `[::1]`, and `wails://wails.localhost`.

The shell supervises the sidecar: if it exits unexpectedly mid-session, the
launcher restarts it with the **same port and token** so the webview's SSE
stream reconnects automatically (`frontend/src/api-http.ts` retries on stream
end) and requests resume without reloading the app. On SIGINT/SIGTERM the
sidecar shuts down through `BoundServer.run_on_signals`: it drains HTTP, runs
the final session flush, reaps PTY/LSP children, and exits 0.

Build it with `./scripts/build-blood.sh` (needs `blood` on PATH), or run it
standalone:

```bash
cd backend-blood && blood build littera.main -o ../bin/littera-blood
../bin/littera-blood --port 0 --data-dir ~/.local/share/com.littera.ide
# prints LITTERA_GO_PORT=…, LITTERA_GO_TOKEN=…, LITTERA_GO_SESSION=…
```

The wire contract keeps the original `session-v1.json` format, routes, JSON
shapes, and error codes.

## Concurrency design (the freeze fix)

The Go freezes came from in-process Wails calls contending on one global
store mutex held across serialization and scans. The Blood sidecar is a
separate process and is structured to keep latency off every hot path:

- **Heavy routes run on a worker pool.** `BodyPlan.Worker` routes are handled
  by a shareable `http.WorkerHandler` on an `http.WorkerPool` (`workers = 6`,
  `max_in_flight = 16`): document save (`flush_persist`), search, workspace
  scans/tags/graph/bib, Markdown rendering, Typst/Pandoc compile/export, LSP
  requests, proofing/lint, wikilinks/replace/tag-rename, images and toolchain
  downloads. The HTTP reactor only handles cheap routes (health, auth, fs/doc
  sync/read, PTY control, watch, SSE, search cancel), so a slow compile, save
  flush, or LSP call never blocks autosave, `/v1/events` flushes, or a
  search-cancel request.
- **Persistence is coalesced in the background.** Mutations mark a dirty flag
  (`schedule_persist`); `persist_actor` snapshots under the lock and writes
  JSON atomically (sibling temp file + `rename`) outside it after a ~1 s
  debounce window (`flush_persist` forces an immediate flush on save,
  recovery-ack and quit).
- **Authorization does not clone the session.** `authorized_cp` canonicalizes
  outside the lock and then checks `files`/`roots` membership under a short
  mutex; handlers no longer call `snapshot_backend` for read-only checks,
  and bootstrap builds only the requesting window's view under the lock.
- **Analysis cache.** Files/tags/graph/bibliography scans are cached per root
  for 2 s (`now >= c.at && now - c.at < CACHE_TTL_NS`) and invalidated on app
  writes (`mark_self_write`) and on watcher events, so repeated UI queries
  (file tree, inspector tags/graph, citation pickers) don't re-walk the
  workspace.
- **Parallel file scans.** Search, tags, graph and bibliography scans read and
  parse candidate files across the `std.tasks` pool (`par_map` /
  `par_map_dynamic` over file chunks) and merge results in deterministic file
  order; search checks cancellation between chunk batches. On the 1k-note perf
  workspace this halves server-side search and tag-collection time.
- **Kernel file watcher + self-write suppression.** `watch_actor` uses
  `pkg/watch` (inotify on Linux, FSEvents on macOS, ReadDirectoryChangesW on
  Windows) with a 50 ms coalescing window and overflow rescan, reconciling its
  watched roots directly from `b.watchRoots` so `fs_rename`, `workspace_close`,
  and `window_close` stay in sync automatically. App-initiated writes
  (`doc_save`, fs mutations, wiki/replace, exports) mark paths so the watcher
  does not echo them back as external `disk-change` events for 2 s; external
  edits, creates and deletes are still published, and visible events invalidate
  the analysis cache.
- **Typst previews supersede in flight.** A new `/v1/typst/svg` bumps a
  per-window generation; the running compile polls a child process and aborts
  it within a few ms, returning `{"code":"cancelled"}` so fast edits never
  pile up overlapping Typst processes.
- **Persistent tinymist sessions (per-root lock).** LSP requests reuse one
  tinymist process per project root (initialize once, `didOpen`/`didChange`
  document sync), cutting repeat completion/hover latency from ~1.6 s cold
  start to ~15 ms. Each root has its own mutex (`LspSessionEntry`) so slow IPC
  on one project never blocks another; dead/failed sessions are aborted and
  replaced on the next call.
- **PTY reader actor + incremental snapshots.** A scoped task drains all PTY
  sessions every 30 ms (non-blocking reads + exit checks, bumping `generation`
  on exit) and pushes `pty-change` SSE frames to all windows, independent of
  snapshot polling; `write`/`resize`/`snapshot` remain short-lived under the
  PTY mutex. Snapshots keep per-row FNV signatures and serialize only changed
  rows (`changedRows` + their cells), sending the full grid when `known == 0`,
  on the first snapshot, or after a resize (which clears `row_sigs`).
- **CORS preflight & SSE headers.** Every registered route (including
  `/v1/pty/{id}/{action}` and `/v1/events`) also registers a unique `.Options`
  route returning `204 No Content` with CORS headers without requiring auth,
  and SSE / `401` responses include matching CORS headers so the Wails webview
  (`Origin: wails://wails.localhost`) can call the sidecar cleanly.
- **Observability.** Requests taking ≥ 2 ms are appended to a 100-entry ring
  returned by `GET /v1/debug/perf` (`[{ "route": 22, "ms": 25 }, …]`);
  `scripts/perf-blood.sh` runs a startup/scan/search/perf smoke against the
  built sidecar.
- **Interactive host dialogs.** In sidecar mode the Wails shell still binds a
  dialog-only service (`services.DialogService`) under the same generated
  picker IDs as the Go backend, so Open Folder, Open File, Save and Import use
  native OS dialogs instead of path text prompts. Browser/dev clients fall
  back to `POST /v1/dialogs/folder`, which runs `zenity`/`qarma`/`yad` or
  `kdialog` in the worker pool and returns `{ "path": ... }` (`null` on
  cancel); only if no dialog tool exists does the frontend ask for a typed
  path.
- **Trap-hardened request paths.** Request parsing avoids unchecked indexing
  and wraparound: query strings without `=`, bad percent escapes, malformed
  JSON, out-of-range numbers, multibyte text and invalid UTF-16-style byte
  offsets are handled without trapping (`query_param`, `slice_str`/`trim_set`
  multibyte trimming, saturated document revisions, clamped PTY scroll deltas,
  guarded LSP `Content-Length` and edit offsets). `hardening_tests.blood`
  covers the parsers and `scripts/hardening-smoke.sh` drives ~200 adversarial
  HTTP requests against a live sidecar and fails if it stops responding.

## Known v1 limitations (deliberately documented)

- The kernel watcher relies on `pkg/watch`; if opening the platform watcher
  fails the watcher actor exits (there is no polling fallback), and it only
  publishes searchable note/bibliography paths. Unwatching suppresses events
  for that window but does not detach the kernel watch until shutdown.
- PTY snapshots still serialize a small cell object per character for each
  changed row (row signatures are hashes, and the full grid is resent after a
  resize); compact color indices are future work.
- Foreign process spawns (Pandoc, Typst, tinymist) have fixed internal
  timeouts; LSP requests are serialized per root and findings flow through
  the worker pool.
- Toolchain downloads assume linux-x86_64 artifact names; on other platforms
  `check` works and downloads error with manual-install guidance.
- `blood-lint.json` allows `silent_catch`, `empty_catch_swallow` and
  `clone_in_loop`: best-effort fallbacks and snapshot clones are deliberate
  patterns in this codebase (e.g. `try_read_text`).

## Verification

```bash
cd backend-blood && blood check && blood lint && blood test
./scripts/verify.sh              # includes the Blood gate when `blood` is on PATH
./scripts/hardening-smoke.sh     # adversarial HTTP smoke against bin/littera-blood
./scripts/perf-blood.sh          # sidecar perf smoke
```
