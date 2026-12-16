package markdown

import (
	"fmt"
	"strings"
)

// Leading YAML frontmatter (--- ... --- / --- ... ...) is rendered in the
// preview as a clean metadata card instead of leaking into the body as
// horizontal rules and stray paragraphs. The parser below is a small,
// tolerant subset of YAML covering the shapes real frontmatter uses:
// scalars, block/inline lists, nested maps, lists of maps and block scalars.

const (
	fmScalar = iota
	fmList
	fmMap
)

type fmPair struct {
	key   string
	value string
}

type fmItem struct {
	text  string
	pairs []fmPair
}

type fmEntry struct {
	key    string
	kind   int
	scalar string
	items  []fmItem
	pairs  []fmPair
}

// splitFrontmatter extracts a leading frontmatter block. It tolerates a BOM
// and CRLF line endings. ok is false when there is no opening delimiter, no
// closing delimiter within a bounded scan, or the block parses to nothing
// (so a document merely starting with a thematic break is left untouched).
func splitFrontmatter(content string) (entries []fmEntry, rest string, ok bool) {
	text := strings.TrimPrefix(content, "\ufeff")
	lines := strings.Split(text, "\n")
	if len(lines) == 0 || strings.TrimSpace(lines[0]) != "---" {
		return nil, content, false
	}
	closeIdx := -1
	limit := len(lines)
	if limit > 512 {
		limit = 512
	}
	for i := 1; i < limit; i++ {
		t := strings.TrimSpace(strings.TrimSuffix(lines[i], "\r"))
		if t == "---" || t == "..." {
			closeIdx = i
			break
		}
	}
	if closeIdx < 0 {
		return nil, content, false
	}
	block := lines[1:closeIdx]
	parsed := parseFrontmatter(block)
	empty := true
	for _, ln := range block {
		t := strings.TrimSpace(ln)
		if t != "" && !strings.HasPrefix(t, "#") {
			empty = false
			break
		}
	}
	if len(parsed) == 0 && !empty {
		return nil, content, false
	}
	rest = strings.Join(lines[closeIdx+1:], "\n")
	return parsed, rest, true
}

func fmIndent(line string) int {
	n := 0
	for _, r := range line {
		switch r {
		case ' ':
			n++
		case '\t':
			n += 2
		default:
			return n
		}
	}
	return n
}

func fmParseKeyValue(s string) (key, val string, ok bool) {
	idx := strings.IndexByte(s, ':')
	if idx <= 0 {
		return "", "", false
	}
	if idx+1 < len(s) && s[idx+1] != ' ' && s[idx+1] != '\t' {
		return "", "", false
	}
	key = strings.TrimSpace(s[:idx])
	if key == "" {
		return "", "", false
	}
	return key, strings.TrimSpace(s[idx+1:]), true
}

func fmStripComment(s string) string {
	if i := strings.Index(s, " #"); i >= 0 {
		return strings.TrimSpace(s[:i])
	}
	return s
}

func fmUnquote(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
		inner := s[1 : len(s)-1]
		inner = strings.ReplaceAll(inner, `\"`, `"`)
		inner = strings.ReplaceAll(inner, `\\`, `\`)
		return inner
	}
	if len(s) >= 2 && s[0] == '\'' && s[len(s)-1] == '\'' {
		return strings.ReplaceAll(s[1:len(s)-1], `''`, `'`)
	}
	return fmStripComment(s)
}

func fmSplitInlineList(s string) []string {
	inner := strings.TrimSpace(s[1 : len(s)-1])
	if inner == "" {
		return nil
	}
	var out []string
	var cur strings.Builder
	var quote rune
	escaped := false
	for _, r := range inner {
		if escaped {
			cur.WriteRune(r)
			escaped = false
			continue
		}
		if r == '\\' && quote == '"' {
			cur.WriteRune(r)
			escaped = true
			continue
		}
		if quote != 0 {
			cur.WriteRune(r)
			if r == quote {
				quote = 0
			}
			continue
		}
		if r == '"' || r == '\'' {
			quote = r
			cur.WriteRune(r)
			continue
		}
		if r == ',' {
			out = append(out, fmUnquote(cur.String()))
			cur.Reset()
			continue
		}
		cur.WriteRune(r)
	}
	out = append(out, fmUnquote(cur.String()))
	return out
}

func fmIsListItem(trimmed string) bool {
	return trimmed == "-" || strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "-\t")
}

func parseFrontmatter(lines []string) []fmEntry {
	var entries []fmEntry
	i := 0
	for i < len(lines) {
		raw := strings.TrimSuffix(lines[i], "\r")
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			i++
			continue
		}
		key, val, isKV := fmParseKeyValue(strings.TrimSpace(raw))
		if fmIndent(raw) > 3 || !isKV {
			// Continuation of the previous plain scalar (folded).
			if len(entries) > 0 {
				last := &entries[len(entries)-1]
				if last.kind == fmScalar && last.scalar != "" {
					last.scalar += " " + fmStripComment(trimmed)
				}
			}
			i++
			continue
		}

		entry := fmEntry{key: key, kind: fmScalar}
		i++

		if val == "|" || val == ">" || val == "|-" || val == ">-" || val == "|+" || val == ">+" {
			folded := strings.HasPrefix(val, ">")
			var parts []string
			blockIndent := -1
			for i < len(lines) {
				lraw := strings.TrimSuffix(lines[i], "\r")
				lt := strings.TrimSpace(lraw)
				if lt == "" {
					parts = append(parts, "")
					i++
					continue
				}
				ind := fmIndent(lraw)
				if blockIndent < 0 {
					blockIndent = ind
				}
				if ind < blockIndent {
					break
				}
				text := lraw
				if len(text) > blockIndent {
					text = text[blockIndent:]
				}
				parts = append(parts, strings.TrimRight(text, " \t"))
				i++
			}
			for len(parts) > 0 && parts[len(parts)-1] == "" {
				parts = parts[:len(parts)-1]
			}
			if folded {
				entry.scalar = strings.Join(nonEmpty(parts), " ")
			} else {
				entry.scalar = strings.Join(parts, "\n")
			}
			entries = append(entries, entry)
			continue
		}

		if strings.HasPrefix(val, "[") && strings.HasSuffix(val, "]") {
			entry.kind = fmList
			for _, item := range fmSplitInlineList(val) {
				entry.items = append(entry.items, fmItem{text: item})
			}
			entries = append(entries, entry)
			continue
		}

		if val != "" {
			entry.scalar = fmUnquote(val)
			entries = append(entries, entry)
			continue
		}

		// Empty value: look ahead for an indented list or nested map.
		j := i
		for j < len(lines) {
			t := strings.TrimSpace(strings.TrimSuffix(lines[j], "\r"))
			if t == "" || strings.HasPrefix(t, "#") {
				j++
				continue
			}
			break
		}
		if j >= len(lines) || fmIndent(strings.TrimSuffix(lines[j], "\r")) == 0 {
			entries = append(entries, entry)
			continue
		}
		firstTrimmed := strings.TrimSpace(strings.TrimSuffix(lines[j], "\r"))
		if fmIsListItem(firstTrimmed) {
			entry.kind = fmList
			itemIndent := fmIndent(strings.TrimSuffix(lines[j], "\r"))
			for i < len(lines) {
				lraw := strings.TrimSuffix(lines[i], "\r")
				lt := strings.TrimSpace(lraw)
				if lt == "" || strings.HasPrefix(lt, "#") {
					i++
					continue
				}
				ind := fmIndent(lraw)
				if ind <= 0 {
					break
				}
				if ind == itemIndent && fmIsListItem(lt) {
					content := strings.TrimSpace(strings.TrimPrefix(lt, "-"))
					entry.items = append(entry.items, fmItem{})
					item := &entry.items[len(entry.items)-1]
					if k, v, okv := fmParseKeyValue(content); okv {
						item.pairs = append(item.pairs, fmPair{key: k, value: fmUnquote(v)})
					} else {
						item.text = fmUnquote(content)
					}
					i++
					continue
				}
				if ind == itemIndent {
					break
				}
				// Deeper-indented lines belong to the current item.
				if len(entry.items) == 0 {
					i++
					continue
				}
				item := &entry.items[len(entry.items)-1]
				if k, v, okv := fmParseKeyValue(lt); okv && len(item.pairs) > 0 {
					item.pairs = append(item.pairs, fmPair{key: k, value: fmUnquote(v)})
				} else if len(item.pairs) > 0 {
					last := &item.pairs[len(item.pairs)-1]
					last.value = strings.TrimSpace(last.value + " " + fmStripComment(lt))
				} else {
					item.text = strings.TrimSpace(item.text + " " + fmStripComment(lt))
				}
				i++
			}
			entries = append(entries, entry)
			continue
		}
		if _, _, isMap := fmParseKeyValue(firstTrimmed); isMap {
			entry.kind = fmMap
			for i < len(lines) {
				lraw := strings.TrimSuffix(lines[i], "\r")
				lt := strings.TrimSpace(lraw)
				if lt == "" || strings.HasPrefix(lt, "#") {
					i++
					continue
				}
				if fmIndent(lraw) == 0 {
					break
				}
				if k, v, okv := fmParseKeyValue(lt); okv {
					entry.pairs = append(entry.pairs, fmPair{key: k, value: fmUnquote(v)})
				} else if len(entry.pairs) > 0 {
					last := &entry.pairs[len(entry.pairs)-1]
					last.value = strings.TrimSpace(last.value + " " + fmStripComment(lt))
				}
				i++
			}
			entries = append(entries, entry)
			continue
		}
		entries = append(entries, entry)
	}
	return entries
}

func nonEmpty(parts []string) []string {
	out := parts[:0]
	for _, p := range parts {
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

func fmIsTagKey(key string) bool {
	switch strings.ToLower(strings.TrimSpace(key)) {
	case "tag", "tags", "keyword", "keywords":
		return true
	}
	return false
}

func fmItemText(item fmItem) string {
	if len(item.pairs) > 0 {
		var vals []string
		for _, p := range item.pairs {
			if p.value != "" {
				vals = append(vals, p.value)
			}
		}
		if len(vals) > 0 {
			return strings.Join(vals, " · ")
		}
		var keys []string
		for _, p := range item.pairs {
			keys = append(keys, p.key)
		}
		return strings.Join(keys, " · ")
	}
	return item.text
}

func renderFrontmatterCard(entries []fmEntry) string {
	if len(entries) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString(`<aside class="md-frontmatter" aria-label="Document metadata">`)
	b.WriteString(`<div class="md-frontmatter-head"><span class="md-frontmatter-badge">YAML</span>`)
	label := fmt.Sprintf("%d fields", len(entries))
	if len(entries) == 1 {
		label = "1 field"
	}
	b.WriteString(`<span class="md-frontmatter-count">` + escapeAttr(label) + `</span></div>`)
	b.WriteString(`<dl class="md-frontmatter-list">`)
	for _, e := range entries {
		b.WriteString(`<div class="md-frontmatter-row"><dt>` + escapeAttr(e.key) + `</dt><dd>`)
		switch e.kind {
		case fmList:
			b.WriteString(`<span class="md-frontmatter-chips">`)
			for _, item := range e.items {
				text := fmItemText(item)
				if fmIsTagKey(e.key) {
					b.WriteString(`<a class="tag" data-tag="` + escapeAttr(text) + `" href="#">` + escapeAttr(text) + `</a>`)
				} else {
					b.WriteString(`<span class="md-frontmatter-chip">` + escapeAttr(text) + `</span>`)
				}
			}
			b.WriteString(`</span>`)
		case fmMap:
			b.WriteString(`<dl class="md-frontmatter-sub">`)
			for _, p := range e.pairs {
				b.WriteString(`<div class="md-frontmatter-row"><dt>` + escapeAttr(p.key) + `</dt><dd>`)
				if p.value == "" {
					b.WriteString(`<span class="md-frontmatter-empty">—</span>`)
				} else {
					b.WriteString(escapeAttr(p.value))
				}
				b.WriteString(`</dd></div>`)
			}
			b.WriteString(`</dl>`)
		default:
			if e.scalar == "" {
				b.WriteString(`<span class="md-frontmatter-empty">—</span>`)
			} else if fmIsTagKey(e.key) {
				b.WriteString(`<a class="tag" data-tag="` + escapeAttr(e.scalar) + `" href="#">` + escapeAttr(e.scalar) + `</a>`)
			} else {
				b.WriteString(escapeAttr(e.scalar))
			}
		}
		b.WriteString(`</dd></div>`)
	}
	b.WriteString(`</dl></aside>`)
	return b.String()
}
