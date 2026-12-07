package project

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCombineOrderedAndEscape(t *testing.T) {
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
	write("b.md", "# B")
	write("a.md", "# A")
	write("sub/c.md", "# C")

	if err := Write(dir, Descriptor{Title: "Proj", Order: []string{"b.md", "a.md"}}); err != nil {
		t.Fatal(err)
	}
	res, err := Combine(dir)
	if err != nil {
		t.Fatalf("Combine: %v", err)
	}
	if len(res.Chapters) != 2 || res.Title != "Proj" {
		t.Fatalf("combine = %+v", res)
	}
	ib, ia := strings.Index(res.Markdown, "# B"), strings.Index(res.Markdown, "# A")
	if ib < 0 || ia < 0 || ib > ia {
		t.Fatalf("order wrong:\n%s", res.Markdown)
	}

	// escape rejected even if target exists in root when rel contains ..
	write("evil.md", "# Should not escape")
	if err := Write(dir, Descriptor{Title: "P", Order: []string{"../evil.md"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := Combine(dir); err == nil {
		t.Fatalf("expected escape error")
	}

	// symlink outside root rejected
	outside := filepath.Join(t.TempDir(), "secret.md")
	_ = os.WriteFile(outside, []byte("# Secret"), 0644)
	if err := os.Symlink(outside, filepath.Join(dir, "sym.md")); err == nil {
		if err := Write(dir, Descriptor{Title: "P", Order: []string{"sym.md"}}); err != nil {
			t.Fatal(err)
		}
		if _, err := Combine(dir); err == nil {
			t.Fatalf("expected symlink escape error")
		}
	}

	// no descriptor
	if _, err := Combine(t.TempDir()); err == nil {
		t.Fatalf("expected missing error")
	}

	// locate
	if err := Write(dir, Descriptor{Title: "P2"}); err != nil {
		t.Fatal(err)
	}
	root, desc, err := Locate(filepath.Join(dir, "sub", "c.md"))
	if err != nil || desc == nil || root != dir {
		t.Fatalf("locate = %q %+v %v", root, desc, err)
	}
	if _, desc, err := Locate(t.TempDir()); err != nil || desc != nil {
		t.Fatalf("locate empty = %v %v", desc, err)
	}
}
