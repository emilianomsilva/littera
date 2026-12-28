package main

import (
	"bufio"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"littera/services"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed bin/littera-blood
var embeddedBlood []byte

func sessionPath() string {
	if p := os.Getenv("LITTERA_SESSION"); p != "" {
		return p
	}
	home, _ := os.UserHomeDir()
	if home == "" {
		home = "."
	}
	return filepath.Join(home, ".local", "share", "com.littera.ide", "session-v1.json")
}

func stripFileURL(raw string) string {
	t := strings.TrimSpace(raw)
	if !strings.HasPrefix(strings.ToLower(t), "file://") {
		return raw
	}
	rest := t[7:]
	if strings.HasPrefix(rest, "localhost") {
		rest = rest[len("localhost"):]
	}
	if strings.HasPrefix(rest, "/") {
		return rest
	}
	return "/" + rest
}

func isOpenablePath(p string) bool {
	l := strings.ToLower(p)
	for _, ext := range []string{".md", ".markdown", ".mdown", ".mkdn", ".mdwn", ".mdtxt", ".mdtext", ".typ"} {
		if strings.HasSuffix(l, ext) {
			return true
		}
	}
	return false
}

func filterOpenableArgs(args []string) []string {
	var out []string
	for i, a := range args {
		if i == 0 {
			continue
		}
		s := stripFileURL(a)
		if isOpenablePath(s) {
			out = append(out, s)
		}
	}
	return out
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
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
		return
	case "1", "on", "true", "enable":
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "0")
		_ = os.Setenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "0")
		return
	case "shm", "force-shm", "force_shm":
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "0")
		_ = os.Setenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1")
		return
	}
	if os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") != "" || os.Getenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM") != "" {
		return
	}
	_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "0")
	_ = os.Setenv("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1")
}

// findBloodBinary returns $LITTERA_BLOOD_BIN when set for development, or
// extracts the embedded littera-blood binary into a content-addressed cache
// path (reused across launches without re-extracting).
func findBloodBinary() string {
	if p := os.Getenv("LITTERA_BLOOD_BIN"); p != "" {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if len(embeddedBlood) == 0 {
		return ""
	}
	sum := sha256.Sum256(embeddedBlood)
	tag := hex.EncodeToString(sum[:8])
	cacheBase, err := os.UserCacheDir()
	if err != nil || cacheBase == "" {
		cacheBase = os.TempDir()
	}
	dir := filepath.Join(cacheBase, "littera")
	dst := filepath.Join(dir, "littera-blood-"+tag)
	if st, err := os.Stat(dst); err == nil && st.Size() == int64(len(embeddedBlood)) {
		return dst
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		log.Printf("littera: cannot create cache dir %s: %v", dir, err)
		return ""
	}
	tmp, err := os.CreateTemp(dir, ".littera-blood-*")
	if err != nil {
		log.Printf("littera: cannot create temp file in %s: %v", dir, err)
		return ""
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(embeddedBlood); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		log.Printf("littera: failed to extract embedded sidecar: %v", err)
		return ""
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		log.Printf("littera: failed to close extracted sidecar: %v", err)
		return ""
	}
	if err := os.Chmod(tmpName, 0o755); err != nil {
		_ = os.Remove(tmpName)
		log.Printf("littera: failed to chmod extracted sidecar: %v", err)
		return ""
	}
	if err := os.Rename(tmpName, dst); err != nil {
		_ = os.Remove(tmpName)
		// Another instance may have extracted it concurrently.
		if st, serr := os.Stat(dst); serr == nil && st.Size() == int64(len(embeddedBlood)) {
			return dst
		}
		log.Printf("littera: failed to place extracted sidecar at %s: %v", dst, err)
		return ""
	}
	return dst
}

// startBloodSidecar launches the Blood backend and reads its port/token
// handshake lines (LITTERA_GO_PORT=… / LITTERA_GO_TOKEN=…). A non-empty port
// and token pin the listener/credentials so a restarted sidecar reuses the
// same address and the webview can reconnect without renegotiation.
func startBloodSidecar(bin, wantPort, wantToken string) (port, token string, cmd *exec.Cmd, err error) {
	listenPort := wantPort
	if listenPort == "" {
		listenPort = "0"
	}
	args := []string{"--port", listenPort, "--session", sessionPath()}
	args = append(args, filterOpenableArgs(os.Args)...)
	cmd = exec.Command(bin, args...)
	cmd.Stderr = os.Stderr
	if wantToken != "" {
		cmd.Env = append(os.Environ(), "LITTERA_BLOOD_TOKEN="+wantToken)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "", "", nil, err
	}
	if err := cmd.Start(); err != nil {
		return "", "", nil, err
	}
	lines := make(chan string, 8)
	go func() {
		sc := bufio.NewScanner(stdout)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	deadline := time.After(15 * time.Second)
	for port == "" || token == "" {
		select {
		case line, open := <-lines:
			if !open {
				_ = cmd.Process.Kill()
				return "", "", nil, errBloodSidecarEOF
			}
			if v, ok := strings.CutPrefix(line, "LITTERA_GO_PORT="); ok {
				port = strings.TrimSpace(v)
			}
			if v, ok := strings.CutPrefix(line, "LITTERA_GO_TOKEN="); ok {
				token = strings.TrimSpace(v)
			}
		case <-deadline:
			_ = cmd.Process.Kill()
			return "", "", nil, errBloodSidecarTimeout
		}
	}
	return port, token, cmd, nil
}

var errBloodSidecarEOF = &bloodSidecarError{"sidecar exited before handshake"}
var errBloodSidecarTimeout = &bloodSidecarError{"sidecar handshake timed out"}

type bloodSidecarError struct{ msg string }

func (e *bloodSidecarError) Error() string { return e.msg }

func main() {
	configureLinuxWebKit()

	bin := findBloodBinary()
	if bin == "" {
		log.Fatal("littera: littera-blood binary not found (set LITTERA_BLOOD_BIN, place next to littera, or add to PATH)")
	}
	port, token, cmd, err := startBloodSidecar(bin, "", "")
	if err != nil {
		log.Fatalf("littera: failed to start Blood sidecar %s: %v", bin, err)
	}

	var stop atomic.Bool
	var curProc atomic.Pointer[os.Process]
	curProc.Store(cmd.Process)
	log.Printf("littera: using Blood sidecar %s on port %s", bin, port)
	go func() {
		cur := cmd
		rport, rtoken := port, token
		for {
			werr := cur.Wait()
			if stop.Load() {
				return
			}
			log.Printf("littera: Blood sidecar exited (%v); restarting on port %s", werr, rport)
			time.Sleep(250 * time.Millisecond)
			restarted := false
			for attempt := 0; attempt < 10 && !stop.Load(); attempt++ {
				np, nt, nc, serr := startBloodSidecar(bin, rport, rtoken)
				if serr == nil {
					rport, rtoken = np, nt
					cur = nc
					curProc.Store(nc.Process)
					restarted = true
					log.Printf("littera: Blood sidecar restarted on port %s", rport)
					break
				}
				log.Printf("littera: Blood sidecar restart attempt %d failed: %v", attempt+1, serr)
				time.Sleep(200 * time.Millisecond)
			}
			if !restarted {
				log.Printf("littera: Blood sidecar could not be restarted")
				return
			}
		}
	}()

	services.RegisterDialogBindingIDs()
	app := application.New(application.Options{
		Name:        "Littera",
		Description: "IDE for Typst and Markdown",
		Services: []application.Service{
			application.NewService(&services.DialogService{}),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		Linux: application.LinuxOptions{
			ApplicationID: "com.littera.ide",
		},
		OnShutdown: func() {
			stop.Store(true)
			if p := curProc.Load(); p != nil {
				_ = p.Kill()
			}
		},
	})
	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Littera",
		Width:            1280,
		Height:           800,
		MinWidth:         820,
		MinHeight:        520,
		StartState:       application.WindowStateMaximised,
		BackgroundColour: application.NewRGB(244, 247, 252),
		URL:              "/?goPort=" + port + "&goToken=" + token,
		Linux: application.LinuxWindow{
			WebviewGpuPolicy: linuxWebviewGpuPolicy(),
		},
	})
	_ = win
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
