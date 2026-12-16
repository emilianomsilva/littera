package project

// Multi-file publication projects: a folder carrying a
// `.littera-project.json` descriptor can be combined (ordered chapters)
// and exported as one document.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"littera-go/pkg/apperr"
	"littera-go/pkg/paths"
)

const DescriptorName = ".littera-project.json"

type Descriptor struct {
	Title        string   `json:"title"`
	Main         string   `json:"main,omitempty"`
	Order        []string `json:"order,omitempty"`
	CSL          string   `json:"csl,omitempty"`
	Template     string   `json:"template,omitempty"`
	PDFEngine    string   `json:"pdfEngine,omitempty"`
	Bibliography []string `json:"bibliography,omitempty"`
}

type CombineResult struct {
	Markdown string   `json:"markdown"`
	Title    string   `json:"title"`
	Chapters []string `json:"chapters"`
}

func Read(dir string) (*Descriptor, error) {
	if err := paths.ValidatePath(dir); err != nil {
		return nil, apperr.New("invalid_path", err.Error())
	}
	raw, err := os.ReadFile(filepath.Join(dir, DescriptorName))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, apperr.New("io", err.Error())
	}
	var d Descriptor
	if err := json.Unmarshal(raw, &d); err != nil {
		return nil, apperr.New("invalid_query", "Project descriptor is not valid JSON: "+err.Error())
	}
	return &d, nil
}

func Write(dir string, d Descriptor) error {
	if err := paths.ValidatePath(dir); err != nil {
		return apperr.New("invalid_path", err.Error())
	}
	st, err := os.Stat(dir)
	if err != nil || !st.IsDir() {
		return apperr.New("invalid_path", "Project folder does not exist")
	}
	if strings.TrimSpace(d.Title) == "" {
		d.Title = filepath.Base(dir)
	}
	raw, err := json.MarshalIndent(d, "", "  ")
	if err != nil {
		return apperr.New("io", err.Error())
	}
	return paths.AtomicWrite(filepath.Join(dir, DescriptorName), raw)
}

// withinRoot resolves rel against root, rejecting .. escapes, symlinks outside root, and missing files.
func withinRoot(root, rel string) (string, error) {
	if filepath.IsAbs(rel) {
		return "", fmt.Errorf("absolute path not allowed: %s", rel)
	}
	cleaned := filepath.Clean(rel)
	if cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) || strings.Contains(rel, "..") {
		return "", fmt.Errorf("path escapes project: %s", rel)
	}
	baseResolved, err := filepath.EvalSymlinks(root)
	if err != nil {
		baseResolved = root
	}
	base, err := filepath.Abs(baseResolved)
	if err != nil {
		return "", err
	}
	candidate := filepath.Join(base, cleaned)
	resolved, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", fmt.Errorf("chapter not found: %s", rel)
	}
	targ, err := filepath.Abs(resolved)
	if err != nil {
		return "", err
	}
	if targ != base && !strings.HasPrefix(targ, base+string(filepath.Separator)) {
		return "", fmt.Errorf("path escapes project: %s", rel)
	}
	st, err := os.Stat(targ)
	if err != nil || st.IsDir() {
		return "", fmt.Errorf("chapter not found: %s", rel)
	}
	return targ, nil
}

// ResolveRelative resolves rel inside root using the same validation as project
// chapters: absolute paths, .. escapes, symlink escapes, directories, and
// missing files are rejected.
func ResolveRelative(root, rel string) (string, error) {
	return withinRoot(root, rel)
}

// MainFile returns the validated absolute path of the descriptor's main file.
// It returns ("", nil) when the descriptor is nil or has no main set.
func MainFile(root string, d *Descriptor) (string, error) {
	if d == nil || d.Main == "" {
		return "", nil
	}
	return withinRoot(root, d.Main)
}

func noteFiles(root string) ([]string, error) {
	var out []string
	visited := 0
	err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		visited++
		if visited > 100000 || len(out) >= 5000 {
			return filepath.SkipAll
		}
		if d.Type()&os.ModeSymlink != 0 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") || name == "node_modules" || name == "target" || name == "dist" {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		lower := strings.ToLower(name)
		if strings.HasSuffix(lower, ".md") || strings.HasSuffix(lower, ".markdown") || strings.HasSuffix(lower, ".txt") || strings.HasSuffix(lower, ".mdown") {
			out = append(out, p)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(out)
	return out, nil
}

// Combine concatenates project chapters into one markdown document.
func Combine(root string) (CombineResult, error) {
	res := CombineResult{}
	d, err := Read(root)
	if err != nil {
		return res, err
	}
	if d == nil {
		return res, apperr.New("missing", "Not a project folder (no "+DescriptorName+")")
	}
	res.Title = d.Title
	if res.Title == "" {
		res.Title = filepath.Base(root)
	}
	var chapters []string
	if len(d.Order) > 0 {
		for _, rel := range d.Order {
			p, err := withinRoot(root, rel)
			if err != nil {
				return res, apperr.New("invalid_path", err.Error())
			}
			chapters = append(chapters, p)
		}
	} else if d.Main != "" {
		main, err := withinRoot(root, d.Main)
		if err != nil {
			return res, apperr.New("invalid_path", err.Error())
		}
		chapters = append(chapters, main)
		rest, err := noteFiles(root)
		if err != nil {
			return res, apperr.New("io", err.Error())
		}
		for _, p := range rest {
			if p != main {
				chapters = append(chapters, p)
			}
		}
	} else {
		var err error
		chapters, err = noteFiles(root)
		if err != nil {
			return res, apperr.New("io", err.Error())
		}
	}
	var b strings.Builder
	b.WriteString("# " + res.Title + "\n")
	for _, p := range chapters {
		data, err := paths.ReadFileSafe(p)
		if err != nil {
			return res, apperr.New("io", err.Error())
		}
		if len(data) > 5*1024*1024 {
			return res, apperr.New("too_large", "Chapter exceeds 5 MB: "+filepath.Base(p))
		}
		b.WriteString("\n\n")
		b.WriteString(strings.TrimSpace(data))
		b.WriteString("\n")
		res.Chapters = append(res.Chapters, p)
	}
	res.Markdown = b.String()
	if len(res.Markdown) > 10*1024*1024 {
		return res, apperr.New("too_large", "Combined project exceeds 10 MB")
	}
	return res, nil
}

// Locate walks up from path looking for a project descriptor (max 32 levels).
func Locate(path string) (string, *Descriptor, error) {
	cur := path
	if st, err := os.Stat(cur); err == nil && !st.IsDir() {
		cur = filepath.Dir(cur)
	}
	for i := 0; i < 32; i++ {
		d, err := Read(cur)
		if err == nil && d != nil {
			if d.Title == "" {
				d.Title = filepath.Base(cur)
			}
			return cur, d, nil
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return "", nil, nil
		}
		cur = parent
	}
	return "", nil, nil
}
