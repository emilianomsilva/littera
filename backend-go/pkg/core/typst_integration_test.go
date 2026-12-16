package core

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"littera-go/pkg/store"
)

func TestTypstProjectMainCompileUsesUnsavedOverlay(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "book")
	if err := os.MkdirAll(ws, 0755); err != nil {
		t.Fatal(err)
	}
	mainPath := filepath.Join(ws, "main.typ")
	chapterPath := filepath.Join(ws, "chapter.typ")
	if err := os.WriteFile(mainPath, []byte("#set page(paper: \"a4\")\n#include \"chapter.typ\"\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(chapterPath, []byte("OriginalDiskText\n"), 0644); err != nil {
		t.Fatal(err)
	}
	desc := `{"title":"Book","main":"main.typ"}`
	if err := os.WriteFile(filepath.Join(ws, ".littera-project.json"), []byte(desc), 0644); err != nil {
		t.Fatal(err)
	}

	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	mainDoc, err := svc.DocOpen(mainPath, "main")
	if err != nil || mainDoc == nil {
		t.Fatalf("open main: %v %+v", err, mainDoc)
	}
	chapterDoc, err := svc.DocOpen(chapterPath, "main")
	if err != nil || chapterDoc == nil {
		t.Fatalf("open chapter: %v %+v", err, chapterDoc)
	}
	// Unsaved chapter edit synced to the backend session (not written to disk).
	// The pagebreak makes the overlaid result distinguishable from the 1-page
	// disk version without relying on SVG text extraction (Typst emits glyph paths).
	edited := *chapterDoc
	edited.Text = "OverlayMarkerText\n#pagebreak()\nSecond overlay page\n"
	edited.Revision++
	if err := svc.DocSync([]store.Document{edited}, "main"); err != nil {
		t.Fatal(err)
	}
	// Compiling from the chapter must target project main and overlay the chapter buffer.
	res, err := svc.TypstSvg(chapterPath, edited.Text)
	if err != nil {
		t.Skipf("typst unavailable: %v", err)
	}
	if res.Diagnostics != nil {
		for _, d := range res.Diagnostics {
			if d.Severity == "error" {
				t.Fatalf("unexpected compile error: %+v", d)
			}
		}
	}
	if res.SVG == "" || !strings.Contains(res.SVG, "typst-page-gap") {
		t.Fatalf("expected 2-page combined SVG from overlaid chapter, got %d bytes", len(res.SVG))
	}
	disk, _ := os.ReadFile(chapterPath)
	if string(disk) != "OriginalDiskText\n" {
		t.Fatalf("overlay compile mutated chapter on disk: %q", string(disk))
	}

	// Export pages: multi-page SVG and PNG through the same project target.
	dests, err := svc.TypstExportPages(chapterPath, edited.Text, filepath.Join(ws, "out.svg"), "svg", 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(dests) != 2 {
		t.Fatalf("expected 2 SVG pages, got %d: %v", len(dests), dests)
	}
	for _, p := range dests {
		data, err := os.ReadFile(p)
		if err != nil || len(data) == 0 {
			t.Fatalf("missing/empty exported SVG page %s: %v", p, err)
		}
	}
	pngDests, err := svc.TypstExportPages(chapterPath, edited.Text, filepath.Join(ws, "out.png"), "png", 96)
	if err != nil {
		t.Fatal(err)
	}
	if len(pngDests) != 2 {
		t.Fatalf("expected 2 PNG pages, got %d", len(pngDests))
	}
	img, err := os.ReadFile(pngDests[0])
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(img, []byte{0x89, 'P', 'N', 'G'}) {
		t.Fatal("PNG export does not have PNG signature")
	}
	svc.Shutdown()
}

func TestTypstExportPagesMultipageNames(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	if err := os.MkdirAll(ws, 0755); err != nil {
		t.Fatal(err)
	}
	docPath := filepath.Join(ws, "doc.typ")
	content := "Page one\n#pagebreak()\nPage two\n"
	if err := os.WriteFile(docPath, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.DocOpen(docPath, "main"); err != nil {
		t.Fatal(err)
	}
	pathsOut, err := svc.TypstExportPages(docPath, content, filepath.Join(ws, "pages.svg"), "svg", 0)
	if err != nil {
		t.Skipf("typst unavailable: %v", err)
	}
	if len(pathsOut) != 2 {
		t.Fatalf("expected 2 pages, got %d: %v", len(pathsOut), pathsOut)
	}
	if filepath.Base(pathsOut[0]) != "pages-01.svg" || filepath.Base(pathsOut[1]) != "pages-02.svg" {
		t.Fatalf("unexpected page names: %v", pathsOut)
	}
	for _, p := range pathsOut {
		if st, err := os.Stat(p); err != nil || st.Size() == 0 {
			t.Fatalf("missing/empty page %s: %v", p, err)
		}
	}
}
