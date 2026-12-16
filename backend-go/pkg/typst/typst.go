package typst

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"littera-go/pkg/host"
)

const (
	defaultPPI     = 144
	simpleTimeout  = 15 * time.Second
	projectTimeout = 30 * time.Second
	maxShadowFiles = 5000
	maxShadowBytes = 100 * 1024 * 1024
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
	SVGs        []string     `json:"svgs,omitempty"`
	PNG         [][]byte     `json:"png,omitempty"`
	Diagnostics []Diagnostic `json:"diagnostics"`
}

// Options controls optional compile settings.
type Options struct {
	// PPI is used for PNG export. Zero or negative uses typst's default (144).
	PPI int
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

func normalizeFormat(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "svg":
		return "svg"
	case "png":
		return "png"
	default:
		return "pdf"
	}
}

// CompileIn: scratch written inside workdir so #include resolves; per-call unique names.
func CompileIn(content, format, docPath string) (TypstOutput, error) {
	return CompileInContext(context.Background(), content, format, docPath)
}

// CompileInContext is CompileIn with a caller-owned cancellation context. Cancelling ctx
// terminates the host typst process promptly (used to drop superseded live previews).
func CompileInContext(parent context.Context, content, format, docPath string) (TypstOutput, error) {
	return CompileInOptions(parent, content, format, docPath, Options{})
}

// CompileInOptions is CompileInContext with optional compile settings (PNG PPI).
func CompileInOptions(parent context.Context, content, format, docPath string, opts Options) (TypstOutput, error) {
	if err := parent.Err(); err != nil {
		return TypstOutput{}, err
	}
	bin, err := Locate()
	if err != nil {
		return TypstOutput{}, err
	}
	dir := workdirOf(docPath)
	seq := tmpCounter.Add(1)
	stamp := fmt.Sprintf("%d-%d", os.Getpid(), seq)
	scratch := filepath.Join(dir, fmt.Sprintf(".littera-tmp-%s.typ", stamp))
	if err := os.WriteFile(scratch, []byte(content), 0644); err != nil {
		return TypstOutput{}, err
	}
	defer os.Remove(scratch)
	return compileFile(parent, bin, scratch, dir, stamp, format, opts.PPI, "", simpleTimeout)
}

// CompileProjectContext compiles the project's main Typst file from a temporary
// shadow tree, replacing the contents of files named in overlays (absolute
// canonical paths inside root) without touching the original project files.
// Relative and root-relative #include/#import/images/bibliography all resolve
// like a normal project compilation from root.
func CompileProjectContext(parent context.Context, mainPath, root string, overlays map[string]string, format string, opts ...Options) (TypstOutput, error) {
	if err := parent.Err(); err != nil {
		return TypstOutput{}, err
	}
	opt := Options{}
	if len(opts) > 0 {
		opt = opts[0]
	}
	bin, err := Locate()
	if err != nil {
		return TypstOutput{}, err
	}
	canonRoot, err := canonicalProjectRoot(root)
	if err != nil {
		return TypstOutput{}, err
	}
	_, mainRel, err := resolveProjectMain(canonRoot, mainPath)
	if err != nil {
		return TypstOutput{}, err
	}
	resolvedOverlays, err := resolveOverlays(canonRoot, overlays)
	if err != nil {
		return TypstOutput{}, err
	}
	if err := parent.Err(); err != nil {
		return TypstOutput{}, err
	}
	shadow, cleanup, err := buildShadowTree(parent, canonRoot, resolvedOverlays)
	if err != nil {
		return TypstOutput{}, err
	}
	defer cleanup()
	shadowMain := filepath.Join(shadow, mainRel)
	if st, err := os.Stat(shadowMain); err != nil {
		return TypstOutput{}, fmt.Errorf("project main file not found in shadow tree: %s", mainPath)
	} else if st.IsDir() {
		return TypstOutput{}, fmt.Errorf("project main path is a directory: %s", mainPath)
	}
	outDir := filepath.Join(shadow, ".littera-out")
	if err := os.MkdirAll(outDir, 0755); err != nil {
		return TypstOutput{}, err
	}
	stamp := fmt.Sprintf("%d-%d", os.Getpid(), tmpCounter.Add(1))
	return compileFile(parent, bin, shadowMain, outDir, stamp, format, opt.PPI, shadow, projectTimeout)
}

// compileFile runs typst on inputPath and reads the generated outputs from outputDir.
func compileFile(parent context.Context, bin, inputPath, outputDir, stamp, format string, ppi int, rootDir string, timeout time.Duration) (TypstOutput, error) {
	if err := parent.Err(); err != nil {
		return TypstOutput{}, err
	}
	format = normalizeFormat(format)
	var outputPattern string
	var singleOutput string
	switch format {
	case "svg":
		outputPattern = filepath.Join(outputDir, fmt.Sprintf(".littera-output-%s-{0p}.svg", stamp))
	case "png":
		outputPattern = filepath.Join(outputDir, fmt.Sprintf(".littera-output-%s-{0p}.png", stamp))
	default:
		format = "pdf"
		singleOutput = filepath.Join(outputDir, fmt.Sprintf(".littera-output-%s.pdf", stamp))
		outputPattern = singleOutput
	}
	defer func() {
		if singleOutput != "" {
			_ = os.Remove(singleOutput)
			return
		}
		matches, _ := filepath.Glob(filepath.Join(outputDir, fmt.Sprintf(".littera-output-%s-*.%s", stamp, format)))
		for _, m := range matches {
			_ = os.Remove(m)
		}
	}()

	args := []string{"compile", "--format", format}
	if format == "png" {
		if ppi <= 0 {
			ppi = defaultPPI
		}
		args = append(args, "--ppi", strconv.Itoa(ppi))
	}
	if rootDir != "" {
		args = append(args, "--root", rootDir)
	}
	args = append(args, inputPath, outputPattern)

	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	out, cmdErr := exec.CommandContext(ctx, bin, args...).CombinedOutput()
	if err := parent.Err(); err != nil {
		return TypstOutput{}, err
	}
	stderr := string(out)
	diags := parseDiagnostics(stderr)
	if cmdErr != nil && len(diags) == 0 {
		msg := strings.TrimSpace(stderr)
		if msg == "" {
			msg = cmdErr.Error()
		}
		diags = append(diags, Diagnostic{Message: msg, Severity: "error"})
	}
	res := TypstOutput{Diagnostics: diags}
	switch format {
	case "svg":
		matches, _ := filepath.Glob(filepath.Join(outputDir, fmt.Sprintf(".littera-output-%s-*.svg", stamp)))
		sortPageFiles(matches)
		var pages []string
		for _, m := range matches {
			if b, err := os.ReadFile(m); err == nil {
				pages = append(pages, string(b))
			}
		}
		if len(pages) > 0 {
			res.SVGs = pages
		}
		if len(pages) == 1 {
			s := pages[0]
			res.SVG = &s
		} else if len(pages) > 1 {
			var combined strings.Builder
			for i, p := range pages {
				if i > 0 {
					combined.WriteString("\n<div class=\"typst-page-gap\"></div>\n")
				}
				combined.WriteString(p)
			}
			if combined.Len() > 0 {
				s := combined.String()
				res.SVG = &s
			}
		}
	case "png":
		matches, _ := filepath.Glob(filepath.Join(outputDir, fmt.Sprintf(".littera-output-%s-*.png", stamp)))
		sortPageFiles(matches)
		for _, m := range matches {
			if b, err := os.ReadFile(m); err == nil {
				res.PNG = append(res.PNG, b)
			}
		}
	default:
		if b, err := os.ReadFile(singleOutput); err == nil {
			res.PDF = b
		}
	}
	return res, nil
}

func parseDiagnostics(stderr string) []Diagnostic {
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
	return diags
}

func pageNumber(path string) (int, bool) {
	base := filepath.Base(path)
	stem := strings.TrimSuffix(base, filepath.Ext(base))
	idx := strings.LastIndex(stem, "-")
	if idx < 0 {
		return 0, false
	}
	n, err := strconv.Atoi(stem[idx+1:])
	if err != nil {
		return 0, false
	}
	return n, true
}

func sortPageFiles(paths []string) {
	sort.Slice(paths, func(i, j int) bool {
		ni, oki := pageNumber(paths[i])
		nj, okj := pageNumber(paths[j])
		if oki && okj && ni != nj {
			return ni < nj
		}
		if oki != okj {
			return oki
		}
		return paths[i] < paths[j]
	})
}

func canonicalProjectRoot(root string) (string, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return "", fmt.Errorf("project root is required")
	}
	if strings.ContainsRune(root, 0) {
		return "", fmt.Errorf("project root contains null byte")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", fmt.Errorf("project root not found: %s: %w", root, err)
	}
	st, err := os.Stat(resolved)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fmt.Errorf("project root is not a directory: %s", root)
	}
	return resolved, nil
}

func hasDotDotSegment(p string) bool {
	for _, seg := range strings.FieldsFunc(p, func(r rune) bool { return r == '/' || r == '\\' }) {
		if seg == ".." {
			return true
		}
	}
	return false
}

func withinDir(base, target string) bool {
	rel, err := filepath.Rel(base, target)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// resolvePathAllowMissing resolves symlinks in p (and its nearest existing
// ancestor when p does not exist yet), returning a cleaned absolute path.
func resolvePathAllowMissing(p string) (string, error) {
	p = filepath.Clean(p)
	var missing []string
	cur := p
	for {
		resolved, err := filepath.EvalSymlinks(cur)
		if err == nil {
			for i := len(missing) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, missing[i])
			}
			return filepath.Clean(resolved), nil
		}
		if !os.IsNotExist(err) {
			return "", err
		}
		if li, lerr := os.Lstat(cur); lerr == nil && li.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("path traverses dangling symlink: %s", cur)
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return "", err
		}
		missing = append(missing, filepath.Base(cur))
		cur = parent
	}
}

func resolveProjectMain(root, mainPath string) (string, string, error) {
	if strings.TrimSpace(mainPath) == "" {
		return "", "", fmt.Errorf("project main file is required")
	}
	if strings.ContainsRune(mainPath, 0) || hasDotDotSegment(mainPath) {
		return "", "", fmt.Errorf("invalid project main path: %s", mainPath)
	}
	p := mainPath
	if !filepath.IsAbs(p) {
		p = filepath.Join(root, p)
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return "", "", err
	}
	resolved, err := resolvePathAllowMissing(abs)
	if err != nil {
		return "", "", fmt.Errorf("project main path invalid: %s: %w", mainPath, err)
	}
	if !withinDir(root, resolved) {
		return "", "", fmt.Errorf("project main path escapes project root: %s", mainPath)
	}
	st, err := os.Stat(resolved)
	if err != nil {
		return "", "", fmt.Errorf("project main file not found: %s", mainPath)
	}
	if st.IsDir() {
		return "", "", fmt.Errorf("project main path is a directory: %s", mainPath)
	}
	rel, err := filepath.Rel(root, resolved)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", "", fmt.Errorf("project main path escapes project root: %s", mainPath)
	}
	return resolved, rel, nil
}

func resolveOverlayPath(root, key string) (string, string, error) {
	if key == "" || strings.ContainsRune(key, 0) {
		return "", "", fmt.Errorf("invalid overlay path: %q", key)
	}
	if !filepath.IsAbs(key) {
		return "", "", fmt.Errorf("overlay path must be absolute: %s", key)
	}
	if hasDotDotSegment(key) {
		return "", "", fmt.Errorf("overlay path escapes project root: %s", key)
	}
	clean := filepath.Clean(key)
	resolved, err := resolvePathAllowMissing(clean)
	if err != nil {
		return "", "", fmt.Errorf("overlay path invalid: %s: %w", key, err)
	}
	if !withinDir(root, resolved) {
		return "", "", fmt.Errorf("overlay path escapes project root: %s", key)
	}
	rel, err := filepath.Rel(root, resolved)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", "", fmt.Errorf("invalid overlay file path: %s", key)
	}
	if st, err := os.Stat(resolved); err == nil && st.IsDir() {
		return "", "", fmt.Errorf("overlay path is a directory: %s", key)
	}
	return resolved, rel, nil
}

func resolveOverlays(root string, overlays map[string]string) (map[string]string, error) {
	if len(overlays) == 0 {
		return nil, nil
	}
	out := make(map[string]string, len(overlays))
	for key, content := range overlays {
		_, rel, err := resolveOverlayPath(root, key)
		if err != nil {
			return nil, err
		}
		if _, exists := out[rel]; exists {
			return nil, fmt.Errorf("duplicate overlay path: %s", key)
		}
		out[rel] = content
	}
	return out, nil
}

func buildShadowTree(parent context.Context, root string, overlays map[string]string) (string, func(), error) {
	prefix := fmt.Sprintf(".littera-tmp-overlay-%d-%d-", os.Getpid(), tmpCounter.Add(1))
	shadow, err := os.MkdirTemp(root, prefix)
	if err != nil {
		shadow, err = os.MkdirTemp("", "littera-overlay-")
		if err != nil {
			return "", nil, err
		}
	}
	cleanup := func() { _ = os.RemoveAll(shadow) }
	fail := func(err error) (string, func(), error) {
		cleanup()
		return "", nil, err
	}

	files := 0
	var totalBytes int64
	err = filepath.WalkDir(root, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if err := parent.Err(); err != nil {
			return err
		}
		if p == root {
			return nil
		}
		if p == shadow || strings.HasPrefix(p, shadow+string(filepath.Separator)) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return err
		}
		if rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		name := d.Name()
		if d.Type()&os.ModeSymlink != 0 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if name == ".git" || name == "node_modules" || name == "target" || name == "dist" || strings.HasPrefix(name, ".littera-") {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		files++
		if files > maxShadowFiles {
			return fmt.Errorf("project has more than %d files; cannot compile project overlay", maxShadowFiles)
		}
		totalBytes += info.Size()
		if totalBytes > maxShadowBytes {
			return fmt.Errorf("project exceeds %d MB; cannot compile project overlay", maxShadowBytes/(1024*1024))
		}
		return copyOrLinkFile(p, filepath.Join(shadow, rel), info.Mode().Perm())
	})
	if err != nil {
		return fail(err)
	}
	if err := parent.Err(); err != nil {
		return fail(err)
	}

	for rel, content := range overlays {
		dst := filepath.Join(shadow, rel)
		if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
			return fail(err)
		}
		// Remove any hardlink first so writing never mutates the original file.
		if err := os.Remove(dst); err != nil && !os.IsNotExist(err) {
			return fail(err)
		}
		if err := os.WriteFile(dst, []byte(content), 0644); err != nil {
			return fail(err)
		}
	}
	return shadow, cleanup, nil
}

func copyOrLinkFile(src, dst string, perm os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
		return err
	}
	if err := os.Link(src, dst); err == nil {
		return nil
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if perm == 0 {
		perm = 0644
	}
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, perm)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(dst)
		return err
	}
	return nil
}
