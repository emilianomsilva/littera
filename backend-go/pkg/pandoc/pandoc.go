package pandoc

import (
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"littera-go/pkg/host"
)

var ExportFormats = []string{"docx", "odt", "epub", "tex"}
var ImportFormats = []string{"docx", "odt", "epub", "html"}

func Version() *string {
	bin, err := host.LookupBin("pandoc")
	if err != nil {
		return nil
	}
	out, err := exec.Command(bin, "--version").Output()
	if err != nil {
		return nil
	}
	lines := strings.Split(string(out), "\n")
	if len(lines) == 0 || strings.TrimSpace(lines[0]) == "" {
		return nil
	}
	first := strings.TrimSpace(lines[0])
	v := strings.TrimSpace(strings.TrimPrefix(first, "pandoc"))
	if len(v) > 32 {
		v = v[:32]
	}
	if v == "" {
		v = first
	}
	return &v
}

func checkFormat(f string, allowed []string) error {
	for _, a := range allowed {
		if a == f {
			return nil
		}
	}
	return fmt.Errorf("Unsupported pandoc format: %s", f)
}

// ConvertOptions tunes an advanced conversion. All file paths must already be
// validated/authorized by the caller; empty values are omitted.
type ConvertOptions struct {
	PDFEngine    string   `json:"pdfEngine,omitempty"`
	Template     string   `json:"template,omitempty"`
	CSL          string   `json:"csl,omitempty"`
	Bibliography []string `json:"bibliography,omitempty"`
	Defaults     string   `json:"defaults,omitempty"`
}

// Engines probes common PDF engines on PATH.
func Engines() map[string]bool {
	out := map[string]bool{}
	for _, e := range []string{"pdflatex", "xelatex", "lualatex", "wkhtmltopdf", "weasyprint", "tectonic", "prince", "context"} {
		_, err := host.LookupBin(e)
		out[e] = err == nil
	}
	return out
}

// ConvertAdvanced converts markdown with extra pandoc controls. "to" may be
// any of ExportFormats plus "pdf" (requires a PDF engine).
func ConvertAdvanced(markdown, to, outputPath string, opts ConvertOptions) error {
	allowed := append(append([]string{}, ExportFormats...), "pdf")
	if err := checkFormat(to, allowed); err != nil {
		return err
	}
	if len(markdown) > 10*1024*1024 {
		return fmt.Errorf("Document exceeds 10 MB")
	}
	tmp, err := os.CreateTemp("", "littera-pandoc-*.md")
	if err != nil {
		return err
	}
	tname := tmp.Name()
	_, _ = tmp.WriteString(markdown)
	_ = tmp.Close()
	defer os.Remove(tname)
	bin, err := host.LookupBin("pandoc")
	if err != nil {
		return err
	}
	args := []string{"--from=markdown", "--to=" + to, "--output", outputPath}
	if to == "pdf" {
		engine := strings.TrimSpace(opts.PDFEngine)
		if engine == "" {
			engine = "pdflatex"
		}
		args = append(args, "--pdf-engine="+engine)
	}
	if strings.TrimSpace(opts.Template) != "" {
		args = append(args, "--template="+opts.Template)
	}
	hasBib := false
	for _, b := range opts.Bibliography {
		if strings.TrimSpace(b) != "" {
			args = append(args, "--bibliography="+b)
			hasBib = true
		}
	}
	if hasBib {
		args = append(args, "--citeproc")
	}
	if strings.TrimSpace(opts.CSL) != "" {
		args = append(args, "--csl="+opts.CSL)
	}
	if strings.TrimSpace(opts.Defaults) != "" {
		args = append(args, "--defaults="+opts.Defaults)
	}
	args = append(args, tname)
	cmd := exec.Command(bin, args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		_ = os.Remove(outputPath)
		if strings.Contains(err.Error(), "not found") || strings.Contains(string(out), "not found") {
			return fmt.Errorf("Pandoc is not installed (https://pandoc.org/installing.html)")
		}
		return fmt.Errorf("Pandoc exited: %s %s", err.Error(), string(out))
	}
	return nil
}

func ConvertMarkdown(markdown, to, outputPath string) error {
	if err := checkFormat(to, ExportFormats); err != nil {
		return err
	}
	if len(markdown) > 10*1024*1024 {
		return fmt.Errorf("Document exceeds 10 MB")
	}
	tmp, err := os.CreateTemp("", "littera-pandoc-*.md")
	if err != nil {
		return err
	}
	tname := tmp.Name()
	_, _ = tmp.WriteString(markdown)
	_ = tmp.Close()
	defer os.Remove(tname)
	bin, err := host.LookupBin("pandoc")
	if err != nil {
		return err
	}
	cmd := exec.Command(bin, "--from=markdown", "--to="+to, "--output", outputPath, tname)
	if out, err := cmd.CombinedOutput(); err != nil {
		_ = os.Remove(outputPath)
		if strings.Contains(err.Error(), "not found") || strings.Contains(string(out), "not found") {
			return fmt.Errorf("Pandoc is not installed (https://pandoc.org/installing.html)")
		}
		return fmt.Errorf("Pandoc exited: %s %s", err.Error(), string(out))
	}
	return nil
}

type ImportResult struct {
	Markdown     string `json:"markdown"`
	ImagesInlined int   `json:"imagesInlined"`
}

func Import(inputPath, from string) (ImportResult, error) {
	if err := checkFormat(from, ImportFormats); err != nil {
		return ImportResult{}, err
	}
	st, err := os.Stat(inputPath)
	if err != nil {
		return ImportResult{}, err
	}
	if st.Size() > 10*1024*1024 {
		return ImportResult{}, fmt.Errorf("File exceeds 10 MB")
	}
	scratch, err := os.MkdirTemp("", "littera-pandoc-media-*")
	if err != nil {
		return ImportResult{}, err
	}
	defer os.RemoveAll(scratch)
	mediaDir := filepath.Join(scratch, "media")
	_ = os.MkdirAll(mediaDir, 0755)
	bin, err := host.LookupBin("pandoc")
	if err != nil {
		return ImportResult{}, err
	}
	var stderrBuf strings.Builder
	cmd := exec.Command(bin, "--from="+from, "--to=markdown", "--extract-media=media", inputPath)
	cmd.Dir = scratch
	cmd.Stderr = &stderrBuf
	out, err := cmd.Output()
	if err != nil {
		if ee, ok := err.(*exec.Error); ok && ee != nil {
			return ImportResult{}, fmt.Errorf("Pandoc is not installed (https://pandoc.org/installing.html)")
		}
		detail := strings.TrimSpace(stderrBuf.String())
		if detail != "" {
			return ImportResult{}, fmt.Errorf("Pandoc failed: %v: %s", err, detail)
		}
		return ImportResult{}, fmt.Errorf("Pandoc failed: %v", err)
	}
	md := string(out)
	inlined, n := inlineImages(md, mediaDir)
	return ImportResult{Markdown: inlined, ImagesInlined: n}, nil
}

func inlineImages(md, mediaDir string) (string, int) {
	// collect images <=5MB, <=100 files
	type f struct{ rel, mime string; data []byte }
	var files []f
	var stack []string
	stack = append(stack, mediaDir)
	for len(stack) > 0 && len(files) < 100 {
		d := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		entries, err := os.ReadDir(d)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if len(files) >= 100 {
				break
			}
			p := filepath.Join(d, e.Name())
			if e.Type()&os.ModeSymlink != 0 {
				continue
			}
			if e.IsDir() {
				stack = append(stack, p)
				continue
			}
			rel, _ := filepath.Rel(mediaDir, p)
			rel = filepath.ToSlash(rel)
			mime := mimeFor(p)
			if mime == "" {
				continue
			}
			b, err := os.ReadFile(p)
			if err != nil || len(b) == 0 || len(b) > 5*1024*1024 {
				continue
			}
			files = append(files, f{rel, mime, b})
		}
	}
	out := md
	n := 0
	for _, fi := range files {
		enc := base64.StdEncoding.EncodeToString(fi.data)
		dataURL := "data:" + fi.mime + ";base64," + enc
		base := fi.rel
		if i := strings.LastIndex(base, "/"); i >= 0 {
			base = base[i+1:]
		}
		cands := []string{"media/" + fi.rel, fi.rel, base}
		replaced := 0
		for _, c := range cands {
			for _, tail := range []string{")", ">", " ", "\""} {
				from := "](" + c + tail
				to := "](" + dataURL + tail
				cnt := strings.Count(out, from)
				if cnt > 0 {
					out = strings.ReplaceAll(out, from, to)
					replaced += cnt
				}
			}
		}
		if replaced > 0 {
			n++
		}
	}
	return out, n
}

func mimeFor(p string) string {
	e := strings.ToLower(filepath.Ext(p))
	switch e {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".svg":
		return "image/svg+xml"
	default:
		return ""
	}
}

func MimeFor(p string) string {
	return mimeFor(p)
}
