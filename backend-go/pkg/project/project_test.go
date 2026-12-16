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

func TestResolveRelativeAndMainFile(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	write := func(rel, content string) string {
		p := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	mainRel := "chapters/main.typ"
	mainDisk := write(mainRel, "= Main")
	write("chapters/a.md", "# A")

	resolved, err := ResolveRelative(root, mainRel)
	if err != nil {
		t.Fatalf("ResolveRelative main: %v", err)
	}
	wantMain, err := filepath.EvalSymlinks(mainDisk)
	if err != nil {
		t.Fatal(err)
	}
	if resolved != wantMain {
		t.Fatalf("ResolveRelative main = %q, want %q", resolved, wantMain)
	}

	orderPath, err := ResolveRelative(root, "chapters/a.md")
	if err != nil {
		t.Fatalf("ResolveRelative order: %v", err)
	}
	if orderPath == "" || !strings.HasSuffix(orderPath, filepath.Join("chapters", "a.md")) {
		t.Fatalf("ResolveRelative order = %q", orderPath)
	}

	// Escapes, absolute paths, missing files, and directories are rejected.
	bad := []string{
		filepath.Join(root, "chapters", "a.md"),
		"../outside.md",
		"chapters/../../outside.md",
		"missing.typ",
		"chapters",
	}
	for _, rel := range bad {
		if _, err := ResolveRelative(root, rel); err == nil {
			t.Fatalf("expected ResolveRelative(%q) to fail", rel)
		}
	}

	// Symlink escaping the root is rejected.
	outside := filepath.Join(t.TempDir(), "secret.typ")
	if err := os.WriteFile(outside, []byte("= Secret"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "sym.typ")); err == nil {
		if _, err := ResolveRelative(root, "sym.typ"); err == nil {
			t.Fatal("expected symlink escape to be rejected")
		}
	}

	// MainFile returns ("", nil) when unset, and validates when set.
	if p, err := MainFile(root, nil); err != nil || p != "" {
		t.Fatalf("MainFile(nil) = %q, %v", p, err)
	}
	if p, err := MainFile(root, &Descriptor{}); err != nil || p != "" {
		t.Fatalf("MainFile(empty) = %q, %v", p, err)
	}
	gotMain, err := MainFile(root, &Descriptor{Main: mainRel})
	if err != nil {
		t.Fatalf("MainFile: %v", err)
	}
	if gotMain != wantMain {
		t.Fatalf("MainFile = %q, want %q", gotMain, wantMain)
	}
	if _, err := MainFile(root, &Descriptor{Main: "../outside.md"}); err == nil {
		t.Fatal("expected MainFile escape to fail")
	}
	if _, err := MainFile(root, &Descriptor{Main: "missing.typ"}); err == nil {
		t.Fatal("expected MainFile missing file to fail")
	}
}
