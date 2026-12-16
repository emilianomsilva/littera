package search

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuildGraphAndRenameTag(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	write("a.md", "# A\n\nLink to [[b]] and #alpha.\n")
	write("b.md", "---\ntags: [alpha, beta]\n---\n\n# B\n\nBack to [[a|alias]] and #beta.\n")
	write("sub/c.md", "# C\n\nNo links here, just #gamma.\n")

	g := BuildGraph(dir)
	if g.FilesScanned != 3 {
		t.Fatalf("FilesScanned = %d, want 3", g.FilesScanned)
	}
	if len(g.Nodes) != 3 {
		t.Fatalf("nodes = %d, want 3", len(g.Nodes))
	}
	if len(g.Links) != 2 {
		t.Fatalf("links = %d, want 2 (a->b, b->a), got %+v", len(g.Links), g.Links)
	}

	res, err := RenameTag(dir, "alpha", "renamed")
	if err != nil {
		t.Fatalf("RenameTag: %v", err)
	}
	if res.FilesUpdated != 2 || res.Occurrences != 2 {
		t.Fatalf("rename = %+v, want 2 files / 2 occurrences", res)
	}
	a, _ := os.ReadFile(filepath.Join(dir, "a.md"))
	if strings.Contains(string(a), "#alpha") || !strings.Contains(string(a), "#renamed") {
		t.Fatalf("a.md not renamed correctly: %q", a)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "b.md"))
	if strings.Contains(string(b), "alpha") || !strings.Contains(string(b), "renamed") {
		t.Fatalf("b.md not renamed correctly: %q", b)
	}
	c, _ := os.ReadFile(filepath.Join(dir, "sub/c.md"))
	if !strings.Contains(string(c), "#gamma") {
		t.Fatalf("c.md should be untouched: %q", c)
	}

	if _, err := RenameTag(dir, "!!!", "ok"); err == nil {
		t.Fatalf("expected error for invalid tag name")
	}
}
