package typst

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var pngMagic = []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}

func requireTypst(t *testing.T) {
	t.Helper()
	if _, err := Locate(); err != nil {
		t.Skipf("typst binary unavailable: %v", err)
	}
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func hasErrorDiagnostic(diags []Diagnostic) bool {
	for _, d := range diags {
		if d.Severity == "error" {
			return true
		}
	}
	return false
}

func TestCompileInContextHonorsCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := CompileInContext(ctx, "= Hi", "svg", ""); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
}

func TestCompileProjectContextHonorsCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := CompileProjectContext(ctx, "", "", nil, "svg"); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
}

func TestCompileInContextSVG(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	out, err := CompileInContext(context.Background(), "= Hello\n\nWorld", "svg", "")
	if err != nil {
		t.Fatalf("compile svg: %v", err)
	}
	if hasErrorDiagnostic(out.Diagnostics) {
		t.Fatalf("unexpected diagnostics: %+v", out.Diagnostics)
	}
	if out.SVG == nil || !strings.Contains(*out.SVG, "<svg") {
		t.Fatalf("expected SVG output, got svg=%v diags=%+v", out.SVG, out.Diagnostics)
	}
	if len(out.SVGs) != 1 || out.SVGs[0] != *out.SVG {
		t.Fatalf("expected SVGs populated with 1 page, got %d", len(out.SVGs))
	}
}

func TestCompileInOptionsMultiPageSVG(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	out, err := CompileInOptions(context.Background(), "= One\n#pagebreak()\n= Two", "svg", "", Options{})
	if err != nil {
		t.Fatalf("compile multi-page svg: %v", err)
	}
	if hasErrorDiagnostic(out.Diagnostics) {
		t.Fatalf("unexpected diagnostics: %+v", out.Diagnostics)
	}
	if len(out.SVGs) != 2 {
		t.Fatalf("expected 2 SVG pages, got %d", len(out.SVGs))
	}
	if out.SVG == nil {
		t.Fatal("expected combined SVG")
	}
	if !strings.Contains(*out.SVG, "typst-page-gap") {
		t.Fatal("expected combined SVG page gap")
	}
	if !strings.Contains(*out.SVG, out.SVGs[0]) || !strings.Contains(*out.SVG, out.SVGs[1]) {
		t.Fatal("combined SVG does not contain both pages")
	}
}

func TestCompileInOptionsPNG(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	out, err := CompileInOptions(context.Background(), "= PNG One\n#pagebreak()\n= PNG Two", "png", "", Options{PPI: 96})
	if err != nil {
		t.Fatalf("compile png: %v", err)
	}
	if hasErrorDiagnostic(out.Diagnostics) {
		t.Fatalf("unexpected diagnostics: %+v", out.Diagnostics)
	}
	if len(out.PNG) != 2 {
		t.Fatalf("expected 2 PNG pages, got %d", len(out.PNG))
	}
	for i, page := range out.PNG {
		if !bytes.HasPrefix(page, pngMagic) {
			t.Fatalf("page %d is not a valid PNG (len=%d)", i, len(page))
		}
	}
}

func TestCompileInContextPDF(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	out, err := CompileInContext(context.Background(), "= PDF", "pdf", "")
	if err != nil {
		t.Fatalf("compile pdf: %v", err)
	}
	if hasErrorDiagnostic(out.Diagnostics) {
		t.Fatalf("unexpected diagnostics: %+v", out.Diagnostics)
	}
	if !bytes.HasPrefix(out.PDF, []byte("%PDF")) {
		t.Fatalf("expected PDF output, got %d bytes", len(out.PDF))
	}
}

func TestCompileProjectOverlay(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	root := t.TempDir()
	mainPath := filepath.Join(root, "main.typ")
	chapterPath := filepath.Join(root, "chapters", "a.typ")
	writeTestFile(t, mainPath, "#include \"chapters/a.typ\"\n#include \"/chapters/b.typ\"\n")
	writeTestFile(t, chapterPath, "Original chapter text.\n")
	writeTestFile(t, filepath.Join(root, "chapters", "b.typ"), "Second chapter.\n")

	marker := "UNIQUE_OVERLAY_MARKER_987654"
	overlays := map[string]string{
		chapterPath: "= Overlay Chapter\n\n" + marker + "\n",
	}

	baseOut, err := CompileProjectContext(context.Background(), mainPath, root, nil, "svg")
	if err != nil {
		t.Fatalf("compile baseline: %v", err)
	}
	if baseOut.SVG == nil || hasErrorDiagnostic(baseOut.Diagnostics) {
		t.Fatalf("baseline missing SVG: svg=%v diags=%+v", baseOut.SVG, baseOut.Diagnostics)
	}

	out, err := CompileProjectContext(context.Background(), mainPath, root, overlays, "svg")
	if err != nil {
		t.Fatalf("compile overlay: %v", err)
	}
	if hasErrorDiagnostic(out.Diagnostics) {
		t.Fatalf("unexpected diagnostics: %+v", out.Diagnostics)
	}
	if out.SVG == nil || len(out.SVGs) != 1 {
		t.Fatalf("expected 1 overlay SVG page, got svg=%v pages=%d", out.SVG, len(out.SVGs))
	}
	if *out.SVG == *baseOut.SVG {
		t.Fatal("overlay did not affect compiled SVG output")
	}
	if !strings.Contains(out.SVGs[0], "<svg") {
		t.Fatal("overlay SVG is not valid SVG")
	}

	// PNG export also works through the project overlay path and includes the override.
	pngOut, err := CompileProjectContext(context.Background(), mainPath, root, overlays, "png", Options{PPI: 96})
	if err != nil {
		t.Fatalf("compile overlay png: %v", err)
	}
	if hasErrorDiagnostic(pngOut.Diagnostics) {
		t.Fatalf("unexpected png diagnostics: %+v", pngOut.Diagnostics)
	}
	if len(pngOut.PNG) < 1 || !bytes.HasPrefix(pngOut.PNG[0], pngMagic) {
		t.Fatalf("expected valid overlay PNG, got %d pages", len(pngOut.PNG))
	}

	// Original project files must remain untouched.
	got, err := os.ReadFile(chapterPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "Original chapter text.\n" {
		t.Fatalf("original chapter modified: %q", string(got))
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".littera-tmp-overlay-") {
			t.Fatalf("shadow tree not cleaned up: %s", e.Name())
		}
	}
}

func TestCompileProjectOverlayDiagnostics(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	root := t.TempDir()
	mainPath := filepath.Join(root, "main.typ")
	chapterPath := filepath.Join(root, "chapters", "a.typ")
	writeTestFile(t, mainPath, "#include \"chapters/a.typ\"\n")
	writeTestFile(t, chapterPath, "Fine.\n")

	out, err := CompileProjectContext(context.Background(), mainPath, root, map[string]string{
		chapterPath: "#let broken =\n",
	}, "svg")
	if err != nil {
		t.Fatalf("compile should return diagnostics, not error: %v", err)
	}
	if len(out.Diagnostics) == 0 || !hasErrorDiagnostic(out.Diagnostics) {
		t.Fatalf("expected error diagnostics, got %+v", out.Diagnostics)
	}
	if out.SVG != nil {
		t.Fatal("expected no SVG for failed compilation")
	}
	got, err := os.ReadFile(chapterPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "Fine.\n" {
		t.Fatalf("original chapter modified: %q", string(got))
	}
}

func TestCompileProjectOverlayRejectsEscape(t *testing.T) {
	requireTypst(t)
	t.Parallel()
	parent := t.TempDir()
	root := filepath.Join(parent, "project")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	mainPath := filepath.Join(root, "main.typ")
	writeTestFile(t, mainPath, "#include \"chapters/a.typ\"\n")
	chapterPath := filepath.Join(root, "chapters", "a.typ")
	writeTestFile(t, chapterPath, "Original.\n")

	outside := filepath.Join(parent, "outside.typ")
	writeTestFile(t, outside, "= Outside\n")

	if _, err := CompileProjectContext(context.Background(), mainPath, root, map[string]string{
		outside: "= Evil\n",
	}, "svg"); err == nil {
		t.Fatal("expected overlay outside root to be rejected")
	}
	if _, err := CompileProjectContext(context.Background(), mainPath, root, map[string]string{
		"chapters/a.typ": "= Evil\n",
	}, "svg"); err == nil {
		t.Fatal("expected relative overlay key to be rejected")
	}
	if _, err := CompileProjectContext(context.Background(), mainPath, root, map[string]string{
		filepath.Join(root, "..", "outside.typ"): "= Evil\n",
	}, "svg"); err == nil {
		t.Fatal("expected dotdot overlay path to be rejected")
	}

	// A symlink inside the root that points outside must not allow overriding outside files.
	link := filepath.Join(root, "escape.typ")
	if err := os.Symlink(outside, link); err == nil {
		if _, err := CompileProjectContext(context.Background(), mainPath, root, map[string]string{
			link: "= Evil\n",
		}, "svg"); err == nil {
			t.Fatal("expected symlink overlay escape to be rejected")
		}
	}

	// Main path escaping root must also be rejected.
	if _, err := CompileProjectContext(context.Background(), outside, root, nil, "svg"); err == nil {
		t.Fatal("expected main outside root to be rejected")
	}
}
