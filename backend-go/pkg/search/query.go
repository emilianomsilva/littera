package search

// Small query language for plain-text search (regex mode bypasses it):
//   apple pie        → lines containing apple AND pie
//   "exact phrase"   → quoted literal (quotes may not nest)
//   apple|cherry     → lines containing apple OR cherry
//   -burnt           → lines NOT containing burnt
// Groups split on top-level |, terms AND within a group, -terms exclude.

import (
	"strings"
)

type queryTerm struct {
	text string
	neg  bool
}

type queryGroup []queryTerm

type parsedQuery struct {
	groups []queryGroup
}

// parseQuery tokenizes the raw query. Terms are lower-cased unless
// caseSensitive; empty text yields no groups (match-all handled by caller).
func parseQuery(q string, caseSensitive bool) parsedQuery {
	pq := parsedQuery{}
	cur := queryGroup{}
	var tok strings.Builder
	inQuotes := false
	neg := false
	flush := func() {
		t := tok.String()
		tok.Reset()
		if t == "" {
			return
		}
		if !caseSensitive {
			t = strings.ToLower(t)
		}
		cur = append(cur, queryTerm{text: t, neg: neg})
		neg = false
	}
	pushGroup := func() {
		flush()
		if len(cur) > 0 {
			pq.groups = append(pq.groups, cur)
		}
		cur = queryGroup{}
		neg = false
	}
	for _, r := range q {
		switch {
		case r == '"':
			if inQuotes {
				flush()
				inQuotes = false
			} else {
				if tok.Len() > 0 {
					flush()
				}
				inQuotes = true
			}
		case r == '|' && !inQuotes:
			pushGroup()
		case (r == ' ' || r == '\t') && !inQuotes:
			flush()
		case r == '-' && !inQuotes && tok.Len() == 0:
			neg = true
		default:
			tok.WriteRune(r)
		}
	}
	// Unterminated quote: the remainder counts as a phrase (already flushed).
	flush()
	pushGroup()
	// Drop groups without any positive term unless they carry negations
	// alongside nothing else (a lone "-x" filters everything otherwise).
	out := pq.groups[:0]
	for _, g := range pq.groups {
		hasPos := false
		for _, t := range g {
			if !t.neg {
				hasPos = true
				break
			}
		}
		if hasPos {
			out = append(out, g)
		}
	}
	pq.groups = out
	return pq
}

// matchLine reports whether the (already case-folded, if applicable) line
// matches, plus the highlight span of the first positive hit.
func (pq parsedQuery) matchLine(line string) (bool, int, int) {
	for _, g := range pq.groups {
		ok := true
		hi, hl := -1, 0
		for _, t := range g {
			i := strings.Index(line, t.text)
			if t.neg {
				if i >= 0 {
					ok = false
					break
				}
				continue
			}
			if i < 0 {
				ok = false
				break
			}
			if hi < 0 {
				hi, hl = i, len(t.text)
			}
		}
		if ok {
			return true, hi, hl
		}
	}
	return false, 0, 0
}
