package paths

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	MaxFileBytes  = 100 * 1024 * 1024
	MaxWriteBytes = 100 * 1024 * 1024

	// selfWriteWindow suppresses watcher echoes of writes initiated by the app
	// itself (autosaves, exports, renames) without affecting external edits.
	selfWriteWindow = 2 * time.Second
)

var (
	selfWriteMu sync.Mutex
	selfWrites  = map[string]time.Time{}
)

// MarkSelfWrite records an app-initiated create/rename/delete so the watcher
// does not echo it back to the UI as an external filesystem change.
func MarkSelfWrite(path string) {
	markSelfWrite(path)
}

func markSelfWrite(path string) {
	clean := filepath.Clean(path)
	now := time.Now()
	selfWriteMu.Lock()
	selfWrites[clean] = now
	if len(selfWrites) > 512 {
		for p, t := range selfWrites {
			if now.Sub(t) > selfWriteWindow {
				delete(selfWrites, p)
			}
		}
	}
	selfWriteMu.Unlock()
}

// IsRecentSelfWrite reports whether path was recently written by Littera.
func IsRecentSelfWrite(path string) bool {
	clean := filepath.Clean(path)
	selfWriteMu.Lock()
	defer selfWriteMu.Unlock()
	t, ok := selfWrites[clean]
	if !ok {
		return false
	}
	if time.Since(t) > selfWriteWindow {
		delete(selfWrites, clean)
		return false
	}
	return true
}

// HasRecentSelfWriteUnder reports whether a recent self-write lies inside root.
func HasRecentSelfWriteUnder(root string) bool {
	now := time.Now()
	selfWriteMu.Lock()
	defer selfWriteMu.Unlock()
	for p, t := range selfWrites {
		if now.Sub(t) > selfWriteWindow {
			delete(selfWrites, p)
			continue
		}
		if IsWithinBase(root, p) {
			return true
		}
	}
	return false
}

var (
	MDExtensions       = []string{".md", ".markdown", ".mdown", ".mkdn", ".mdwn", ".mdtxt", ".mdtext"}
	TypExtensions      = []string{".typ"}
	OpenableExtensions = []string{".md", ".markdown", ".mdown", ".mkdn", ".mdwn", ".mdtxt", ".mdtext", ".typ"}
)

// ValidatePath: absolute + no NUL + no ".." segment.
func ValidatePath(p string) error {
	if p == "" {
		return fmt.Errorf("Empty path")
	}
	if strings.ContainsRune(p, 0) {
		return fmt.Errorf("Path contains null byte")
	}
	if !filepath.IsAbs(p) && !isWindowsAbs(p) {
		return fmt.Errorf("Path must be absolute: %s", p)
	}
	for _, seg := range strings.FieldsFunc(p, func(r rune) bool { return r == '/' || r == '\\' }) {
		if seg == ".." {
			return fmt.Errorf("Path must not contain '..': %s", p)
		}
	}
	return nil
}

func isWindowsAbs(p string) bool {
	return len(p) >= 3 && ((p[0] >= 'A' && p[0] <= 'Z') || (p[0] >= 'a' && p[0] <= 'z')) && p[1] == ':' && (p[2] == '/' || p[2] == '\\')
}

func ReadFileSafe(path string) (string, error) {
	if err := ValidatePath(path); err != nil {
		return "", err
	}
	st, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("Failed to stat file: %w", err)
	}
	if st.Size() > MaxFileBytes {
		return "", fmt.Errorf("File exceeds the %d MB size limit", MaxFileBytes/(1024*1024))
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("Failed to read file: %w", err)
	}
	return string(b), nil
}

// IsWithinBase reports whether target is equal to or inside base directory,
// preventing sibling-directory prefix bypasses (e.g. /dir vs /dir-secret).
func IsWithinBase(base, target string) bool {
	cb := filepath.Clean(base)
	ct := filepath.Clean(target)
	rel, err := filepath.Rel(cb, ct)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// AtomicWrite: write temp in same dir + rename, preserve perms, fsync.
func AtomicWrite(path string, data []byte) error {
	parent := filepath.Dir(path)
	if parent == "" {
		return fmt.Errorf("Missing parent")
	}
	// Mark before the rename so a watcher event cannot race ahead of the mark.
	markSelfWrite(path)
	var b [8]byte
	_, _ = rand.Read(b[:])
	tmp := filepath.Join(parent, ".littera-atomic-"+hex.EncodeToString(b[:])+".tmp")
	perm := os.FileMode(0644)
	if st, err := os.Stat(path); err == nil {
		perm = st.Mode().Perm()
	}
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, perm)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Chmod(tmp, perm); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("Failed to write file: %w", err)
	}
	if df, err := os.Open(parent); err == nil {
		_ = df.Sync()
		_ = df.Close()
	}
	return nil
}

func StripFileURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(strings.ToLower(trimmed), "file://") {
		return raw
	}
	if u, err := url.Parse(trimmed); err == nil && u.Scheme == "file" {
		p := u.Path
		if len(p) >= 3 && p[0] == '/' && p[2] == ':' {
			return p[1:]
		}
		if p != "" {
			return p
		}
	}
	if rest, ok := strings.CutPrefix(trimmed, "file://localhost"); ok {
		if len(rest) >= 3 && rest[0] == '/' && rest[2] == ':' {
			return rest[1:]
		}
		return rest
	}
	rest := trimmed[len("file://"):]
	if dec, err := url.PathUnescape(rest); err == nil {
		rest = dec
	}
	if len(rest) >= 3 && rest[0] == '/' && rest[2] == ':' {
		return rest[1:]
	}
	if strings.HasPrefix(rest, "/") {
		return rest
	}
	return "/" + rest
}

func IsMarkdownPath(p string) bool {
	l := strings.ToLower(p)
	for _, e := range MDExtensions {
		if strings.HasSuffix(l, e) {
			return true
		}
	}
	return false
}

func IsTypstPath(p string) bool {
	l := strings.ToLower(p)
	for _, e := range TypExtensions {
		if strings.HasSuffix(l, e) {
			return true
		}
	}
	return false
}

func IsOpenablePath(p string) bool { return IsMarkdownPath(p) || IsTypstPath(p) }

func FilterOpenableArgs(args []string) []string {
	var out []string
	for i, a := range args {
		if i == 0 {
			continue
		}
		s := StripFileURL(a)
		if IsOpenablePath(s) {
			out = append(out, s)
		}
	}
	return out
}

func IsNotePath(p string) bool {
	if IsMarkdownPath(p) {
		return true
	}
	return strings.EqualFold(filepath.Ext(p), ".txt")
}
