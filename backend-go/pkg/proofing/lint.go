package proofing

// Lightweight Markdown + Typst linters (pure Go, offline).
// Rules mirror common markdownlint checks plus Zettelkasten-aware
// wikilink resolution; Typst covers style issues while the real
// compiler diagnostics keep flowing through TypstSvg.

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

const lintMaxBytes = 512 * 1024

var (
	reAtxNoSpace  = regexp.MustCompile(`^#{1,6}\S`)
	reHeading     = regexp.MustCompile(`^(#{1,6})\s+(.*?)\s*$`)
	reBareURL     = regexp.MustCompile(`https?://[^\s<>()]+`)
	reFenceOpen   = regexp.MustCompile("^\\s*(`{3,}|~{3,})")
	reWikilinkTgt = regexp.MustCompile(`\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]`)
)

func clipUTF8(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	i := maxBytes
	for i > 0 && !utf8.RuneStart(s[i]) {
		i--
	}
	return s[:i]
}

func lintLines(text string) []string {
	return strings.Split(clipUTF8(text, lintMaxBytes), "\n")
}

func colOf(line string, byteIdx int) int {
	if byteIdx < 0 {
		byteIdx = 0
	}
	if byteIdx > len(line) {
		byteIdx = len(line)
	}
	return utf8.RuneCountInString(line[:byteIdx]) + 1
}

// noteStems collects lower-cased note stems under root for wikilink checks.
func noteStems(root string) map[string]bool {
	out := map[string]bool{}
	if strings.TrimSpace(root) == "" {
		return out
	}
	visited := 0
	var stack []string
	stack = append(stack, root)
	for len(stack) > 0 && len(out) < 5000 && visited < 100000 {
		d := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		entries, err := os.ReadDir(d)
		if err != nil {
			continue
		}
		for _, e := range entries {
			visited++
			name := e.Name()
			if e.Type()&os.ModeSymlink != 0 || strings.HasPrefix(name, ".") {
				continue
			}
			lower := strings.ToLower(name)
			if lower == "node_modules" || lower == "target" || lower == "dist" || lower == ".git" {
				continue
			}
			p := filepath.Join(d, name)
			if e.IsDir() {
				stack = append(stack, p)
				continue
			}
			for _, ext := range []string{".md", ".markdown", ".mdown", ".mkdn", ".mdwn", ".mdtxt", ".mdtext", ".txt"} {
				if strings.HasSuffix(lower, ext) {
					out[strings.TrimSuffix(lower, ext)] = true
					break
				}
			}
		}
	}
	return out
}

// LintMarkdown applies MD0xx-style rules plus ZKN01 (dangling wikilinks).
// root may be "" to skip workspace-aware rules.
func LintMarkdown(root, text string) []WritingIssue {
	var out []WritingIssue
	push := func(rule string, line, col, ln int, msg string, suggs ...string) {
		if len(out) >= maxLTIssues {
			return
		}
		out = append(out, WritingIssue{Line: line, Column: col, Length: ln, Message: "[" + rule + "] " + msg, Suggestions: suggs})
	}
	lines := lintLines(text)
	inFence := false
	prevBlank := false
	prevLevel := 0
	for i, ln := range lines {
		n := i + 1
		trimmed := strings.TrimRight(ln, "\r")
		if m := reFenceOpen.FindString(trimmed); m != "" {
			fence := strings.TrimSpace(trimmed)
			c := fence[0]
			count := 0
			for count < len(fence) && fence[count] == c {
				count++
			}
			_ = count
			if !inFence {
				// MD031: fenced block should be surrounded by blank lines
				if i > 0 && strings.TrimSpace(lines[i-1]) != "" && !isFrontmatterEdge(lines, i) {
					push("MD031", n, 1, len(trimmed), "Fenced code block should be surrounded by blank lines")
				}
			} else {
				if i+1 < len(lines) && strings.TrimSpace(lines[i+1]) != "" {
					push("MD031", n, 1, len(trimmed), "Fenced code block should be surrounded by blank lines")
				}
			}
			inFence = !inFence
			prevBlank = false
			continue
		}
		if inFence {
			continue
		}
		// MD009: trailing whitespace (two trailing spaces = hard break, allowed)
		if rest := trailingWS(trimmed); rest > 0 && rest != 2 {
			push("MD009", n, colOf(trimmed, len(trimmed)-rest)+0, rest, "Trailing whitespace")
		}
		blank := strings.TrimSpace(trimmed) == ""
		// MD012: no multiple consecutive blank lines
		if blank && prevBlank {
			push("MD012", n, 1, 1, "Multiple consecutive blank lines")
			prevBlank = true
			continue
		}
		prevBlank = blank
		if blank {
			continue
		}
		// MD018: no-missing-space-atx
		if reAtxNoSpace.MatchString(strings.TrimLeft(trimmed, " \t")) && !strings.HasPrefix(strings.TrimSpace(trimmed), "#!") {
			push("MD018", n, 1, 1, "Missing space after # in ATX heading", strings.Replace(strings.TrimSpace(trimmed), "#", "# ", 1))
		}
		if m := reHeading.FindStringSubmatch(trimmed); m != nil {
			level := len(m[1])
			title := m[2]
			// MD001: heading increment
			if prevLevel > 0 && level > prevLevel+1 {
				push("MD001", n, 1, level, "Heading level should only increment by one")
			}
			prevLevel = level
			// MD026: no trailing punctuation
			if t := strings.TrimSpace(title); t != "" {
				last, _ := utf8.DecodeLastRuneInString(t)
				if strings.ContainsRune(".,;:!", last) {
					push("MD026", n, colOf(trimmed, len(trimmed)-1), 1, "Trailing punctuation in heading")
				}
			}
		}
		// MD034: bare URL
		for _, loc := range reBareURL.FindAllStringIndex(trimmed, -1) {
			before := trimmed[:loc[0]]
			if strings.HasSuffix(before, "](") || strings.HasSuffix(before, "](") {
				continue
			}
			if strings.Contains(before, "<") && !strings.Contains(before[strings.LastIndex(before, "<"):], ">") {
				continue
			}
			push("MD034", n, colOf(trimmed, loc[0]), loc[1]-loc[0], "Bare URL used", "<"+trimmed[loc[0]:loc[1]]+">")
			break
		}
	}
	// MD040 second pass: detect unclosed/untagged fences is covered; check language tag
	inF := false
	for i, ln := range lines {
		trimmed := strings.TrimRight(ln, "\r")
		if reFenceOpen.MatchString(trimmed) {
			if !inF {
				rest := strings.TrimSpace(strings.TrimLeft(trimmed, " \t"))
				// strip fence chars
				c := rest[0]
				j := 0
				for j < len(rest) && rest[j] == c {
					j++
				}
				if strings.TrimSpace(rest[j:]) == "" {
					push("MD040", i+1, 1, len(trimmed), "Fenced code block should have a language")
				}
			}
			inF = !inF
		}
	}
	// MD047: file should end with a single newline
	if len(lines) > 1 {
		last := lines[len(lines)-1]
		if strings.TrimSpace(last) != "" {
			push("MD047", len(lines), colOf(last, len(last)), 1, "File should end with a single newline")
		}
	}
	// ZKN01: dangling wikilinks
	if strings.TrimSpace(root) != "" {
		stems := noteStems(root)
		if len(stems) > 0 {
			inF := false
			for i, ln := range lines {
				trimmed := strings.TrimRight(ln, "\r")
				tr := strings.TrimSpace(trimmed)
				if strings.HasPrefix(tr, "```") || strings.HasPrefix(tr, "~~~") {
					inF = !inF
					continue
				}
				if inF {
					continue
				}
				for _, m := range reWikilinkTgt.FindAllStringSubmatchIndex(trimmed, -1) {
					target := strings.ToLower(strings.TrimSpace(trimmed[m[2]:m[3]]))
					if target == "" || stems[target] {
						continue
					}
					push("ZKN01", i+1, colOf(trimmed, m[0]), m[1]-m[0], "Wikilink target not found: [["+target+"]]")
				}
			}
		}
	}
	if out == nil {
		out = []WritingIssue{}
	}
	return out
}

func isFrontmatterEdge(lines []string, i int) bool {
	if i <= 1 {
		return true
	}
	// inside a leading --- block
	if strings.TrimSpace(lines[0]) == "---" {
		for j := 1; j < i; j++ {
			if strings.TrimSpace(lines[j]) == "---" || strings.TrimSpace(lines[j]) == "..." {
				return false
			}
		}
		return true
	}
	return false
}

func trailingWS(s string) int {
	n := 0
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == ' ' || s[i] == '\t' {
			n++
		} else {
			break
		}
	}
	return n
}

// LintTypst applies lightweight style checks; compiler diagnostics keep
// flowing through TypstSvg separately.
func LintTypst(text string) []WritingIssue {
	var out []WritingIssue
	push := func(rule string, line, col, ln int, msg string) {
		if len(out) >= maxLTIssues {
			return
		}
		out = append(out, WritingIssue{Line: line, Column: col, Length: ln, Message: "[" + rule + "] " + msg})
	}
	lines := lintLines(text)
	prevBlank := false
	inBlock := 0
	for i, ln := range lines {
		n := i + 1
		trimmed := strings.TrimRight(ln, "\r")
		code := stripTypstComment(trimmed, &inBlock)
		if rest := trailingWS(trimmed); rest > 0 && rest != 2 {
			push("TYP001", n, colOf(trimmed, len(trimmed)-rest), rest, "Trailing whitespace")
		}
		blank := strings.TrimSpace(code) == ""
		if blank && prevBlank {
			push("TYP002", n, 1, 1, "Multiple consecutive blank lines")
			prevBlank = true
			continue
		}
		prevBlank = blank
		if blank {
			continue
		}
		up := strings.ToUpper(trimmed)
		if idx := strings.Index(up, "TODO"); idx >= 0 {
			push("TYP003", n, colOf(trimmed, idx), 4, "TODO marker")
		} else if idx := strings.Index(up, "FIXME"); idx >= 0 {
			push("TYP003", n, colOf(trimmed, idx), 5, "FIXME marker")
		}
	}
	if out == nil {
		out = []WritingIssue{}
	}
	return out
}

func stripTypstComment(line string, inBlock *int) string {
	var out strings.Builder
	i := 0
	inStr := false
	for i < len(line) {
		c := line[i]
		if inStr {
			out.WriteByte(c)
			if c == '\\' && i+1 < len(line) {
				out.WriteByte(line[i+1])
				i += 2
				continue
			}
			if c == '"' {
				inStr = false
			}
			i++
			continue
		}
		if *inBlock > 0 {
			if c == '*' && i+1 < len(line) && line[i+1] == '/' {
				*inBlock--
				i += 2
				continue
			}
			if c == '/' && i+1 < len(line) && line[i+1] == '*' {
				*inBlock++
				i += 2
				continue
			}
			i++
			continue
		}
		if c == '"' {
			inStr = true
			out.WriteByte(c)
			i++
			continue
		}
		if c == '/' && i+1 < len(line) && line[i+1] == '/' {
			break
		}
		if c == '/' && i+1 < len(line) && line[i+1] == '*' {
			*inBlock++
			i += 2
			continue
		}
		out.WriteByte(c)
		i++
	}
	return out.String()
}
