package store

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"

	"littera-go/pkg/apperr"
	"littera-go/pkg/paths"
)

// Document mirrors Rust core/documents.rs (camelCase JSON).
type Document struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	Path          *string `json:"path"`
	Text          string  `json:"text"`
	SavedText     string  `json:"savedText"`
	Revision      uint64  `json:"revision"`
	SavedRevision uint64  `json:"savedRevision"`
	DiskVersion   *string `json:"diskVersion"`
	Owner         string  `json:"owner"`
}

type Session struct {
	Version            uint32              `json:"version"`
	Documents          []Document          `json:"documents"`
	ActiveByWindow     map[string]string   `json:"activeByWindow"`
	WorkspaceByWindow  map[string]string   `json:"workspaceByWindow"`
	WorkspacesByWindow map[string][]string `json:"workspacesByWindow,omitempty"`
	// Extended UI state (unified persistence, AGENTS.md requirement)
	ThemeID     string               `json:"themeId,omitempty"`
	Language    string               `json:"language,omitempty"`
	OpenTabs    map[string][]string  `json:"openTabs,omitempty"`
	PaneState   map[string]PaneState `json:"paneState,omitempty"`
	WritingGoal int                  `json:"writingGoal,omitempty"`
	FileTargets map[string]int       `json:"fileTargets,omitempty"`
}

type PaneState struct {
	SidebarOpen        *bool   `json:"sidebarOpen,omitempty"`
	SidebarCollapsed   *bool   `json:"sidebarCollapsed,omitempty"`
	SidebarWidth       int     `json:"sidebarWidth,omitempty"`
	SidebarTab         string  `json:"sidebarTab,omitempty"`
	LeftMode           string  `json:"leftMode,omitempty"`
	FileManagerMode    string  `json:"fileManagerMode,omitempty"`
	SelectedFolder     string  `json:"selectedFolder,omitempty"`
	ViewerOpen         *bool   `json:"viewerOpen,omitempty"`
	EditorRatio        float64 `json:"editorRatio,omitempty"`
	ViewerZoom         int     `json:"viewerZoom,omitempty"`
	DarkPage           *bool   `json:"darkPage,omitempty"`
	ReadingMode        *bool   `json:"readingMode,omitempty"`
	InspectorOpen      *bool   `json:"inspectorOpen,omitempty"`
	InspectorCollapsed *bool   `json:"inspectorCollapsed,omitempty"`
	InspectorWidth     int     `json:"inspectorWidth,omitempty"`
	InspectorTab       string  `json:"inspectorTab,omitempty"`
	DrawerOpen         *bool   `json:"drawerOpen,omitempty"`
	DrawerCollapsed    *bool   `json:"drawerCollapsed,omitempty"`
	DrawerHeight       int     `json:"drawerHeight,omitempty"`
	DrawerTab          string  `json:"drawerTab,omitempty"`
	RibbonCollapsed    *bool   `json:"ribbonCollapsed,omitempty"`
	CslStyle           string  `json:"cslStyle,omitempty"`
	ShowStatusbar      *bool   `json:"showStatusbar,omitempty"`
	EditorFontSize     int     `json:"editorFontSize,omitempty"`
	EditorMaxWidth     int     `json:"editorMaxWidth,omitempty"`
	FileSort           string  `json:"fileSort,omitempty"`
	Typewriter         *bool   `json:"typewriter,omitempty"`
	FocusMode          *bool   `json:"focusMode,omitempty"`
}

type Store struct {
	Mu                 sync.Mutex
	Session            Session
	Files              map[string]bool
	Roots              map[string]bool
	SessionPath        string
	RecoveryError      *string
	persistenceBlocked bool

	// Async persistence state (see persist.go).
	persistState   atomic.Uint32
	persistPending atomic.Bool
	persistWake    chan struct{}
	persistStop    chan struct{}
	persistDone    chan struct{}
	persistSeq     uint64 // guarded by Mu
	closeOnce      sync.Once
	closeErr       error
	writeMu        sync.Mutex // serializes disk writes
	highestSeq     uint64     // guarded by writeMu
	lastErr        error      // guarded by writeMu

	// Unexported test hooks; nil in production.
	persistBeforeWriteHook func()
	persistWriteHook       func()
}

func Version(text string) string {
	h := sha256.Sum256([]byte(text))
	return hex.EncodeToString(h[:])
}

func Canonical(p string) (string, error) {
	if err := paths.ValidatePath(p); err != nil {
		return "", apperr.New("invalid_path", err.Error())
	}
	if lst, lerr := os.Lstat(p); lerr == nil {
		if lst.Mode()&os.ModeSymlink != 0 {
			if _, serr := os.Stat(p); serr != nil {
				return "", apperr.New("invalid_path", "Dangling symlink is not allowed")
			}
		}
		abs, err := filepath.EvalSymlinks(p)
		if err != nil {
			return "", apperr.New("io", err.Error())
		}
		abs2, err := filepath.Abs(abs)
		if err != nil {
			return "", apperr.New("io", err.Error())
		}
		return abs2, nil
	}
	parent := filepath.Dir(p)
	base := filepath.Base(p)
	if base == "" || base == "." || base == "/" || base == `\` {
		return "", apperr.New("invalid_path", "Missing filename")
	}
	cparent, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return "", apperr.New("invalid_path", "Missing parent")
	}
	cparentAbs, err := filepath.Abs(cparent)
	if err != nil {
		return "", apperr.New("io", err.Error())
	}
	return filepath.Join(cparentAbs, base), nil
}

func Load(sessionPath string) *Store {
	s := &Store{
		Session: Session{
			Documents:          []Document{},
			ActiveByWindow:     map[string]string{},
			WorkspaceByWindow:  map[string]string{},
			WorkspacesByWindow: map[string][]string{},
			OpenTabs:           map[string][]string{},
			PaneState:          map[string]PaneState{},
			FileTargets:        map[string]int{},
		},
		Files:       map[string]bool{},
		Roots:       map[string]bool{},
		SessionPath: sessionPath,
		persistWake: make(chan struct{}, 1),
		persistStop: make(chan struct{}),
		persistDone: make(chan struct{}),
	}
	data, err := os.ReadFile(sessionPath)
	if err != nil {
		if os.IsNotExist(err) {
			return s
		}
		msg := err.Error()
		s.RecoveryError = &msg
		s.persistenceBlocked = true
		return s
	}
	var sess Session
	if err := json.Unmarshal(data, &sess); err != nil || sess.Version != 1 {
		msg := "Recovery data is invalid; the original has been preserved"
		backup := sessionPath + ".corrupt-backup"
		s.persistenceBlocked = true
		if err2 := copyFile(sessionPath, backup); err2 != nil {
			m2 := fmt.Sprintf("Recovery backup failed: %v", err2)
			s.RecoveryError = &m2
		} else {
			s.RecoveryError = &msg
		}
		return s
	}
	s.Session = sess
	if s.Session.ActiveByWindow == nil {
		s.Session.ActiveByWindow = map[string]string{}
	}
	if s.Session.WorkspaceByWindow == nil {
		s.Session.WorkspaceByWindow = map[string]string{}
	}
	if s.Session.WorkspacesByWindow == nil {
		s.Session.WorkspacesByWindow = map[string][]string{}
	}
	if s.Session.OpenTabs == nil {
		s.Session.OpenTabs = map[string][]string{}
	}
	if s.Session.PaneState == nil {
		s.Session.PaneState = map[string]PaneState{}
	}
	if s.Session.FileTargets == nil {
		s.Session.FileTargets = map[string]int{}
	}
	for i := range s.Session.Documents {
		d := &s.Session.Documents[i]
		if d.Path != nil {
			if cp, err := Canonical(*d.Path); err == nil {
				s.Files[cp] = true
				*d.Path = cp
			}
			if txt, err := paths.ReadFileSafe(*d.Path); err == nil {
				wasClean := d.Text == d.SavedText
				if wasClean || d.Text == txt {
					d.Text = txt
					d.SavedText = txt
					v := Version(txt)
					d.DiskVersion = &v
				}
			} else {
				d.DiskVersion = nil
				d.SavedText = ""
			}
		}
	}
	for _, ws := range s.Session.WorkspaceByWindow {
		if cp, err := Canonical(ws); err == nil {
			s.Roots[cp] = true
		}
	}
	for _, list := range s.Session.WorkspacesByWindow {
		for _, ws := range list {
			if cp, err := Canonical(ws); err == nil {
				s.Roots[cp] = true
			}
		}
	}
	return s
}

func copyFile(src, dst string) error {
	b, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, b, 0644)
}

// Persist synchronously writes a compacted snapshot of the session while the
// caller holds s.Mu (legacy contract used by Save/Sync/AcknowledgeRecovery).
// Hot paths should use SchedulePersist instead.
func (s *Store) Persist() error {
	snap := s.snapshotLocked()
	return s.writeSnapshot(snap)
}

// AcknowledgeRecovery unblocks persistence after the user accepts the backed-up recovery state.
func (s *Store) AcknowledgeRecovery() error {
	s.Mu.Lock()
	s.RecoveryError = nil
	s.persistenceBlocked = false
	snap := s.snapshotLocked()
	s.Mu.Unlock()
	return s.writeSnapshot(snap)
}

// AuthorizeFile / Authorized — must be called with lock held (we lock inside for HTTP convenience).
func (s *Store) AuthorizeFile(p string) (string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	cp, err := Canonical(p)
	if err != nil {
		return "", err
	}
	s.Files[cp] = true
	return cp, nil
}

func (s *Store) Authorized(p string) (string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	return s.authorizedLocked(p)
}

func (s *Store) authorizedLocked(p string) (string, error) {
	cp, err := Canonical(p)
	if err != nil {
		return "", err
	}
	// symlink escape: canonical already resolves; check containment
	if s.Files[cp] {
		return cp, nil
	}
	for r := range s.Roots {
		if paths.IsWithinBase(r, cp) {
			return cp, nil
		}
	}
	return "", apperr.New("unauthorized", "Choose this file or folder in the file dialog first")
}

func (s *Store) AddRoot(p string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	cp, err := Canonical(p)
	if err != nil {
		return err
	}
	s.Roots[cp] = true
	s.Files[cp] = true
	return nil
}

// Document ops (lock internally)

func (s *Store) OwnedLocked(id, window string) (*Document, error) {
	for i := range s.Session.Documents {
		if s.Session.Documents[i].ID == id {
			if s.Session.Documents[i].Owner != window {
				return nil, apperr.New("owner", "Document belongs to another window")
			}
			return &s.Session.Documents[i], nil
		}
	}
	return nil, apperr.New("missing", "Document no longer exists")
}

func (s *Store) UpdateLocked(d Document, window string) error {
	if len(d.Text) > paths.MaxWriteBytes {
		return apperr.New("too_large", "Document exceeds 100 MB")
	}
	for i, old := range s.Session.Documents {
		if old.ID == d.ID {
			if old.Owner != window {
				return apperr.New("owner", "Document belongs to another window")
			}
			if old.Revision > d.Revision {
				return nil
			}
			d.Path = old.Path
			d.SavedText = old.SavedText
			d.DiskVersion = old.DiskVersion
			d.SavedRevision = old.SavedRevision
			d.Owner = window
			s.Session.Documents[i] = d
			return nil
		}
	}
	if d.Path != nil {
		return apperr.New("unauthorized", "Open the document before editing")
	}
	d.Owner = window
	s.Session.Documents = append(s.Session.Documents, d)
	return nil
}

func (s *Store) Sync(d Document, window string) error {
	s.Mu.Lock()
	if err := s.UpdateLocked(d, window); err != nil {
		s.Mu.Unlock()
		return err
	}
	snap := s.snapshotLocked()
	s.Mu.Unlock()
	return s.writeSnapshot(snap)
}

// FileTargetGet returns the per-file writing target (words, 0 = none).
func (s *Store) FileTargetGet(path string) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	cp, err := s.authorizedLocked(path)
	if err != nil {
		if cp2, err2 := Canonical(path); err2 == nil {
			cp = cp2
		} else {
			return 0
		}
	}
	return s.Session.FileTargets[cp]
}

// FileTargetSet stores (or clears, when words <= 0) the per-file target.
func (s *Store) FileTargetSet(path string, words int) error {
	s.Mu.Lock()
	cp, err := s.authorizedLocked(path)
	if err != nil {
		s.Mu.Unlock()
		return err
	}
	if s.Session.FileTargets == nil {
		s.Session.FileTargets = map[string]int{}
	}
	if words <= 0 {
		delete(s.Session.FileTargets, cp)
	} else {
		if words > 1000000 {
			words = 1000000
		}
		s.Session.FileTargets[cp] = words
	}
	snap := s.snapshotLocked()
	s.Mu.Unlock()
	return s.writeSnapshot(snap)
}

func (s *Store) Save(doc Document, window string, destination *string, force bool) (Document, error) {
	s.Mu.Lock()
	d, snap, err := s.saveLocked(doc, window, destination, force)
	s.Mu.Unlock()
	if err != nil {
		return Document{}, err
	}
	if err := s.writeSnapshot(snap); err != nil {
		return Document{}, err
	}
	return d, nil
}

// saveLocked performs the Save state mutations while s.Mu is held and returns
// an independent snapshot so the caller can write it after releasing the lock.
func (s *Store) saveLocked(doc Document, window string, destination *string, force bool) (Document, persistSnapshot, error) {
	if err := s.UpdateLocked(doc, window); err != nil {
		return Document{}, persistSnapshot{}, err
	}
	owned, err := s.OwnedLocked(doc.ID, window)
	if err != nil {
		return Document{}, persistSnapshot{}, err
	}
	d := *owned
	target := ""
	if destination != nil && *destination != "" {
		target = *destination
	} else if d.Path != nil {
		target = *d.Path
	} else {
		return Document{}, persistSnapshot{}, apperr.New("needs_path", "Choose a save location")
	}
	cTarget, err := s.authorizedLocked(target)
	if err != nil {
		return Document{}, persistSnapshot{}, err
	}
	for _, o := range s.Session.Documents {
		if o.ID != d.ID && o.Path != nil && *o.Path == cTarget {
			return Document{}, persistSnapshot{}, apperr.New("already_open", "Destination is already open in another tab")
		}
	}
	var current *string
	if _, err := os.Stat(cTarget); err == nil {
		txt, err := paths.ReadFileSafe(cTarget)
		if err != nil {
			return Document{}, persistSnapshot{}, apperr.New("io", err.Error())
		}
		v := Version(txt)
		current = &v
	}
	oldPath := ""
	if d.Path != nil {
		oldPath = *d.Path
	}
	sameTarget := oldPath == cTarget
	changed := current == nil || d.DiskVersion == nil || *current != *d.DiskVersion
	if !force && sameTarget && changed {
		return Document{}, persistSnapshot{}, apperr.New("conflict", "File changed outside Littera")
	}
	if err := paths.AtomicWrite(cTarget, []byte(d.Text)); err != nil {
		return Document{}, persistSnapshot{}, apperr.New("io", err.Error())
	}
	d.Path = &cTarget
	d.Name = filepath.Base(cTarget)
	d.SavedText = d.Text
	d.SavedRevision = d.Revision
	v := Version(d.Text)
	d.DiskVersion = &v
	for i := range s.Session.Documents {
		if s.Session.Documents[i].ID == d.ID {
			s.Session.Documents[i] = d
			break
		}
	}
	return d, s.snapshotLocked(), nil
}
