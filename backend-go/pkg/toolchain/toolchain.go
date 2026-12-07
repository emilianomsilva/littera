package toolchain

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

type ToolStatus struct {
	Name      string  `json:"name"`
	Installed bool    `json:"installed"`
	Version   *string `json:"version"`
	Path      *string `json:"path"`
	Source    string  `json:"source"`
}

var allowedTools = map[string]bool{
	"typst":  true,
	"pandoc": true,
}

func validateToolName(name string) error {
	if !allowedTools[name] {
		return fmt.Errorf("Unknown tool: %s", name)
	}
	return nil
}

func ToolsDir() string {
	home, _ := os.UserHomeDir()
	if home == "" {
		home = "."
	}
	return filepath.Join(home, ".littera", "tools")
}

func checkSystem(name string) *string {
	if validateToolName(name) != nil {
		return nil
	}
	p, err := exec.LookPath(name)
	if err != nil {
		return nil
	}
	if _, err := exec.Command(p, "--version").Output(); err == nil {
		return &p
	}
	return nil
}

func checkCached(name string) *string {
	if validateToolName(name) != nil {
		return nil
	}
	exe := name
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	p := filepath.Join(ToolsDir(), exe)
	if _, err := os.Stat(p); err != nil {
		return nil
	}
	if out, err := exec.Command(p, "--version").Output(); err == nil && len(out) > 0 {
		return &p
	}
	return nil
}

func toolVersion(path string) *string {
	out, err := exec.Command(path, "--version").Output()
	if err != nil {
		return nil
	}
	s := string(out)
	if idx := strings.IndexByte(s, '\n'); idx >= 0 {
		s = s[:idx]
	}
	s = strings.TrimSpace(s)
	if len(s) > 64 {
		s = s[:64]
	}
	if s == "" {
		return nil
	}
	return &s
}

func Check(name string) ToolStatus {
	if err := validateToolName(name); err != nil {
		return ToolStatus{Name: name, Installed: false, Source: "unknown"}
	}
	if p := checkSystem(name); p != nil {
		return ToolStatus{Name: name, Installed: true, Version: toolVersion(*p), Path: p, Source: "system"}
	}
	if p := checkCached(name); p != nil {
		return ToolStatus{Name: name, Installed: true, Version: toolVersion(*p), Path: p, Source: "cached"}
	}
	return ToolStatus{Name: name, Installed: false, Source: "missing"}
}

func platformSuffix() string {
	switch runtime.GOOS {
	case "linux":
		if runtime.GOARCH == "arm64" {
			return "aarch64-unknown-linux-musl"
		}
		return "x86_64-unknown-linux-musl"
	case "darwin":
		if runtime.GOARCH == "arm64" {
			return "aarch64-apple-darwin"
		}
		return "x86_64-apple-darwin"
	case "windows":
		return "x86_64-pc-windows-msvc"
	default:
		return "unknown"
	}
}

func DownloadURL(name string) (string, error) {
	if err := validateToolName(name); err != nil {
		return "", err
	}
	plat := platformSuffix()
	switch name {
	case "typst":
		if runtime.GOOS == "windows" {
			return "https://github.com/typst/typst/releases/download/v0.11.1/typst-x86_64-pc-windows-msvc.zip", nil
		}
		return fmt.Sprintf("https://github.com/typst/typst/releases/download/v0.11.1/typst-%s.tar.xz", plat), nil
	case "pandoc":
		if runtime.GOOS == "windows" {
			return "https://github.com/jgm/pandoc/releases/download/3.1.13/pandoc-3.1.13-windows-x86_64.zip", nil
		}
		if runtime.GOOS == "darwin" {
			arch := "x86_64"
			if runtime.GOARCH == "arm64" {
				arch = "arm64"
			}
			return fmt.Sprintf("https://github.com/jgm/pandoc/releases/download/3.1.13/pandoc-3.1.13-%s-macOS.zip", arch), nil
		}
		arch := "amd64"
		if runtime.GOARCH == "arm64" {
			arch = "arm64"
		}
		return fmt.Sprintf("https://github.com/jgm/pandoc/releases/download/3.1.13/pandoc-3.1.13-linux-%s.tar.gz", arch), nil
	default:
		return "", fmt.Errorf("Unknown tool: %s", name)
	}
}

func Download(name string) (ToolStatus, error) {
	if err := validateToolName(name); err != nil {
		return ToolStatus{}, err
	}
	if p := checkCached(name); p != nil {
		return Check(name), nil
	}
	url, err := DownloadURL(name)
	if err != nil {
		return ToolStatus{}, err
	}
	dir := ToolsDir()
	if err := os.MkdirAll(dir, 0755); err != nil {
		return ToolStatus{}, err
	}
	tmpDir, err := os.MkdirTemp("", "littera-dl-*")
	if err != nil {
		return ToolStatus{}, err
	}
	defer os.RemoveAll(tmpDir)

	archiveName := filepath.Base(url)
	tmp := filepath.Join(tmpDir, archiveName)
	cmd := exec.Command("curl", "-fsSL", "-o", tmp, url)
	if _, err := cmd.CombinedOutput(); err != nil {
		return ToolStatus{}, fmt.Errorf("Cannot download automatically. Install %s manually from %s to %s (%v)", name, url, dir, err)
	}
	exe := name
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	dest := filepath.Join(dir, exe)
	if err := extractTool(tmp, dest, name); err != nil {
		return ToolStatus{}, fmt.Errorf("Downloaded %s archive, but failed to extract binary to %s (%v); install manually from %s", name, dest, err, url)
	}
	if runtime.GOOS != "windows" {
		_ = os.Chmod(dest, 0755)
	}
	return Check(name), nil
}

func copyFile(src, dst string) error {
	b, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, b, 0755)
}

func extractTool(archive, dest, name string) error {
	tmpDir, err := os.MkdirTemp("", "littera-extract-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmpDir)
	switch {
	case strings.HasSuffix(archive, ".tar.gz") || strings.HasSuffix(archive, ".tgz"):
		if err := exec.Command("tar", "-xzf", archive, "-C", tmpDir).Run(); err != nil {
			return err
		}
	case strings.HasSuffix(archive, ".tar.xz"):
		if err := exec.Command("tar", "-xJf", archive, "-C", tmpDir).Run(); err != nil {
			return err
		}
	case strings.HasSuffix(archive, ".zip"):
		if err := exec.Command("unzip", "-o", archive, "-d", tmpDir).Run(); err != nil {
			return err
		}
	default:
		return fmt.Errorf("unsupported archive format")
	}
	if found := findBinary(tmpDir, name); found != "" {
		return copyFile(found, dest)
	}
	return fmt.Errorf("binary %s not found in archive", name)
}

func findBinary(dir, name string) string {
	var found string
	_ = filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err != nil || found != "" || info == nil || info.IsDir() {
			return nil
		}
		base := filepath.Base(p)
		if base == name || base == name+".exe" {
			found = p
		}
		return nil
	})
	return found
}

func Ensure() []ToolStatus {
	return []ToolStatus{Check("typst"), Check("pandoc")}
}
