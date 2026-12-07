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

func main() {
	// Prevent WebKitGTK 6.0 Wayland/hybrid-GPU DMA-BUF viewport clipping on maximize/resize.
	if runtime.GOOS == "linux" && os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") == "" {
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
	}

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
		OnShutdown: svc.Shutdown,
	})

	// Bridge Go watch events (host fs) to Wails events for the webview.
	go func() {
		for ev := range svc.EventCh {
			if strings.HasPrefix(ev.Path, "open-files:") {
				app.Event.Emit("open-files", []string{strings.TrimPrefix(ev.Path, "open-files:")})
			} else {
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
			WebviewGpuPolicy: application.WebviewGpuPolicyNever,
		},
	})
	_ = win

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
