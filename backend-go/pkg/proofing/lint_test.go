package proofing

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func codes(issues []WritingIssue) map[string]bool {
	m := map[string]bool{}
	for _, it := range issues {
		rule := it.Message
		if i := strings.Index(rule, "]"); i > 0 {
			rule = rule[1:i]
		}
		m[rule] = true
	}
	return m
}

func TestLintMarkdown(t *testing.T) {
	text := "# Title   \n" + // MD009 (3 trailing spaces)
		"\n" +
		"\n" + // MD012
		"### Skipped\n" + // MD001 (h1 -> h3)
		"#NoSpace\n" + // MD018
		"# Punct!\n" + // MD026
		"```\ncode\n```\n" + // MD031 + MD040
		"Visit https://example.com now\n" // MD034
	if got := LintMarkdown("", text); true {
		c := codes(got)
		for _, want := range []string{"MD009", "MD012", "MD001", "MD018", "MD026", "MD031", "MD034", "MD040"} {
			if !c[want] {
				t.Errorf("missing %s in %+v", want, got)
			}
		}
	}
	clean := "# Title\n\nSome text.\n\n```go\ncode\n```\n\nDone: <https://example.com>.\n"
	if got := LintMarkdown("", clean); len(got) != 0 {
		t.Fatalf("clean doc flagged: %+v", got)
	}
}

func TestLintMarkdownWikilinks(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "b.md"), []byte("# B\n"), 0644); err != nil {
		t.Fatal(err)
	}
	text := "Link to [[b]] and [[missing]].\n"
	got := LintMarkdown(dir, text)
	found := false
	for _, it := range got {
		if strings.Contains(it.Message, "ZKN01") && strings.Contains(it.Message, "missing") {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected ZKN01 for [[missing]], got %+v", got)
	}
}

func TestLintTypst(t *testing.T) {
	text := "= Title   \n\n\n#let x = 1 // TODO later\n"
	got := LintTypst(text)
	c := codes(got)
	for _, want := range []string{"TYP001", "TYP002", "TYP003"} {
		if !c[want] {
			t.Errorf("missing %s in %+v", want, got)
		}
	}
	if got := LintTypst("= Title\n\nHello.\n"); len(got) != 0 {
		t.Fatalf("clean typst flagged: %+v", got)
	}
}
