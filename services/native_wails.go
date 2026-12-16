package services

import (
	"fmt"
	"net/url"
	"os/exec"
	"runtime"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func wailsApp() *application.App {
	return application.Get()
}

func browserOpen(rawURL string) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("invalid_url: Only http/https URLs can be opened externally")
	}
	clean := u.String()
	switch runtime.GOOS {
	case "linux":
		return exec.Command("xdg-open", clean).Start()
	case "darwin":
		return exec.Command("open", clean).Start()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", clean).Start()
	default:
		return fmt.Errorf("unsupported: cannot open URL on %s", runtime.GOOS)
	}
}

func setDefaultHandler() (string, error) {
	switch runtime.GOOS {
	case "linux":
		out, err := exec.Command("xdg-mime", "default", "littera.desktop", "text/markdown").CombinedOutput()
		if err != nil {
			return "", fmt.Errorf("xdg-mime failed: %v %s", err, string(out))
		}
		return "Littera set as default markdown handler", nil
	default:
		return "", fmt.Errorf("unsupported: set default handler manually in OS settings")
	}
}
