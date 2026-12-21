package search

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"littera-go/pkg/apperr"
	"littera-go/pkg/paths"
)

type SearchMatch struct {
	Path       string `json:"path"`
	Name       string `json:"name"`
	LineNumber int    `json:"lineNumber"`
	LineText   string `json:"lineText"`
	CharStart  int    `json:"charStart"`
	CharLen    int    `json:"charLen"`
}

type SearchResponse struct {
	Matches       []SearchMatch `json:"matches"`
	FilesSearched int           `json:"filesSearched"`
	Truncated     bool          `json:"truncated"`
	ElapsedMs     int64         `json:"elapsedMs"`
}

type FileListEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type FileListResponse struct {
	Files     []FileListEntry `json:"files"`
	Truncated bool            `json:"truncated"`
}

var ignored = map[string]bool{".git": true, "node_modules": true, "target": true, "dist": true}

func isIgnored(name string) bool { return strings.HasPrefix(name, ".") || ignored[name] }

func frontmatterBlock(text string) *string {
	lines := strings.SplitAfter(text, "\n")
	if len(lines) == 0 || strings.TrimRight(lines[0], "\r\n") != "---" {
		return nil
	}
	end := len(lines[0])
	for _, ln := range lines[1:] {
		end += len(ln)
		if t := strings.TrimRight(ln, "\r\n"); t == "---" || t == "..." {
			s := text[:end]
			return &s
		}
	}
	return nil
}

func isWordChar(c rune) bool {
	return c == '_' || c == '-' || (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c > 127
}

type TagCount struct {
	Tag   string `json:"tag"`
	Count int    `json:"count"`
}

// ExtractTags collects #tags across workspace notes (bounded, skips code fences).
func ExtractTags(root string) []TagCount {
	var files []string
	stack := []string{root}
	visited := 0
walk:
	for len(stack) > 0 {
		dir := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			visited++
			if visited > 100000 || len(files) >= 10000 {
				break walk
			}
			name := e.Name()
			if e.Type()&os.ModeSymlink != 0 || isIgnored(name) || strings.HasPrefix(name, ".") {
				continue
			}
			p := filepath.Join(dir, name)
			info, err := e.Info()
			if err != nil {
				continue
			}
			if info.IsDir() {
				stack = append(stack, p)
				continue
			}
			if (!paths.IsNotePath(p) && !paths.IsTypstPath(p)) || info.Size() > 5*1024*1024 {
				continue
			}
			files = append(files, p)
		}
	}
	return ExtractTagsFromFiles(files)
}

// ExtractTagsFromFiles parses an already-collected list of note paths.
func ExtractTagsFromFiles(files []string) []TagCount {
	counts := map[string]int{}
	for _, p := range files {
		data, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		seenInFile := map[string]bool{}
		inFence := false
		for _, line := range strings.Split(string(data), "\n") {
			tr := strings.TrimSpace(line)
			if strings.HasPrefix(tr, "```") || strings.HasPrefix(tr, "~~~") {
				inFence = !inFence
				continue
			}
			if inFence {
				continue
			}
			for i := 0; i < len(line); i++ {
				if line[i] != '#' {
					continue
				}
				if i > 0 && isWordChar(rune(line[i-1])) {
					continue
				}
				j := i + 1
				for j < len(line) {
					r, sz := utf8.DecodeRuneInString(line[j:])
					if sz == 0 || !(isWordChar(r) || r == '/') {
						break
					}
					j += sz
				}
				if j > i+1 {
					tag := "#" + strings.ToLower(line[i+1:j])
					// skip hex color literals like #fff or #123456 or pure numbers
					isNum := true
					for _, c := range tag[1:] {
						if c < '0' || c > '9' {
							isNum = false
							break
						}
					}
					if !isNum && !seenInFile[tag] {
						seenInFile[tag] = true
						counts[tag]++
					}
				}
				i = j - 1
			}
		}
	}
	out := make([]TagCount, 0, len(counts))
	for t, c := range counts {
		out = append(out, TagCount{Tag: t, Count: c})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Tag < out[j].Tag
	})
	return out
}

func FileHasTag(text, tag string) bool {
	t := strings.Trim(strings.TrimSpace(tag), "#")
	t = strings.TrimPrefix(t, "#")
	if t == "" {
		return true
	}
	lower := strings.ToLower(text)
	needle := strings.ToLower("#" + t)
	rest := lower
	for {
		idx := strings.Index(rest, needle)
		if idx < 0 {
			break
		}
		afterIdx := idx + len(needle)
		if afterIdx >= len(rest) {
			return true
		}
		r, size := utf8.DecodeRuneInString(rest[afterIdx:])
		if size == 0 || !isWordChar(r) {
			return true
		}
		rest = rest[idx+1:]
	}
	if block := frontmatterBlock(text); block != nil {
		target := strings.ToLower(t)
		inTags := false
		for _, ln := range strings.Split(*block, "\n") {
			tr := strings.TrimSpace(ln)
			low := strings.ToLower(tr)
			if strings.HasPrefix(low, "tags:") || strings.HasPrefix(low, "tag:") {
				inTags = true
				val := strings.TrimSpace(tr[strings.Index(tr, ":")+1:])
				for _, w := range strings.FieldsFunc(strings.ToLower(val), func(c rune) bool { return !isWordChar(c) }) {
					if w == target {
						return true
					}
				}
				continue
			}
			if inTags {
				if strings.HasPrefix(tr, "-") {
					for _, w := range strings.FieldsFunc(strings.ToLower(tr[1:]), func(c rune) bool { return !isWordChar(c) }) {
						if w == target {
							return true
						}
					}
				} else if tr != "" && !strings.HasPrefix(tr, "#") {
					inTags = false
				}
			}
		}
	}
	return false
}

type CancelFlag struct{ v atomic.Bool }

func (c *CancelFlag) Cancel()     { c.v.Store(true) }
func (c *CancelFlag) IsSet() bool { return c.v.Load() }

func Search(root, query string, caseSensitive bool, pattern *regexp.Regexp, dirFilter, tagFilter string, cancel *CancelFlag) SearchResponse {
	start := time.Now()
	res := SearchResponse{Matches: []SearchMatch{}, Truncated: false}
	q := query
	if !caseSensitive && pattern == nil {
		q = strings.ToLower(query)
	}
	tag := strings.Trim(strings.TrimSpace(tagFilter), "#")
	if q == "" && tag == "" {
		return res
	}
	// Plain-text queries support phrases ("..."), AND (spaces),
	// OR (|) and exclusion (-term). Regex mode bypasses the parser.
	pq := parseQuery(query, caseSensitive)
	var stack []string
	stack = append(stack, root)
	visited := 0
walk:
	for len(stack) > 0 {
		dir := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if cancel != nil && cancel.IsSet() {
				break walk
			}
			visited++
			if visited > 100000 || res.FilesSearched >= 10000 {
				res.Truncated = true
				break walk
			}
			name := e.Name()
			p := filepath.Join(dir, name)
			if e.Type()&os.ModeSymlink != 0 || isIgnored(name) {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			if info.IsDir() {
				stack = append(stack, p)
				continue
			}
			if dirFilter != "" {
				rel, relErr := filepath.Rel(root, p)
				if relErr != nil || !strings.Contains(filepath.ToSlash(rel), dirFilter) {
					continue
				}
			}
			if !paths.IsNotePath(p) && !paths.IsTypstPath(p) && !isBibLike(p) {
				continue
			}
			if info.Size() > 5*1024*1024 {
				continue
			}
			data, err := os.ReadFile(p)
			if err != nil {
				continue
			}
			text := string(data)
			if tag != "" && !FileHasTag(text, tag) {
				continue
			}
			res.FilesSearched++
			if q == "" {
				firstLine := ""
				if nl := strings.IndexByte(text, '\n'); nl >= 0 {
					firstLine = text[:nl]
				} else {
					firstLine = text
				}
				res.Matches = append(res.Matches, SearchMatch{
					Path: p, Name: name, LineNumber: 1, LineText: firstLine, CharStart: 0, CharLen: 0,
				})
				if len(res.Matches) >= 1000 {
					res.Truncated = true
					break walk
				}
				continue
			}
			for n, line := range strings.Split(text, "\n") {
				if cancel != nil && cancel.IsSet() {
					break walk
				}
				var found bool
				var idx, ln int
				if pattern != nil {
					loc := pattern.FindStringIndex(line)
					if loc != nil {
						found = true
						idx = utf8.RuneCountInString(line[:loc[0]])
						ln = utf8.RuneCountInString(line[loc[0]:loc[1]])
					}
				} else {
					hay := line
					if !caseSensitive {
						hay = strings.ToLower(line)
					}
					if f, i, l := pq.matchLine(hay); f {
						found = true
						if i <= len(hay) && i+l <= len(hay) {
							idx = utf8.RuneCountInString(hay[:i])
							ln = utf8.RuneCountInString(hay[i : i+l])
						} else {
							idx, ln = i, l
						}
					}
				}
				if found {
					lt := []rune(line)
					if len(lt) > 1000 {
						lt = lt[:1000]
					}
					res.Matches = append(res.Matches, SearchMatch{
						Path: p, Name: name, LineNumber: n + 1,
						LineText: string(lt), CharStart: idx, CharLen: ln,
					})
					if len(res.Matches) >= 1000 {
						res.Truncated = true
						break walk
					}
				}
			}
		}
	}
	res.ElapsedMs = time.Since(start).Milliseconds()
	return res
}

func isBibLike(p string) bool {
	l := strings.ToLower(p)
	return strings.HasSuffix(l, ".bib") || strings.HasSuffix(l, ".yml") || strings.HasSuffix(l, ".yaml") || strings.HasSuffix(l, ".json")
}

func ListMarkdownFiles(root string) FileListResponse {
	res, _ := ScanWorkspaceFiles(root)
	return res
}

// ScanWorkspaceFiles walks a workspace once and returns both the UI file list
// and the note paths used by tag extraction. This avoids separate recursive
// scans when both lists/tags are requested together.
func ScanWorkspaceFiles(root string) (FileListResponse, []string) {
	res := FileListResponse{Files: []FileListEntry{}}
	var notePaths []string
	var stack []string
	stack = append(stack, root)
	visited := 0
walk:
	for len(stack) > 0 {
		dir := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			visited++
			if visited > 100000 || len(res.Files) >= 5000 {
				res.Truncated = true
				break walk
			}
			name := e.Name()
			p := filepath.Join(dir, name)
			if e.Type()&os.ModeSymlink != 0 || isIgnored(name) {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			if info.IsDir() {
				stack = append(stack, p)
				continue
			}
			if !paths.IsNotePath(p) && !paths.IsTypstPath(p) && !isBibLike(p) {
				continue
			}
			res.Files = append(res.Files, FileListEntry{Name: name, Path: p})
			if (paths.IsNotePath(p) || paths.IsTypstPath(p)) && info.Size() <= 5*1024*1024 {
				notePaths = append(notePaths, p)
			}
		}
	}
	sort.Slice(res.Files, func(i, j int) bool { return res.Files[i].Path < res.Files[j].Path })
	return res, notePaths
}

func noteStem(fileName string) string {
	l := strings.ToLower(fileName)
	for _, ext := range []string{".markdown", ".mdown", ".mkdn", ".mdwn", ".md", ".txt"} {
		if strings.HasSuffix(l, ext) {
			return fileName[:len(fileName)-len(ext)]
		}
	}
	return fileName
}

func RewriteWikilinks(content, oldFull, oldStem, newFull, newStem string) (string, int) {
	var out strings.Builder
	out.Grow(len(content))
	count := 0
	i := 0
	for i < len(content) {
		rest := content[i:]
		bang := strings.HasPrefix(rest, "![[")
		plain := strings.HasPrefix(rest, "[[")
		if !bang && !plain {
			r, size := utf8.DecodeRuneInString(rest)
			if size == 0 {
				break
			}
			out.WriteRune(r)
			i += size
			continue
		}
		openLen := 2
		if bang {
			openLen = 3
		}
		closeIdx := strings.Index(rest[openLen:], "]]")
		if closeIdx < 0 {
			out.WriteString(rest)
			break
		}
		inner := rest[openLen : openLen+closeIdx]
		targetPart := inner
		suffix := ""
		if p := strings.Index(inner, "|"); p >= 0 {
			targetPart = inner[:p]
			suffix = inner[p:]
		}
		anchor := ""
		pathPart := targetPart
		if p := strings.Index(targetPart, "#"); p >= 0 {
			pathPart = targetPart[:p]
			anchor = targetPart[p:]
		}
		trimmed := strings.TrimSpace(pathPart)
		var repl *string
		if trimmed == oldFull {
			repl = &newFull
		} else if trimmed == oldStem {
			repl = &newStem
		}
		if repl != nil {
			lead := pathPart[:len(pathPart)-len(strings.TrimLeft(pathPart, " \t"))]
			trail := ""
			trimmedRight := strings.TrimRight(pathPart, " \t")
			if len(pathPart) > len(trimmedRight) {
				trail = pathPart[len(trimmedRight):]
			}
			if bang {
				out.WriteString("![[")
			} else {
				out.WriteString("[[")
			}
			out.WriteString(lead)
			out.WriteString(*repl)
			out.WriteString(trail)
			out.WriteString(anchor)
			out.WriteString(suffix)
			out.WriteString("]]")
			count++
			i += openLen + closeIdx + 2
			continue
		}
		out.WriteString(rest[:openLen+closeIdx+2])
		i += openLen + closeIdx + 2
	}
	return out.String(), count
}

func isNotePath(p string) bool { return paths.IsNotePath(p) || paths.IsTypstPath(p) || isBibLike(p) }

type WikilinkFilePreview struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Links int    `json:"links"`
}
type WikilinkPreview struct {
	Files      []WikilinkFilePreview `json:"files"`
	TotalLinks int                   `json:"totalLinks"`
	Truncated  bool                  `json:"truncated"`
}
type WikilinkApplyResult struct {
	FilesUpdated int  `json:"filesUpdated"`
	LinksUpdated int  `json:"linksUpdated"`
	Truncated    bool `json:"truncated"`
}
type ReplaceResult struct {
	FilesUpdated      int      `json:"filesUpdated"`
	TotalReplacements int      `json:"totalReplacements"`
	Skipped           []string `json:"skipped"`
}

func CollectWikilinkUpdates(root, oldFile, newFile string, skip map[string]bool) ([][3]interface{}, bool) {
	// returns list of (path, newContent, n)
	oldStem := noteStem(oldFile)
	newStem := noteStem(newFile)
	var out [][3]interface{}
	truncated := false
	total := 0
	visited := 0
	stack := []string{root}
walk:
	for len(stack) > 0 {
		dir := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			visited++
			if visited > 100000 || len(out) >= 1000 || total >= 5000 {
				truncated = true
				break walk
			}
			p := filepath.Join(dir, e.Name())
			if e.Type()&os.ModeSymlink != 0 || isIgnored(e.Name()) {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			if info.IsDir() {
				stack = append(stack, p)
				continue
			}
			if !isNotePath(p) {
				continue
			}
			if skip[p] {
				continue
			}
			if info.Size() > 5*1024*1024 {
				continue
			}
			data, err := os.ReadFile(p)
			if err != nil {
				continue
			}
			rewritten, n := RewriteWikilinks(string(data), oldFile, oldStem, newFile, newStem)
			if n > 0 {
				total += n
				out = append(out, [3]interface{}{p, rewritten, n})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i][0].(string) < out[j][0].(string) })
	return out, truncated
}

func ReplaceInFilesSync(root, query, replacement string, caseSensitive, useRegex bool, pathList []string) (ReplaceResult, error) {
	var res ReplaceResult
	if query == "" {
		return res, apperr.New("invalid_query", "Search query is empty")
	}
	if len(replacement) > 1000000 {
		return res, apperr.New("too_large", "Replacement text is too large")
	}
	if len(pathList) == 0 || len(pathList) > 1000 {
		return res, apperr.New("invalid_query", "No files selected")
	}
	var pattern *regexp.Regexp
	if useRegex {
		var err error
		if caseSensitive {
			pattern, err = regexp.Compile(query)
		} else {
			pattern, err = regexp.Compile("(?i)" + query)
		}
		if err != nil {
			return res, apperr.New("invalid_query", "Invalid pattern: "+err.Error())
		}
	}
	canonRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		canonRoot = root
	}
	for _, raw := range pathList {
		cand := raw
		if !filepath.IsAbs(cand) {
			cand = filepath.Join(root, raw)
		}
		canon, err := filepath.EvalSymlinks(cand)
		if err != nil {
			// try abs
			if abs, err2 := filepath.Abs(cand); err2 == nil {
				canon = abs
			} else {
				res.Skipped = append(res.Skipped, raw)
				continue
			}
		}
		if !paths.IsWithinBase(canonRoot, canon) || !isNotePath(canon) {
			res.Skipped = append(res.Skipped, raw)
			continue
		}
		data, err := os.ReadFile(canon)
		if err != nil {
			res.Skipped = append(res.Skipped, raw)
			continue
		}
		if len(data) > 5*1024*1024 {
			res.Skipped = append(res.Skipped, raw)
			continue
		}
		content := string(data)
		var next string
		var n int
		if pattern != nil {
			locs := pattern.FindAllStringIndex(content, -1)
			n = len(locs)
			if n == 0 {
				continue
			}
			next = pattern.ReplaceAllLiteralString(content, replacement)
		} else if caseSensitive {
			n = strings.Count(content, query)
			if n == 0 {
				continue
			}
			next = strings.ReplaceAll(content, query, replacement)
		} else {
			needle := strings.ToLower(query)
			hay := strings.ToLower(content)
			// validate alignment like Rust: lowercase copy offsets must map
			count := 0
			var b strings.Builder
			rest := content
			restLower := hay
			ok := true
			for {
				idx := strings.Index(restLower, needle)
				if idx < 0 {
					break
				}
				if idx > len(rest) {
					ok = false
					break
				}
				count++
				b.WriteString(rest[:idx])
				b.WriteString(replacement)
				if idx+len(needle) > len(rest) {
					ok = false
					break
				}
				rest = rest[idx+len(needle):]
				restLower = restLower[idx+len(needle):]
			}
			if !ok {
				res.Skipped = append(res.Skipped, raw)
				continue
			}
			if count == 0 {
				continue
			}
			b.WriteString(rest)
			next = b.String()
			n = count
		}
		if err := paths.AtomicWrite(canon, []byte(next)); err != nil {
			res.Skipped = append(res.Skipped, raw)
			continue
		}
		res.FilesUpdated++
		res.TotalReplacements += n
	}
	return res, nil
}
