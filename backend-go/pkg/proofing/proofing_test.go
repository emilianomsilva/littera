package proofing

import (
	"strings"
	"testing"
)

func TestParsePipeOutput(t *testing.T) {
	out := "& wrod 3 0: word, world\n# xyzzy 5\n* ok\n\n"
	issues := parsePipeOutput(out)
	if len(issues) != 2 {
		t.Fatalf("issues = %+v", issues)
	}
	if issues[0].Word != "wrod" || len(issues[0].Suggestions) != 2 {
		t.Fatalf("first = %+v", issues[0])
	}
	if issues[1].Word != "xyzzy" || len(issues[1].Suggestions) != 0 {
		t.Fatalf("second = %+v", issues[1])
	}
}

func TestReadability(t *testing.T) {
	text := "The cat sat on the mat. It was a sunny day and the cat was happy."
	r := ReadabilityScores(text)
	if r.Words != 16 || r.Sentences != 2 {
		t.Fatalf("counts = %+v", r)
	}
	if r.Flesch < 70 || r.Flesch > 100 {
		t.Fatalf("flesch = %v (easy text should score high)", r.Flesch)
	}
	if r.Grade > 6 {
		t.Fatalf("grade = %v (easy text should grade low)", r.Grade)
	}
	if got := ReadabilityScores(""); got.Words != 0 || got.Sentences != 0 {
		t.Fatalf("empty = %+v", got)
	}
}

func TestSpellCheckUnavailable(t *testing.T) {
	// No hunspell/aspell guaranteed; must degrade to empty, never error.
	issues := SpellCheck(strings.Repeat("word ", 10), "en")
	_ = issues
}

func TestLanguageToolUnavailable(t *testing.T) {
	// No local server in CI; must return empty quickly, never error.
	got := LanguageToolCheck("This is a test.", "en")
	if got == nil {
		t.Fatalf("expected non-nil slice")
	}
}
