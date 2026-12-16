package markdown

import (
	"bytes"
	"html"
	"strings"
	"unicode/utf8"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
)

// renderer is immutable after construction and safe for concurrent Convert calls.
var renderer = goldmark.New(goldmark.WithExtensions(extension.GFM, extension.Footnote, extension.Typographer))

func Render(content string) (string, error) {
	if len(content) > 5*1024*1024 {
		return "", errTooLarge()
	}
	card := ""
	body := content
	if entries, rest, found := splitFrontmatter(content); found {
		card = renderFrontmatterCard(entries)
		body = rest
	}
	var buf bytes.Buffer
	if err := renderer.Convert([]byte(body), &buf); err != nil {
		return "", err
	}
	return card + SanitizeLinks(LinkifyHTML(buf.String())), nil
}

// hasPrefixFold reports whether s starts with ASCII prefix, ignoring ASCII case,
// without allocating a lowercase copy of s.
func hasPrefixFold(s, prefix string) bool {
	if len(s) < len(prefix) {
		return false
	}
	for i := 0; i < len(prefix); i++ {
		a, b := s[i], prefix[i]
		if a >= 'A' && a <= 'Z' {
			a += 'a' - 'A'
		}
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		if a != b {
			return false
		}
	}
	return true
}

func errTooLarge() error { return &limitErr{} }

type limitErr struct{}

func (e *limitErr) Error() string { return "Document exceeds the 5 MiB preview limit" }

func escapeAttr(s string) string {
	return html.EscapeString(s)
}

// SanitizeLinks strips dangerous javascript:/vbscript:/data:text/html URLs from href/src attributes.
func SanitizeLinks(htmlStr string) string {
	var out strings.Builder
	out.Grow(len(htmlStr))
	i := 0
	for i < len(htmlStr) {
		if htmlStr[i] == '<' {
			if end := strings.IndexByte(htmlStr[i:], '>'); end >= 0 {
				tag := htmlStr[i : i+end+1]
				out.WriteString(sanitizeTagAttrs(tag))
				i += end + 1
				continue
			}
		}
		r, size := utf8.DecodeRuneInString(htmlStr[i:])
		if size == 0 {
			break
		}
		out.WriteRune(r)
		i += size
	}
	return out.String()
}

func sanitizeTagAttrs(tag string) string {
	lower := strings.ToLower(tag)
	for _, attr := range []string{`href="`, `src="`} {
		idx := strings.Index(lower, attr)
		if idx < 0 {
			continue
		}
		start := idx + len(attr)
		end := strings.IndexByte(tag[start:], '"')
		if end < 0 {
			continue
		}
		val := strings.TrimSpace(strings.ToLower(tag[start : start+end]))
		if strings.HasPrefix(val, "javascript:") || strings.HasPrefix(val, "vbscript:") || strings.HasPrefix(val, "data:text/html") {
			tag = tag[:start] + "#" + tag[start+end:]
			lower = strings.ToLower(tag)
		}
	}
	return tag
}

// LinkifyHTML: [[target|alias]], ![[embed]], #tag — skip <pre>/<code>/<a>.
func LinkifyHTML(htmlStr string) string {
	var out strings.Builder
	out.Grow(len(htmlStr))
	i := 0
	var skipTag string
	for i < len(htmlStr) {
		if skipTag == "" && htmlStr[i] == '<' {
			if end := strings.IndexByte(htmlStr[i:], '>'); end >= 0 {
				tag := htmlStr[i : i+end+1]
				lower := strings.ToLower(tag)
				if strings.HasPrefix(lower, "<pre") {
					skipTag = "pre"
				} else if strings.HasPrefix(lower, "<code") {
					skipTag = "code"
				} else if strings.HasPrefix(lower, "<a ") || strings.HasPrefix(lower, "<a>") {
					skipTag = "a"
				}
				out.WriteString(tag)
				i += end + 1
				continue
			}
		}
		if skipTag != "" {
			closeTag := "</" + skipTag
			if hasPrefixFold(htmlStr[i:], closeTag) {
				if end := strings.IndexByte(htmlStr[i:], '>'); end >= 0 {
					out.WriteString(htmlStr[i : i+end+1])
					i += end + 1
					skipTag = ""
					continue
				}
			}
			_, size := utf8.DecodeRuneInString(htmlStr[i:])
			if size == 0 {
				size = 1
			}
			out.WriteString(htmlStr[i : i+size])
			i += size
			continue
		}
		rest := htmlStr[i:]
		embed := false
		open := 0
		if strings.HasPrefix(rest, "![[") {
			embed = true
			open = 3
		} else if strings.HasPrefix(rest, "[[") {
			open = 2
		} else {
			if htmlStr[i] == '#' && (i == 0 || !(isAlnum(htmlStr[i-1]) || htmlStr[i-1] == '_' || htmlStr[i-1] == '&')) {
				j := i + 1
				for j < len(htmlStr) {
					ch, size := utf8.DecodeRuneInString(htmlStr[j:])
					if size == 0 || !(ch == '_' || ch == '-' || ch == '/' || (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch > 127) {
						break
					}
					j += size
				}
				if j > i+1 {
					tag := htmlStr[i+1 : j]
					out.WriteString(`<a class="tag" data-tag="` + escapeAttr(tag) + `">#` + escapeAttr(tag) + `</a>`)
					i = j
					continue
				}
			}
			_, size := utf8.DecodeRuneInString(htmlStr[i:])
			if size == 0 {
				size = 1
			}
			out.WriteString(htmlStr[i : i+size])
			i += size
			continue
		}
		if close := strings.Index(rest[open:], "]]"); close >= 0 {
			inner := rest[open : open+close]
			targetPart := inner
			alias := inner
			if p := strings.Index(inner, "|"); p >= 0 {
				targetPart = inner[:p]
				alias = inner[p+1:]
			} else {
				alias = inner
			}
			target := targetPart
			if p := strings.Index(targetPart, "#"); p >= 0 {
				target = strings.TrimSpace(targetPart[:p])
			} else {
				target = strings.TrimSpace(targetPart)
			}
			if target != "" {
				cls := "wl"
				if embed {
					cls = "wl wl-embed"
				}
				emb := "0"
				if embed {
					emb = "1"
				}
				out.WriteString(`<a class="` + cls + `" data-target="` + escapeAttr(target) + `" data-embed="` + emb + `" href="#">` + escapeAttr(strings.TrimSpace(alias)) + `</a>`)
				i += open + close + 2
				continue
			}
		}
		out.WriteString(rest[:open])
		i += open
	}
	return out.String()
}

func isAlnum(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}
