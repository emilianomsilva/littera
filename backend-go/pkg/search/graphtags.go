package search

// Phase 1 (PKM): workspace link graph + workspace-wide tag rename.
// Bounds mirror the rest of this package: hidden/ignored/symlinked entries
// are skipped, files over 2 MiB are skipped, traversal is capped.

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	"littera-go/pkg/apperr"
	"littera-go/pkg/paths"
)

const (
	graphMaxFiles   = 2000
	graphMaxBytes   = 2 * 1024 * 1024
	renameMaxFiles  = 5000
	renameMaxBytes  = 5 * 1024 * 1024
	maxVisitEntries = 100000
)

type GraphNode struct {
	Path  string   `json:"path"`
	Name  string   `json:"name"`
	Title string   `json:"title"`
	Tags  []string `json:"tags"`
}

type GraphLink struct {
	Source string `json:"source"`
	Target string `json:"target"`
}

type GraphResponse struct {
	Nodes        []GraphNode `json:"nodes"`
	Links        []GraphLink `json:"links"`
	FilesScanned int         `json:"filesScanned"`
	Truncated    bool         `json:"truncated"`
}

// collectLinkTargets extracts [[...]] / ![...] link target stems from text,
// using the same target syntax as RewriteWikilinks (alias after |, anchor
// after #). Code fences are skipped so commented-out links don't create edges.
func collectLinkTargets(text string) []string {
	var out []string
	seen := map[string]bool{}
	inFence := false
	for _, line := range strings.Split(text, "\n") {
		tr := strings.TrimSpace(line)
		if strings.HasPrefix(tr, "```") || strings.HasPrefix(tr, "~~~") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		i := 0
		for i < len(line) {
			rest := line[i:]
			bang := strings.HasPrefix(rest, "![[")
			plain := strings.HasPrefix(rest, "[[")
			if !bang && !plain {
				_, size := utf8.DecodeRuneInString(rest)
				if size == 0 {
					break
				}
				i += size
				continue
			}
			openLen := 2
			if bang {
				openLen = 3
			}
			closeIdx := strings.Index(rest[openLen:], "]]")
			if closeIdx < 0 {
				break
			}
			inner := rest[openLen : openLen+closeIdx]
			target := inner
			if p := strings.Index(inner, "|"); p >= 0 {
				target = inner[:p]
			}
			if p := strings.Index(target, "#"); p >= 0 {
				target = target[:p]
			}
			stem := strings.ToLower(strings.TrimSpace(target))
			if stem != "" && !seen[stem] {
				seen[stem] = true
				out = append(out, stem)
			}
			i += openLen + closeIdx + 2
		}
	}
	return out
}

// BuildGraph scans a workspace root and returns the note link graph.
// Nodes are notes (.md/.typ/.bib …); edges resolve [[stem]] targets.
func BuildGraph(root string) GraphResponse {
	res := GraphResponse{Nodes: []GraphNode{}, Links: []GraphLink{}}
	type fileRec struct {
		path  string
		name  string
		stem  string
		title string
		tags  []string
		links []string
	}
	var files []fileRec
	visited := 0
walk:
	for _, dir := range []string{root} {
		stack := []string{dir}
		for len(stack) > 0 {
			d := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			entries, err := os.ReadDir(d)
			if err != nil {
				continue
			}
			for _, e := range entries {
				visited++
				if visited > maxVisitEntries || len(files) >= graphMaxFiles {
					res.Truncated = true
					break walk
				}
				name := e.Name()
				if e.Type()&os.ModeSymlink != 0 || isIgnored(name) || strings.HasPrefix(name, ".") {
					continue
				}
				p := filepath.Join(d, name)
				info, err := e.Info()
				if err != nil {
					continue
				}
				if info.IsDir() {
					stack = append(stack, p)
					continue
				}
				if !isNotePath(p) || info.Size() > graphMaxBytes {
					continue
				}
				data, err := os.ReadFile(p)
				if err != nil {
					continue
				}
				text := string(data)
				title := noteStem(name)
				if h := firstHeading(text); h != "" {
					title = h
				}
				rec := fileRec{path: p, name: name, stem: strings.ToLower(noteStem(name)), title: title}
				rec.links = collectLinkTargets(text)
				for _, t := range collectFileTags(text) {
					rec.tags = append(rec.tags, t)
				}
				files = append(files, rec)
			}
		}
	}
	res.FilesScanned = len(files)
	byStem := map[string]string{}
	for _, f := range files {
		if _, ok := byStem[f.stem]; !ok {
			byStem[f.stem] = f.path
		}
	}
	seenLink := map[string]bool{}
	for _, f := range files {
		res.Nodes = append(res.Nodes, GraphNode{Path: f.path, Name: f.name, Title: f.title, Tags: f.tags})
		for _, tgt := range f.links {
			dst, ok := byStem[tgt]
			if !ok || dst == f.path {
				continue
			}
			key := f.path + "\x00" + dst
			if seenLink[key] {
				continue
			}
			seenLink[key] = true
			res.Links = append(res.Links, GraphLink{Source: f.path, Target: dst})
		}
	}
	sort.Slice(res.Nodes, func(i, j int) bool { return res.Nodes[i].Path < res.Nodes[j].Path })
	return res
}

func firstHeading(text string) string {
	inFence := false
	for _, line := range strings.Split(text, "\n") {
		tr := strings.TrimSpace(line)
		if strings.HasPrefix(tr, "```") || strings.HasPrefix(tr, "~~~") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		if strings.HasPrefix(tr, "# ") {
			return strings.TrimSpace(strings.TrimPrefix(tr, "# "))
		}
	}
	return ""
}

// collectFileTags returns the sorted, lower-cased #tags of one file body
// (same token rules as ExtractTags, without the per-workspace counting).
func collectFileTags(text string) []string {
	seen := map[string]bool{}
	var out []string
	inFence := false
	for _, line := range strings.Split(text, "\n") {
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
				isNum := true
				for _, c := range tag[1:] {
					if c < '0' || c > '9' {
						isNum = false
						break
					}
				}
				if !isNum && !seen[tag] {
					seen[tag] = true
					out = append(out, tag)
				}
			}
			i = j - 1
		}
	}
	sort.Strings(out)
	return out
}

type RenameTagResult struct {
	FilesUpdated int      `json:"filesUpdated"`
	Occurrences  int      `json:"occurrences"`
	Skipped      []string `json:"skipped"`
	Truncated    bool     `json:"truncated"`
}

func validTagName(t string) bool {
	if t == "" {
		return false
	}
	for _, c := range t {
		if !(c == '_' || c == '-' || c == '/' || (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c > 127) {
			return false
		}
	}
	isNum := true
	for _, c := range t {
		if c < '0' || c > '9' {
			isNum = false
			break
		}
	}
	return !isNum
}

// renameBodyTags replaces #old tokens with #new in the note body (outside
// frontmatter and code fences). Matching is case-insensitive; the replacement
// keeps the surrounding text untouched.
func renameBodyTags(body, oldLower, newTag string) (string, int) {
	var out strings.Builder
	out.Grow(len(body))
	count := 0
	inFence := false
	lines := strings.SplitAfter(body, "\n")
	for _, line := range lines {
		content := strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
		eol := line[len(content):]
		tr := strings.TrimSpace(content)
		if strings.HasPrefix(tr, "```") || strings.HasPrefix(tr, "~~~") {
			inFence = !inFence
			out.WriteString(line)
			continue
		}
		if inFence {
			out.WriteString(line)
			continue
		}
		var rebuilt strings.Builder
		i := 0
		for i < len(content) {
			if content[i] != '#' || (i > 0 && isWordChar(rune(content[i-1]))) {
				r, size := utf8.DecodeRuneInString(content[i:])
				if size == 0 {
					break
				}
				rebuilt.WriteRune(r)
				i += size
				continue
			}
			j := i + 1
			for j < len(content) {
				r, sz := utf8.DecodeRuneInString(content[j:])
				if sz == 0 || !(isWordChar(r) || r == '/') {
					break
				}
				j += sz
			}
			if j > i+1 && strings.ToLower(content[i+1:j]) == oldLower {
				rebuilt.WriteString("#" + newTag)
				count++
				i = j
				continue
			}
			rebuilt.WriteByte('#')
			i++
		}
		out.WriteString(rebuilt.String())
		out.WriteString(eol)
	}
	return out.String(), count
}

// renameFrontmatterTags replaces whole-word tag occurrences inside the YAML
// frontmatter tags:/keywords: section (list items and inline lists).
func renameFrontmatterTags(block, oldLower, newTag string) (string, int) {
	lines := strings.SplitAfter(block, "\n")
	count := 0
	inTags := false
	for idx, line := range lines {
		content := strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
		eol := line[len(content):]
		tr := strings.TrimSpace(content)
		low := strings.ToLower(tr)
		if strings.HasPrefix(low, "tags:") || strings.HasPrefix(low, "tag:") || strings.HasPrefix(low, "keywords:") || strings.HasPrefix(low, "keyword:") {
			inTags = true
		} else if inTags {
			if !(strings.HasPrefix(tr, "-") || tr == "" || strings.HasPrefix(tr, "#")) {
				inTags = false
			}
		}
		if !inTags {
			continue
		}
		var rebuilt strings.Builder
		i := 0
		changed := false
		for i < len(content) {
			r, size := utf8.DecodeRuneInString(content[i:])
			if size == 0 {
				break
			}
			if !isWordChar(r) && r != '/' {
				rebuilt.WriteRune(r)
				i += size
				continue
			}
			j := i
			for j < len(content) {
				r2, sz := utf8.DecodeRuneInString(content[j:])
				if sz == 0 || (!isWordChar(r2) && r2 != '/') {
					break
				}
				j += sz
			}
			word := content[i:j]
			if strings.ToLower(word) == oldLower {
				rebuilt.WriteString(newTag)
				count++
				changed = true
			} else {
				rebuilt.WriteString(word)
			}
			i = j
		}
		if changed {
			lines[idx] = rebuilt.String() + eol
		}
	}
	return strings.Join(lines, ""), count
}

// RenameTag renames #old to #new across all notes under root (body tokens +
// frontmatter tags:/keywords: entries). Files that fail to write are skipped
// and reported; nothing is ever deleted.
func RenameTag(root, oldTag, newTag string) (RenameTagResult, error) {
	res := RenameTagResult{Skipped: []string{}}
	old := strings.ToLower(strings.Trim(strings.TrimSpace(oldTag), "#"))
	nw := strings.ToLower(strings.Trim(strings.TrimSpace(newTag), "#"))
	if !validTagName(old) || !validTagName(nw) {
		return res, apperr.New("invalid_query", "Tag names may contain letters, numbers, _, - and /")
	}
	if old == nw {
		return res, nil
	}
	visited := 0
	files := 0
walk:
	for _, dir := range []string{root} {
		stack := []string{dir}
		for len(stack) > 0 {
			d := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			entries, err := os.ReadDir(d)
			if err != nil {
				continue
			}
			for _, e := range entries {
				visited++
				if visited > maxVisitEntries || files >= renameMaxFiles {
					res.Truncated = true
					break walk
				}
				name := e.Name()
				if e.Type()&os.ModeSymlink != 0 || isIgnored(name) || strings.HasPrefix(name, ".") {
					continue
				}
				p := filepath.Join(d, name)
				info, err := e.Info()
				if err != nil {
					continue
				}
				if info.IsDir() {
					stack = append(stack, p)
					continue
				}
				if (!paths.IsNotePath(p) && !paths.IsTypstPath(p)) || info.Size() > renameMaxBytes {
					continue
				}
				data, err := os.ReadFile(p)
				if err != nil {
					continue
				}
				files++
				text := string(data)
				body := text
				var fm *string
				if b := frontmatterBlock(text); b != nil {
					fm = b
					body = text[len(*b):]
				}
				occ := 0
				if fm != nil {
					nb, n := renameFrontmatterTags(*fm, old, nw)
					if n > 0 {
						fm = &nb
						occ += n
					}
				}
				nb, n := renameBodyTags(body, old, nw)
				occ += n
				if occ == 0 {
					continue
				}
				next := nb
				if fm != nil {
					next = *fm + nb
				}
				if err := paths.AtomicWrite(p, []byte(next)); err != nil {
					res.Skipped = append(res.Skipped, p)
					continue
				}
				res.FilesUpdated++
				res.Occurrences += occ
			}
		}
	}
	return res, nil
}
