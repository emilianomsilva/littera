package bib

// Minimal BibTeX parser: balanced-brace/quote aware, @string expansion,
// @comment/@preamble skipped. Field names are lower-cased; values keep
// inner braces (LaTeX) but lose the outermost pair.

import (
	"strings"
	"unicode/utf8"
)

type Entry struct {
	Key    string            `json:"key"`
	Type   string            `json:"type"`
	Fields map[string]string `json:"fields"`
}

type parser struct {
	s string
	i int
	n int
}

func (p *parser) skipSpaceAndComments() {
	for p.i < p.n {
		c := p.s[p.i]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			p.i++
			continue
		}
		if c == '%' {
			for p.i < p.n && p.s[p.i] != '\n' {
				p.i++
			}
			continue
		}
		break
	}
}

func (p *parser) readBareWord() string {
	start := p.i
	for p.i < p.n {
		c := p.s[p.i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-' || c == ':' || c == '.' || c == '/' {
			p.i++
			continue
		}
		break
	}
	return p.s[start:p.i]
}

// readValue reads one value part: {...} with nesting, "..." with escapes, or a bare token.
func (p *parser) readValue() (string, bool) {
	p.skipSpaceAndComments()
	if p.i >= p.n {
		return "", false
	}
	if p.s[p.i] == '{' {
		depth := 0
		start := p.i
		for p.i < p.n {
			c := p.s[p.i]
			if c == '{' {
				depth++
			} else if c == '}' {
				depth--
				if depth == 0 {
					p.i++
					inner := p.s[start+1 : p.i-1]
					return inner, true
				}
			}
			_, size := utf8.DecodeRuneInString(p.s[p.i:])
			if size == 0 {
				break
			}
			p.i += size
		}
		return "", false
	}
	if p.s[p.i] == '"' {
		p.i++
		var out strings.Builder
		for p.i < p.n {
			c := p.s[p.i]
			if c == '"' {
				p.i++
				return out.String(), true
			}
			if c == '\\' && p.i+1 < p.n {
				out.WriteByte(c)
				out.WriteByte(p.s[p.i+1])
				p.i += 2
				continue
			}
			_, size := utf8.DecodeRuneInString(p.s[p.i:])
			if size == 0 {
				break
			}
			out.WriteString(p.s[p.i : p.i+size])
			p.i += size
		}
		return "", false
	}
	w := p.readBareWord()
	if w == "" {
		return "", false
	}
	return w, true
}

func cleanValue(v string) string {
	v = strings.TrimSpace(v)
	// collapse whitespace runs (keep single spaces)
	fields := strings.Fields(v)
	return strings.Join(fields, " ")
}

// Parse parses BibTeX source into entries. Malformed entries are skipped,
// well-formed ones are preserved.
func Parse(src string) []Entry {
	p := &parser{s: src, i: 0, n: len(src)}
	macros := map[string]string{}
	var out []Entry
	for {
		p.skipSpaceAndComments()
		if p.i >= p.n {
			break
		}
		if p.s[p.i] != '@' {
			p.i++
			continue
		}
		p.i++
		p.skipSpaceAndComments()
		kind := strings.ToLower(p.readBareWord())
		p.skipSpaceAndComments()
		if p.i >= p.n || (p.s[p.i] != '{' && p.s[p.i] != '(') {
			continue
		}
		open := p.s[p.i]
		close := byte('}')
		if open == '(' {
			close = ')'
		}
		_ = close
		p.i++
		if kind == "comment" || kind == "preamble" {
			depth := 1
			for p.i < p.n && depth > 0 {
				if p.s[p.i] == open {
					depth++
				} else if p.s[p.i] == close {
					depth--
				}
				p.i++
			}
			continue
		}
		if kind == "string" {
			// @string{name = value}
			p.skipSpaceAndComments()
			name := strings.ToLower(p.readBareWord())
			p.skipSpaceAndComments()
			if p.i < p.n && p.s[p.i] == '=' {
				p.i++
				if v, ok := p.readValue(); ok && name != "" {
					macros[name] = cleanValue(v)
				}
			}
			for p.i < p.n && p.s[p.i] != close {
				p.i++
			}
			if p.i < p.n {
				p.i++
			}
			continue
		}
		// regular entry: key first
		p.skipSpaceAndComments()
		keyStart := p.i
		for p.i < p.n && p.s[p.i] != ',' && p.s[p.i] != close && p.s[p.i] != '\n' {
			p.i++
		}
		key := strings.TrimSpace(p.s[keyStart:p.i])
		if p.i < p.n && p.s[p.i] == ',' {
			p.i++
		}
		if key == "" {
			for p.i < p.n && p.s[p.i] != close {
				p.i++
			}
			if p.i < p.n {
				p.i++
			}
			continue
		}
		fields := map[string]string{}
		for {
			p.skipSpaceAndComments()
			if p.i >= p.n {
				break
			}
			if p.s[p.i] == close {
				p.i++
				break
			}
			name := strings.ToLower(p.readBareWord())
			p.skipSpaceAndComments()
			if name == "" || p.i >= p.n || p.s[p.i] != '=' {
				// skip to next comma or close
				for p.i < p.n && p.s[p.i] != ',' && p.s[p.i] != close {
					p.i++
				}
				if p.i < p.n && p.s[p.i] == ',' {
					p.i++
				}
				continue
			}
			p.i++ // =
			// value with # concatenation
			var parts []string
			for {
				v, ok := p.readValue()
				if !ok {
					break
				}
				lv := strings.ToLower(strings.TrimSpace(v))
				if m, isMacro := macros[lv]; isMacro && !strings.Contains(v, " ") && !strings.Contains(v, "{") {
					parts = append(parts, m)
				} else {
					parts = append(parts, v)
				}
				p.skipSpaceAndComments()
				if p.i < p.n && p.s[p.i] == '#' {
					p.i++
					continue
				}
				break
			}
			if len(parts) > 0 && name != "" {
				fields[name] = cleanValue(strings.Join(parts, ""))
			}
			p.skipSpaceAndComments()
			if p.i < p.n && p.s[p.i] == ',' {
				p.i++
			}
		}
		out = append(out, Entry{Key: key, Type: kind, Fields: fields})
	}
	return out
}
