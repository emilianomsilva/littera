# Shell performance: WebKitGTK / Wails v3 on Linux + bundle split

Measured/researched 2026-12-15 on the Littera working tree. The recommended
`main.go` helpers and window option (section 3) and the Vite vendor split are
applied in the working tree.

- Linux, Wayland session (`XDG_SESSION_TYPE=wayland`), hybrid GPU: Intel UHD 630
  (`i915`, `boot_vga=1`, connected `eDP-1`) + NVIDIA GTX 1660 Ti Mobile
  (`nvidia` 595.112.07, connected `HDMI-A-3`).
- GTK 4.22.4, WebKitGTK 6.0 v2.52.6 (`libwebkitgtk-6.0.so.4`), Wails v3.0.0.
- Wails source inspected in `$(go env GOMODCACHE)/github.com/wailsapp/wails/v3@v3.0.0`.

## 1. Findings: why the shell renders in software today

`main.go` currently disables hardware acceleration twice on Linux:

1. `main()` sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` unconditionally on Linux.
2. The window sets `Linux: application.LinuxWindow{WebviewGpuPolicy: application.WebviewGpuPolicyNever}`.

What Wails v3.0.0 does on Linux:

- **GPU policy** (`pkg/application/linux_cgo.go`, `windowNewWebview`):
  - `WebviewGpuPolicyNever` → `WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER` (always software).
  - `WebviewGpuPolicyAlways` → `WEBKIT_HARDWARE_ACCELERATION_POLICY_ALWAYS`.
  - `WebviewGpuPolicyOnDemand` → also `ALWAYS`: WebKitGTK 6.0 removed
    `WEBKIT_HARDWARE_ACCELERATION_POLICY_ON_DEMAND` in Wails v3.0.0. (The legacy
    `-tags gtk3` / WebKit2GTK 4.1 path still maps OnDemand → `ON_DEMAND`.)
- **DMA-BUF auto workaround** (`pkg/application/application_linux.go` `init()`,
  `pkg/application/gpu_linux.go` `isNVIDIAGPU()`): Wails runs before `main()` and
  sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` only when it judges that WebKit will
  render on NVIDIA's proprietary driver. On this exact machine `isNVIDIAGPU()`
  returns `false`: the connected screen with `boot_vga=1` is `card1` driven by
  `i915`. Littera's own `main()` override is what forces the disable here.

What WebKitGTK 2.52.6 does with those variables (verified in the 2.52.6 source,
`Source/WebKit/UIProcess/gtk/AcceleratedBackingStore.cpp` and
`HardwareAccelerationManager.cpp`):

- `WEBKIT_DISABLE_DMABUF_RENDERER=1` makes
  `AcceleratedBackingStore::rendererBufferTransportMode()` return an **empty**
  transport set immediately. `AcceleratedBackingStore::create()` then returns
  `nullptr`; there is no accelerated compositing backing store. Combined with
  `WebviewGpuPolicyNever` this is full CPU rendering of layout/raster/scroll —
  costly for the large Typst SVG pages injected via `innerHTML` in
  `UnifiedViewer.tsx` (`typstRef.innerHTML = ...`) and for maximize/resize.
- `WEBKIT_DMABUF_RENDERER_FORCE_SHM=1` is the modern narrow workaround: it skips
  the hardware DMA-BUF buffer transport but **keeps** `SharedMemory` in the
  transport modes, so `checkRequirements()` can still return true and
  accelerated compositing/threaded scrolling remain enabled. It avoids the
  DMA-BUF import/export path that caused Wayland/hybrid viewport clipping and
  the NVIDIA `gbm_bo_map()` failure (WebKit #262607). Ubuntu's 2.52.6 package
  already carries a "Use the SHM transport with NVIDIA GPUs" patch.
- `WEBKIT_DISABLE_COMPOSITING_MODE=1` makes `HardwareAccelerationManager`
  disable compositing outright (a blunt software switch).
- GTK GL failure is already handled gracefully: if GL init fails, WebKit logs
  "Disabled hardware acceleration because GTK failed to initialize GL" and
  falls back instead of crashing.

## 2. Environment-variable matrix

| Variable | Values / effect | Littera default | Tradeoff / notes |
| --- | --- | --- | --- |
| `LITTERA_WEBKIT_GPU` (new) | `always`, `ondemand`, `never` (`on`/`off`/`1`/`0` accepted) → Wails `WebviewGpuPolicy` | `always` | WebKitGTK 6.0 treats `ondemand` as `always`; `never` forces software. |
| `LITTERA_WEBKIT_DMABUF` (new) | `0` = disable DMA-BUF renderer (`WEBKIT_DISABLE_DMABUF_RENDERER=1`, software fallback); `1` = allow hardware DMA-BUF (`WEBKIT_DISABLE_DMABUF_RENDERER=0`, `WEBKIT_DMABUF_RENDERER_FORCE_SHM=0`); `shm` = keep compositing, shared-memory transport (`WEBKIT_DISABLE_DMABUF_RENDERER=0`, `WEBKIT_DMABUF_RENDERER_FORCE_SHM=1`) | unset → `shm` unless a `WEBKIT_*` variable is already set | Maps directly to the WebKit variables. `0` reproduces the old software path; `shm` is the safe composited default; `1` is the fastest hardware path where DMA-BUF works. |
| `WEBKIT_DISABLE_DMABUF_RENDERER` | `1` disables DMA-BUF transport; on 2.52.6 it also kills accelerated compositing | not set by Littera unless `LITTERA_WEBKIT_DMABUF=0` or inherited | Respect existing external value, including Wails `init()`'s NVIDIA auto-set. |
| `WEBKIT_DMABUF_RENDERER_FORCE_SHM` | `1` forces shared-memory transport, keeps compositing | `1` via default `shm` mode | Extra copy vs hardware DMA-BUF, far faster than uncomposited software path. |
| `WEBKIT_DISABLE_COMPOSITING_MODE` | non-zero disables compositing globally | never set | User troubleshooting only; prefer `LITTERA_WEBKIT_GPU=never`. |
| `LIBGL_ALWAYS_SOFTWARE` | forces Mesa llvmpipe CPU GL | never set | User troubleshooting only; makes everything slow. |
| `GDK_BACKEND=x11` | force XWayland instead of Wayland | only set by Wails on non-Wayland sessions | Can dodge Wayland/NVIDIA driver bugs and enables Wails X11 move/position APIs, but loses native Wayland fractional scaling/surface path and adds a copy. Not needed with SHM transport. |

**Default choice (justified change):** default to GPU policy `always` with
`shm` transport, instead of the old double-software configuration. This keeps
accelerated compositing and the safe non-DMA-BUF transport, which should remove
the main CPU bottleneck on large SVG previews while avoiding the DMA-BUF bugs
the old workaround targeted. Exact old behavior remains available with:

```bash
LITTERA_WEBKIT_GPU=never LITTERA_WEBKIT_DMABUF=0 ./bin/littera
```

Other useful launch modes:

```bash
LITTERA_WEBKIT_DMABUF=1 ./bin/littera   # full hardware DMA-BUF path
LITTERA_WEBKIT_DMABUF=shm ./bin/littera # explicit SHM compositing (also on NVIDIA where Wails init preset disable=1)
LITTERA_WEBKIT_GPU=never ./bin/littera  # software policy
```

Note: Wails package `init()` can already have set `WEBKIT_DISABLE_DMABUF_RENDERER=1`
before `main()` on NVIDIA-rendering systems. The helper treats any pre-existing
`WEBKIT_DISABLE_DMABUF_RENDERER` / `WEBKIT_DMABUF_RENDERER_FORCE_SHM` as
explicit user/auto configuration and does not overwrite it unless
`LITTERA_WEBKIT_DMABUF` is set.

## 3. Recommended `main.go` patch

No new imports are needed (`os`, `runtime`, `strings`, `application` are already
imported). Add the helpers above `main()` and replace the old env block and
`WebviewGpuPolicy` literal:

```go
// linuxWebviewGpuPolicy maps LITTERA_WEBKIT_GPU to Wails' Linux GPU policy.
// Default is hardware acceleration ("always"). WebKitGTK 6.0 has no ON_DEMAND
// policy; Wails v3.0.0 maps OnDemand to ALWAYS there.
func linuxWebviewGpuPolicy() application.WebviewGpuPolicy {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("LITTERA_WEBKIT_GPU"))) {
	case "never", "off", "0", "software":
		return application.WebviewGpuPolicyNever
	case "ondemand", "on-demand":
		return application.WebviewGpuPolicyOnDemand
	default: // "always", "on", "1", unset or unknown -> hardware
		return application.WebviewGpuPolicyAlways
	}
}

// configureLinuxWebKit chooses the WebKitGTK buffer transport before the first
// webview is created. Explicit WEBKIT_* / Wails auto-detected env wins unless
// LITTERA_WEBKIT_DMABUF overrides it.
func configureLinuxWebKit() {
	if runtime.GOOS != "linux" {
		return
	}
	switch strings.ToLower(strings.TrimSpace(os.Getenv("LITTERA_WEBKIT_DMABUF"))) {
	case "0", "off", "false", "disable":
		// Disable DMA-BUF renderer: software fallback (old behavior).
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
		return
	case "1", "on", "true", "enable":
		// Hardware DMA-BUF transport when EGL/GBM supports it.
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "0")
		_ = os.Setenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "0")
		return
	case "shm", "force-shm", "force_shm":
		// Keep accelerated compositing, use shared-memory transport.
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "0")
		_ = os.Setenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1")
		return
	}
	// Unset: keep explicit/auto WEBKIT_* choices; otherwise default to SHM
	// transport, which keeps GPU compositing while avoiding DMA-BUF clipping
	// on Wayland/hybrid GPUs and NVIDIA gbm_bo_map failures.
	if os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") != "" || os.Getenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM") != "" {
		return
	}
	_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "0")
	_ = os.Setenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1")
}
```

Then in `main()`:

```diff
 func main() {
-	// Prevent WebKitGTK 6.0 Wayland/hybrid-GPU DMA-BUF viewport clipping on maximize/resize.
-	if runtime.GOOS == "linux" && os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") == "" {
-		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
-	}
+	configureLinuxWebKit()
```

```diff
 		Linux: application.LinuxWindow{
-			WebviewGpuPolicy: application.WebviewGpuPolicyNever,
+			WebviewGpuPolicy: linuxWebviewGpuPolicy(),
 		},
```

Verification (after the main agent applies it):

```bash
cd frontend && npm run build   # dist embedded by main.go
wails3 build                   # or: go build -tags production -o bin/littera .
./bin/littera                  # check large Typst SVG preview scroll/resize; inspect WebKitWebProcess CPU
LITTERA_WEBKIT_GPU=never LITTERA_WEBKIT_DMABUF=0 ./bin/littera  # confirms old software path
```

## 4. Wails event / bridge overhead findings

Path for every event emitted by the `main.go` bridge (`app.Event.Emit`):

1. `EventProcessor.Emit` (`pkg/application/events.go`) validates the event,
   spawns a goroutine for Go listeners, and hands the event to an **unbounded
   asynchronous FIFO mailbox** (`internal/mailbox/mailbox.go`). `Emit` itself
   returns quickly and preserves emit order.
2. `EventIPCTransport.DispatchWailsEvent` (`pkg/application/transport_event_ipc.go`)
   snapshots windows and calls `DispatchWailsEvent` on each.
3. `DispatchWailsEvent` (`pkg/application/webview_window.go`) JSON-marshals the
   event and calls `enqueueEventJS`. The per-window queue is capped at
   `eventQueueCapacity = 64`; goroutine producers block when it is full
   (backpressure), while UI-thread producers may exceed it.
4. The UI-thread drainer calls `ExecJS` per event → on Linux
   `webkit_web_view_evaluate_javascript(...)` on the GTK main thread. So a burst
   of filesystem events becomes a series of GTK main-thread JS evaluations,
   each with its own JSON payload and `dispatchWailsEvent` call.
5. Payloads larger than `maxInlineEventPayload = 8192` bytes are parked
   host-side and fetched by JS from the asset server instead of being spliced
   into the eval source (important for large events; keep event payloads small).

Relevant to `main.go`:

- The bridge loop handles `ev.Kind == "pty"` explicitly and emits a
  `pty-change` event with `{id, generation}` before the `disk-change` fallback
  (the HTTP/SSE path emits the same event). `watch.Event` carries `PtyID` and
  `Generation`; future event kinds must add a branch here so they are not
  mislabelled as `disk-change`.
- Frontend `onDiskChange` already debounces tree refresh by 400 ms and only
  re-reads the active document, but every raw event still crosses the bridge.
  At normal watch rates this is fine. If bulk external changes cause main-thread
  churn, coalesce duplicate paths (or batch into an array only with a matching
  frontend protocol change) inside the bridge goroutine rather than emitting one
  event per fsnotify notification.
- `svc.EventCh` is buffered (128) and watchers drop events when full
  (`select { case ch <- ev: default: }`), so the bridge does not create
  unbounded Go-side backpressure; the JS event queue is the only bounded hop.

## 5. Frontend bundle split (`frontend/vite.config.ts`)

Added deterministic `build.rollupOptions.output.manualChunks` grouping
`node_modules` by package into vendor chunks (solid-js/seroval, lucide-solid,
lezer, codemirror + its small runtime deps including `@marijn/find-cluster-break`,
`@wailsio/runtime`, plus a generic `vendor` fallback). Dependency directions are
strictly acyclic:

```text
index -> vendor-solid, vendor-wails, vendor-icons, vendor-codemirror, vendor-lezer
vendor-icons -> vendor-solid
vendor-codemirror -> vendor-lezer
vendor-lezer, vendor-solid, vendor-wails -> (none)
```

Build output (`cd frontend && npx vite build`, vite 6.4.6, 1830 modules):

| Asset | Before (single bundle) | After (split) |
| --- | --- | --- |
| `dist/index.html` | 0.45 kB (gzip 0.29) | 0.88 kB (gzip 0.38) |
| `dist/assets/index-*.css` | 22.49 kB (gzip 4.28) | 22.49 kB (gzip 4.28) |
| `dist/assets/index-*.js` (app) | 886.46 kB (gzip 291.76) | 257.23 kB (gzip 76.07) |
| `vendor-codemirror-*.js` | — | 361.87 kB (gzip 119.25) |
| `vendor-lezer-*.js` | — | 208.44 kB (gzip 75.74) |
| `vendor-wails-*.js` | — | 26.61 kB (gzip 9.00) |
| `vendor-solid-*.js` | — | 19.19 kB (gzip 7.46) |
| `vendor-icons-*.js` | — | 15.31 kB (gzip 5.37) |
| **Total JS** | **886.46 kB (gzip 291.76)** | **888.66 kB (gzip 292.89)** |

- Largest chunk: 886.46 kB → 361.87 kB; app code: 886.46 kB → 257.23 kB (-71%).
- The old ">500 kB chunk" warning is gone; no circular chunk imports/warnings.
- Total JS is ~2.2 kB raw (~1.1 kB gzip) larger due to ESM chunk wrappers; no
  runtime behavior changed (same modules, same import graph, only chunk
  boundaries). Builds are deterministic: repeated builds produced identical
  asset hashes. Chunk import graph was verified acyclic from the emitted files.
