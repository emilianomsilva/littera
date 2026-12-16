package main

import (
	"embed"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"littera-go/pkg/paths"
	"littera/services"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func sessionPath() string {
	if p := os.Getenv("LITTERA_SESSION"); p != "" {
		return p
	}
	home, _ := os.UserHomeDir()
	if home == "" {
		home = "."
	}
	// match backend-go/Tauri layout
	return filepath.Join(home, ".local", "share", "com.littera.ide", "session-v1.json")
}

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

func main() {
	configureLinuxWebKit()

	svc := services.NewAppService(sessionPath())
	if files := paths.FilterOpenableArgs(os.Args); len(files) > 0 {
		svc.OsOpenFiles(files)
	}

	app := application.New(application.Options{
		Name:        "Littera",
		Description: "IDE for Typst and Markdown",
		Services: []application.Service{
			application.NewService(svc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		Linux: application.LinuxOptions{
			// Stable Wayland app_id / X11 WM_CLASS matching the installed
			// com.littera.ide.desktop entry, so Ubuntu's dock shows Littera's icon.
			ApplicationID: "com.littera.ide",
		},
		OnShutdown: svc.Shutdown,
	})

	// Bridge Go watch events (host fs) to Wails events for the webview.
	go func() {
		for ev := range svc.EventCh {
			switch {
			case ev.Kind == "pty":
				app.Event.Emit("pty-change", map[string]any{"id": ev.PtyID, "generation": ev.Generation})
			case strings.HasPrefix(ev.Path, "open-files:"):
				app.Event.Emit("open-files", []string{strings.TrimPrefix(ev.Path, "open-files:")})
			default:
				app.Event.Emit("disk-change", ev.Path)
			}
		}
	}()

	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Littera",
		Width:            1280,
		Height:           800,
		MinWidth:         820,
		MinHeight:        520,
		StartState:       application.WindowStateMaximised,
		BackgroundColour: application.NewRGB(244, 247, 252),
		URL:              "/",
		Linux: application.LinuxWindow{
			WebviewGpuPolicy: linuxWebviewGpuPolicy(),
		},
	})
	_ = win

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
