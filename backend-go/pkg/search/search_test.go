package search

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSearchBounded(t *testing.T) {
	dir := t.TempDir()
	content := ""
	for i := 0; i < 1500; i++ {
		content += "needle\n"
	}
	os.WriteFile(filepath.Join(dir, "a.md"), []byte(content), 0644)
	os.Mkdir(filepath.Join(dir, "node_modules"), 0755)
	os.WriteFile(filepath.Join(dir, "node_modules", "hidden.md"), []byte("needle"), 0644)
	res := Search(dir, "needle", false, nil, "", "", nil)
	if len(res.Matches) != 1000 || !res.Truncated {
		t.Fatalf("got %d trunc=%v", len(res.Matches), res.Truncated)
	}
}

func TestWikilink(t *testing.T) {
	out, n := RewriteWikilinks("See [[Old]] and [[Old|Alias]]", "Old.md", "Old", "New.md", "New")
	if n != 2 || out == "" {
		t.Fatalf("got %q %d", out, n)
	}
}

func TestTagsAndReplaceSiblingEscape(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	sib := filepath.Join(dir, "ws-secret")
	_ = os.MkdirAll(ws, 0755)
	_ = os.MkdirAll(sib, 0755)
	_ = os.WriteFile(filepath.Join(ws, "a.md"), []byte("---\ntitle: Draft\ntags: [research]\n---\nBody #note\n"), 0644)
	_ = os.WriteFile(filepath.Join(sib, "b.md"), []byte("needle"), 0644)

	if FileHasTag("---\ntitle: Draft\n---\n", "draft") {
		t.Fatal("FileHasTag should not match non-tags YAML title field")
	}
	if !FileHasTag("---\ntags: [research]\n---\n", "research") {
		t.Fatal("expected frontmatter tag match")
	}
	tags := ExtractTags(ws)
	if len(tags) != 1 || tags[0].Tag != "#note" {
		t.Fatalf("unexpected tags: %+v", tags)
	}
	tagRes := Search(ws, "", false, nil, "", "note", nil)
	if len(tagRes.Matches) != 1 {
		t.Fatalf("expected tag-only search to match 1 file, got %d", len(tagRes.Matches))
	}
	rep, err := ReplaceInFilesSync(ws, "needle", "repl", true, false, []string{filepath.Join(sib, "b.md")})
	if err != nil {
		t.Fatal(err)
	}
	if rep.FilesUpdated != 0 || len(rep.Skipped) != 1 {
		t.Fatalf("expected sibling escape path to be skipped, got %+v", rep)
	}
}
