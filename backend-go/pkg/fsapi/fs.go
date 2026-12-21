package fsapi

import (
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"littera-go/pkg/apperr"
	"littera-go/pkg/paths"
	"littera-go/pkg/store"
)

type FileEntry struct {
	Name      string  `json:"name"`
	Path      string  `json:"path"`
	IsDir     bool    `json:"isDir"`
	IsDirSn   bool    `json:"is_dir"`
	Extension *string `json:"extension"`
	Size      int64   `json:"size,omitempty"`
	Modified  *uint64 `json:"modified,omitempty"`
}

type WriteOutcome struct {
	Conflict bool    `json:"conflict"`
	Current  *string `json:"current"`
}

var ignoredDirs = map[string]bool{".git": true, "node_modules": true, "target": true, "dist": true}

func entryFor(p, displayPath string) FileEntry {
	name := filepath.Base(p)
	var ext *string
	if e := filepath.Ext(p); e != "" {
		s := strings.TrimPrefix(strings.ToLower(e), ".")
		ext = &s
	}
	var size int64
	var mod *uint64
	dir := false
	if st, err := os.Stat(p); err == nil {
		dir = st.IsDir()
		size = st.Size()
		m := uint64(st.ModTime().UnixMilli())
		mod = &m
	}
	return FileEntry{Name: name, Path: displayPath, IsDir: dir, IsDirSn: dir, Extension: ext, Size: size, Modified: mod}
}

func isDir(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

func allowedExt(p string) bool {
	if isDir(p) {
		return true
	}
	l := strings.ToLower(p)
	for _, e := range []string{
		".typ", ".md", ".markdown", ".mdown", ".mkdn", ".mdwn", ".mdtxt", ".mdtext",
		".txt", ".bib", ".csl", ".json", ".yaml", ".yml", ".toml", ".tex", ".mmd", ".csv",
		".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg",
	} {
		if strings.HasSuffix(l, e) {
			return true
		}
	}
	return false
}

func OpenWorkspace(st *store.Store, path string) ([]FileEntry, error) {
	if err := paths.ValidatePath(path); err != nil {
		return nil, apperr.New("invalid_path", err.Error())
	}
	cp, err := store.Canonical(path)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(cp)
	if err != nil || !info.IsDir() {
		return nil, apperr.New("invalid_path", "Workspace folder does not exist")
	}
	if err := st.AddRoot(cp); err != nil {
		return nil, err
	}
	return ListWorkspace(st, cp)
}

// ListWorkspace returns only the immediate children of path. The file tree
// requests subdirectories lazily when they are expanded, which keeps opening a
// workspace O(entries in the root) instead of recursively walking the whole
// tree on every refresh. Callers must know the directory is authorized (for
// example an opened workspace root or one of its descendants).
func ListWorkspace(st *store.Store, path string) ([]FileEntry, error) {
	root, err := st.Authorized(path)
	if err != nil {
		return nil, err
	}
	if !isDir(root) {
		return nil, apperr.New("invalid_path", "Folder does not exist")
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, apperr.New("io", err.Error())
	}
	out := make([]FileEntry, 0, len(entries))
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") || ignoredDirs[name] {
			continue
		}
		full := filepath.Join(root, name)
		// never follow symlinks
		if info, err := e.Info(); err == nil && info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		if !allowedExt(full) {
			continue
		}
		out = append(out, entryFor(full, full))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

func ReadFile(st *store.Store, path string) (string, error) {
	cp, err := st.Authorized(path)
	if err != nil {
		return "", err
	}
	t, err := paths.ReadFileSafe(cp)
	if err != nil {
		return "", apperr.New("io", err.Error())
	}
	return t, nil
}

func WriteFile(st *store.Store, path, content string, expected *string) (WriteOutcome, error) {
	if err := paths.ValidatePath(path); err != nil {
		return WriteOutcome{}, apperr.New("invalid_path", err.Error())
	}
	if len(content) > paths.MaxWriteBytes {
		return WriteOutcome{}, apperr.New("too_large", "Content exceeds the 100 MB size limit")
	}
	// resolve target: authorized or new file inside authorized parent
	cp, err := st.Authorized(path)
	if err != nil {
		// try parent
		parent := filepath.Dir(path)
		if _, err2 := st.Authorized(parent); err2 != nil {
			return WriteOutcome{}, apperr.New("unauthorized", "Choose this file or folder in the file dialog first")
		}
		c, err3 := store.Canonical(path)
		if err3 != nil {
			return WriteOutcome{}, err3
		}
		if _, err4 := st.AuthorizeFile(c); err4 != nil {
			return WriteOutcome{}, err4
		}
		cp = c
	}
	if expected != nil {
		cur, err := paths.ReadFileSafe(cp)
		if err == nil {
			if cur != *expected && cur != content {
				return WriteOutcome{Conflict: true, Current: &cur}, nil
			}
		} else if _, statErr := os.Stat(cp); !os.IsNotExist(statErr) {
			return WriteOutcome{}, apperr.New("io", err.Error())
		}
	}
	if err := paths.AtomicWrite(cp, []byte(content)); err != nil {
		return WriteOutcome{}, apperr.New("io", err.Error())
	}
	return WriteOutcome{Conflict: false}, nil
}

func CreateFile(st *store.Store, path string, isDirFlag bool) error {
	if err := paths.ValidatePath(path); err != nil {
		return apperr.New("invalid_path", err.Error())
	}
	parent := filepath.Dir(path)
	cparent, err := st.Authorized(parent)
	if err != nil {
		return apperr.New("unauthorized", "Choose this file or folder in the file dialog first")
	}
	target := filepath.Join(cparent, filepath.Base(path))
	if _, err := os.Lstat(target); err == nil {
		return apperr.New("exists", "Already exists")
	}
	paths.MarkSelfWrite(target)
	if isDirFlag {
		if err := os.Mkdir(target, 0755); err != nil {
			if os.IsExist(err) {
				return apperr.New("exists", "Already exists")
			}
			return apperr.New("io", err.Error())
		}
	} else {
		f, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if err != nil {
			if os.IsExist(err) {
				return apperr.New("exists", "Already exists")
			}
			return apperr.New("io", err.Error())
		}
		_ = f.Close()
	}
	_, _ = st.AuthorizeFile(target)
	return nil
}

func DeleteEntry(st *store.Store, path string, docs []store.Document) error {
	cp, err := st.Authorized(path)
	if err != nil {
		return err
	}
	for _, d := range docs {
		if d.Path != nil && (*d.Path == cp || paths.IsWithinBase(cp, *d.Path)) {
			return apperr.New("busy", "Close documents in this file or folder before deleting it")
		}
	}
	paths.MarkSelfWrite(cp)
	if err := moveToTrash(cp); err != nil {
		return apperr.New("trash", err.Error())
	}
	return nil
}

func escapeTrashPath(p string) string {
	parts := strings.Split(filepath.ToSlash(p), "/")
	for i, seg := range parts {
		parts[i] = url.PathEscape(seg)
	}
	return strings.Join(parts, "/")
}

func moveToTrash(p string) error {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return fmt.Errorf("Cannot locate home directory for trash")
	}
	var trashFiles string
	var writeInfo bool
	var trashInfoDir string
	if runtime.GOOS == "darwin" {
		trashFiles = filepath.Join(home, ".Trash")
	} else {
		trashBase := filepath.Join(home, ".local", "share", "Trash")
		trashFiles = filepath.Join(trashBase, "files")
		trashInfoDir = filepath.Join(trashBase, "info")
		writeInfo = runtime.GOOS == "linux"
	}
	if err := os.MkdirAll(trashFiles, 0755); err != nil {
		return err
	}
	if writeInfo {
		_ = os.MkdirAll(trashInfoDir, 0755)
	}
	base := filepath.Base(p)
	name := base
	dst := filepath.Join(trashFiles, name)
	for i := 1; ; i++ {
		if _, err := os.Lstat(dst); os.IsNotExist(err) {
			break
		}
		name = base + "." + strconv.Itoa(i)
		dst = filepath.Join(trashFiles, name)
	}
	moved := false
	if err := os.Rename(p, dst); err == nil {
		moved = true
	} else {
		// Cross-device move fallback: copy then remove original; never silently delete without trashing.
		if cerr := copyEntry(p, dst); cerr != nil {
			_ = os.RemoveAll(dst)
			return cerr
		}
		if rerr := os.RemoveAll(p); rerr != nil {
			_ = os.RemoveAll(dst)
			return rerr
		}
		moved = true
	}
	if moved && writeInfo {
		infoContent := fmt.Sprintf("[Trash Info]\nPath=%s\nDeletionDate=%s\n", escapeTrashPath(p), time.Now().Format("2006-01-02T15:04:05"))
		_ = os.WriteFile(filepath.Join(trashInfoDir, name+".trashinfo"), []byte(infoContent), 0644)
	}
	return nil
}

func copyEntry(src, dst string) error {
	info, err := os.Lstat(src)
	if err != nil {
		return err
	}
	if info.IsDir() {
		if err := os.MkdirAll(dst, info.Mode().Perm()); err != nil {
			return err
		}
		entries, err := os.ReadDir(src)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if err := copyEntry(filepath.Join(src, e.Name()), filepath.Join(dst, e.Name())); err != nil {
				return err
			}
		}
		return nil
	}
	if info.Mode()&os.ModeSymlink != 0 {
		target, err := os.Readlink(src)
		if err != nil {
			return err
		}
		return os.Symlink(target, dst)
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func RenameEntry(st *store.Store, oldPath, newPath string) error {
	if err := paths.ValidatePath(oldPath); err != nil {
		return apperr.New("invalid_path", err.Error())
	}
	if err := paths.ValidatePath(newPath); err != nil {
		return apperr.New("invalid_path", err.Error())
	}
	from, err := st.Authorized(oldPath)
	if err != nil {
		return err
	}
	newParent := filepath.Dir(newPath)
	cNewParent, err := st.Authorized(newParent)
	if err != nil {
		return apperr.New("unauthorized", "Choose destination folder first")
	}
	to := filepath.Join(cNewParent, filepath.Base(newPath))
	if _, err := os.Lstat(to); err == nil {
		return apperr.New("exists", "Destination already exists")
	}
	paths.MarkSelfWrite(from)
	paths.MarkSelfWrite(to)
	if err := os.Rename(from, to); err != nil {
		if cerr := copyEntry(from, to); cerr != nil {
			_ = os.RemoveAll(to)
			return apperr.New("io", err.Error())
		}
		if rerr := os.RemoveAll(from); rerr != nil {
			_ = os.RemoveAll(to)
			return apperr.New("io", rerr.Error())
		}
	}
	st.Mu.Lock()
	for fp := range st.Files {
		if fp == from {
			delete(st.Files, fp)
			st.Files[to] = true
		} else if paths.IsWithinBase(from, fp) {
			if rel, rerr := filepath.Rel(from, fp); rerr == nil {
				delete(st.Files, fp)
				st.Files[filepath.Join(to, rel)] = true
			}
		}
	}
	for rp := range st.Roots {
		if rp == from {
			delete(st.Roots, rp)
			st.Roots[to] = true
		} else if paths.IsWithinBase(from, rp) {
			if rel, rerr := filepath.Rel(from, rp); rerr == nil {
				delete(st.Roots, rp)
				st.Roots[filepath.Join(to, rel)] = true
			}
		}
	}
	st.Mu.Unlock()
	return nil
}

func GetFileInfo(st *store.Store, path string) (FileEntry, error) {
	cp, err := st.Authorized(path)
	if err != nil {
		return FileEntry{}, err
	}
	return entryFor(cp, path), nil
}

func FileExists(path string) bool {
	if err := paths.ValidatePath(path); err != nil {
		return false
	}
	_, err := os.Stat(path)
	return err == nil
}
