package search

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func mustRegex(t *testing.T, p string) *regexp.Regexp {
	t.Helper()
	r, err := regexp.Compile(p)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestParseQuery(t *testing.T) {
	pq := parseQuery(`apple pie`, false)
	if len(pq.groups) != 1 || len(pq.groups[0]) != 2 {
		t.Fatalf("AND groups = %+v", pq.groups)
	}
	pq = parseQuery(`"exact phrase" -burnt`, false)
	if len(pq.groups) != 1 || len(pq.groups[0]) != 2 || pq.groups[0][0].text != "exact phrase" || !pq.groups[0][1].neg {
		t.Fatalf("phrase/neg = %+v", pq.groups)
	}
	pq = parseQuery(`a|b c`, false)
	if len(pq.groups) != 2 {
		t.Fatalf("OR groups = %+v", pq.groups)
	}
	pq = parseQuery(`-x`, false)
	if len(pq.groups) != 0 {
		t.Fatalf("lone negation should yield no groups, got %+v", pq.groups)
	}
	pq = parseQuery(`Apple`, true)
	if pq.groups[0][0].text != "Apple" {
		t.Fatalf("case preserved = %+v", pq.groups)
	}
}

func TestQueryMatchLine(t *testing.T) {
	match := func(q, line string) bool {
		ok, _, _ := parseQuery(q, false).matchLine(strings.ToLower(line))
		return ok
	}
	if !match("apple pie", "an Apple PIE here") {
		t.Fatal("AND should match")
	}
	if match("apple pie", "only apple") {
		t.Fatal("AND should not match partial")
	}
	if !match(`"apple pie"`, "the apple pie is good") {
		t.Fatal("phrase should match")
	}
	if match(`"apple pie"`, "apple and pie apart") {
		t.Fatal("phrase should not match scattered words")
	}
	if !match("apple|cherry", "I like cherry") {
		t.Fatal("OR should match")
	}
	if match("apple|cherry", "nothing") {
		t.Fatal("OR should not match")
	}
	if match("apple -pie", "apple pie") {
		t.Fatal("negation should exclude")
	}
	if !match("apple -pie", "apple tart") {
		t.Fatal("negation should keep non-matching lines")
	}
}

func TestSearchOperatorsEndToEnd(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	write("a.md", "the quick brown fox\napple pie recipe\n")
	write("b.md", "apple tart\ncherry pie\n")
	write("c.md", "nothing relevant\n")

	andRes := Search(dir, "apple pie", false, nil, "", "", nil)
	if len(andRes.Matches) != 1 || andRes.Matches[0].Name != "a.md" {
		t.Fatalf("AND = %+v", andRes.Matches)
	}
	phraseRes := Search(dir, `"apple pie"`, false, nil, "", "", nil)
	if len(phraseRes.Matches) != 1 {
		t.Fatalf("phrase = %+v", phraseRes.Matches)
	}
	orRes := Search(dir, "fox|cherry", false, nil, "", "", nil)
	if len(orRes.Matches) != 2 {
		t.Fatalf("OR = %+v", orRes.Matches)
	}
	negRes := Search(dir, "apple -tart", false, nil, "", "", nil)
	if len(negRes.Matches) != 1 || negRes.Matches[0].Name != "a.md" {
		t.Fatalf("NOT = %+v", negRes.Matches)
	}
	// regex mode bypasses the operator parser
	reRes := Search(dir, "apple|cherry", false, mustRegex(t, "apple|cherry"), "", "", nil)
	if len(reRes.Matches) != 3 {
		t.Fatalf("regex = %+v", reRes.Matches)
	}
}
