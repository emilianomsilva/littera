package bib

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Library scans root for .bib files (bounded) and parses them.
func Library(root string) ([]Entry, []string, bool) {
	var files []string
	visited := 0
	truncated := false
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
				if visited > 100000 || len(files) >= 200 {
					truncated = true
					break walk
				}
				name := e.Name()
				if e.Type()&os.ModeSymlink != 0 || strings.HasPrefix(name, ".") {
					continue
				}
				p := filepath.Join(d, name)
				info, err := e.Info()
				if err != nil {
					continue
				}
				if info.IsDir() {
					lower := strings.ToLower(name)
					if lower == "node_modules" || lower == "target" || lower == "dist" || lower == ".git" {
						continue
					}
					stack = append(stack, p)
					continue
				}
				if strings.HasSuffix(strings.ToLower(name), ".bib") && info.Size() <= 5*1024*1024 {
					files = append(files, p)
				}
			}
		}
	}
	var out []Entry
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		out = append(out, Parse(string(data))...)
	}
	sort.Slice(files, func(i, j int) bool { return files[i] < files[j] })
	return out, files, truncated
}

// FormatCitationsForKeys resolves keys against the workspace .bib library.
func FormatCitationsForKeys(root string, keys []string, style string) ([]FormattedCitation, []string, bool) {
	entries, files, truncated := Library(root)
	return FormatCitations(entries, keys, style), files, truncated
}

// BibFiles lists workspace .bib files (for export pickers).
func BibFiles(root string) ([]string, bool) {
	_, files, truncated := Library(root)
	return files, truncated
}
