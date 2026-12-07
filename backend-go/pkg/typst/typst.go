package typst

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"littera-go/pkg/host"
)

var tmpCounter atomic.Uint64

type Diagnostic struct {
	Line     int    `json:"line"`
	Column   int    `json:"column"`
	Message  string `json:"message"`
	Severity string `json:"severity"`
}

type TypstOutput struct {
	PDF         []byte       `json:"pdf,omitempty"`
	SVG         *string      `json:"svg,omitempty"`
	Diagnostics []Diagnostic `json:"diagnostics"`
}

func ToolsDir() string {
	home, _ := os.UserHomeDir()
	if home == "" {
		home = "."
	}
	return filepath.Join(home, ".littera", "tools")
}

func Locate() (string, error) {
	// Host binary: prefer system PATH on the user's computer. App only calls it.
	if p, err := host.LookupBin("typst"); err == nil {
		return p, nil
	}
	exe := "typst"
	if runtime.GOOS == "windows" {
		exe = "typst.exe"
	}
	cached := filepath.Join(ToolsDir(), exe)
	if _, err := os.Stat(cached); err == nil {
		if out, err := exec.Command(cached, "--version").Output(); err == nil && len(out) > 0 {
			return cached, nil
		}
	}
	return "", &host.NotFoundError{Name: "typst"}
}

func Version() (string, error) {
	bin, err := Locate()
	if err != nil {
		return "", err
	}
	out, err := exec.Command(bin, "--version").Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func workdirOf(path string) string {
	if strings.TrimSpace(path) != "" {
		if d := filepath.Dir(path); d != "" && d != "." {
			if st, err := os.Stat(d); err == nil && st.IsDir() {
				return d
			}
		}
	}
	return os.TempDir()
}

// CompileIn: scratch written inside workdir so #include resolves; per-call unique names.
func CompileIn(content, format, docPath string) (TypstOutput, error) {
	bin, err := Locate()
	if err != nil {
		return TypstOutput{}, err
	}
	dir := workdirOf(docPath)
	seq := tmpCounter.Add(1)
	stamp := fmt.Sprintf("%d-%d", os.Getpid(), seq)
	scratch := filepath.Join(dir, fmt.Sprintf(".littera-tmp-%s.typ", stamp))
	var outputPattern string
	var singleOutput string
	switch format {
	case "svg":
		outputPattern = filepath.Join(dir, fmt.Sprintf(".littera-output-%s-{p}.svg", stamp))
	default:
		format = "pdf"
		singleOutput = filepath.Join(dir, fmt.Sprintf(".littera-output-%s.pdf", stamp))
		outputPattern = singleOutput
	}
	if err := os.WriteFile(scratch, []byte(content), 0644); err != nil {
		return TypstOutput{}, err
	}
	defer func() {
		_ = os.Remove(scratch)
		if singleOutput != "" {
			_ = os.Remove(singleOutput)
		} else {
			matches, _ := filepath.Glob(filepath.Join(dir, fmt.Sprintf(".littera-output-%s-*.%s", stamp, format)))
			for _, m := range matches {
				_ = os.Remove(m)
			}
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	out, cmdErr := exec.CommandContext(ctx, bin, "compile", "--format", format, scratch, outputPattern).CombinedOutput()
	stderr := string(out)
	var diags []Diagnostic
	var current *Diagnostic
	for _, line := range strings.Split(stderr, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "error:") || strings.HasPrefix(trimmed, "warning:") {
			if current != nil {
				diags = append(diags, *current)
			}
			var sev, msg string
			if strings.HasPrefix(trimmed, "error:") {
				sev = "error"
				msg = strings.TrimSpace(strings.TrimPrefix(trimmed, "error:"))
			} else {
				sev = "warning"
				msg = strings.TrimSpace(strings.TrimPrefix(trimmed, "warning:"))
			}
			current = &Diagnostic{Message: msg, Severity: sev}
		} else if current != nil {
			if idx := strings.Index(line, "┌"); idx >= 0 {
				loc := strings.TrimSpace(line[idx+len("┌"):])
				loc = strings.TrimLeft(loc, "─ ")
				loc = strings.TrimSpace(loc)
				parts := strings.Split(loc, ":")
				if len(parts) >= 2 {
					var l, c int
					fmt.Sscanf(parts[len(parts)-2], "%d", &l)
					fmt.Sscanf(parts[len(parts)-1], "%d", &c)
					current.Line = l
					current.Column = c
				}
			}
		}
	}
	if current != nil {
		diags = append(diags, *current)
	}
	if cmdErr != nil && len(diags) == 0 {
		msg := strings.TrimSpace(stderr)
		if msg == "" {
			msg = cmdErr.Error()
		}
		diags = append(diags, Diagnostic{Message: msg, Severity: "error"})
	}
	var res TypstOutput
	res.Diagnostics = diags
	switch format {
	case "svg":
		matches, _ := filepath.Glob(filepath.Join(dir, fmt.Sprintf(".littera-output-%s-*.svg", stamp)))
		sort.Strings(matches)
		if len(matches) == 1 {
			if b, err := os.ReadFile(matches[0]); err == nil {
				s := string(b)
				res.SVG = &s
			}
		} else if len(matches) > 1 {
			var combined strings.Builder
			for i, m := range matches {
				if b, err := os.ReadFile(m); err == nil {
					if i > 0 {
						combined.WriteString("\n<div class=\"typst-page-gap\"></div>\n")
					}
					combined.Write(b)
				}
			}
			if combined.Len() > 0 {
				s := combined.String()
				res.SVG = &s
			}
		}
	default:
		if b, err := os.ReadFile(singleOutput); err == nil {
			res.PDF = b
		}
	}
	return res, nil
}
