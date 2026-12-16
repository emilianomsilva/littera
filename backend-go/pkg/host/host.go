package host

import (
	"os"
	"os/exec"
	"runtime"
)

// Shell resolves the user's host shell. App only calls it; execution happens
// on the user's computer via os/exec + pty.
func Shell() (string, []string) {
	if runtime.GOOS == "windows" {
		if p, err := exec.LookPath("powershell.exe"); err == nil {
			return p, []string{"-NoLogo"}
		}
		if p, err := exec.LookPath("cmd.exe"); err == nil {
			return p, []string{}
		}
		return "cmd.exe", []string{}
	}
	if s := os.Getenv("SHELL"); s != "" {
		if _, err := os.Stat(s); err == nil {
			return s, []string{"-i"}
		}
		if p, err := exec.LookPath(s); err == nil {
			return p, []string{"-i"}
		}
	}
	for _, c := range []string{"/bin/bash", "/bin/zsh", "/bin/sh"} {
		if _, err := os.Stat(c); err == nil {
			return c, []string{"-i"}
		}
	}
	if p, err := exec.LookPath("sh"); err == nil {
		return p, []string{"-i"}
	}
	return "/bin/sh", []string{"-i"}
}

// LookupBin resolves a host binary via PATH (typst, pandoc). Returns absolute
// host path or error with install guidance. App only calls; binary runs on host.
func LookupBin(name string) (string, error) {
	if p, err := exec.LookPath(name); err == nil {
		return p, nil
	}
	return "", &NotFoundError{Name: name}
}

type NotFoundError struct{ Name string }

func (e *NotFoundError) Error() string {
	switch e.Name {
	case "typst":
		return "Typst not found on this computer. Install it (https://typst.app) or download it through the toolchain manager; the app only calls the host binary."
	case "pandoc":
		return "Pandoc is not installed on this computer (https://pandoc.org/installing.html); the app only calls the host binary."
	default:
		return e.Name + " not found on this computer (PATH); the app only calls host binaries."
	}
}
