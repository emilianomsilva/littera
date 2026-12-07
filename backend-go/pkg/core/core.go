package core

import (
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"littera-go/pkg/apperr"
	"littera-go/pkg/bib"
	"littera-go/pkg/fsapi"
	"littera-go/pkg/host"
	"littera-go/pkg/markdown"
	"littera-go/pkg/pandoc"
	"littera-go/pkg/paths"
	"littera-go/pkg/project"
	"littera-go/pkg/proofing"
	"littera-go/pkg/pty"
	"littera-go/pkg/search"
	"littera-go/pkg/store"
	"littera-go/pkg/toolchain"
	"littera-go/pkg/typst"
	"littera-go/pkg/watch"
)

type BootstrapState struct {
	Documents     []store.Document   `json:"documents"`
	ActiveID      *string            `json:"activeId"`
	Workspace     *string            `json:"workspace"`
	Workspaces    []string           `json:"workspaces"`
	ThemeID       string             `json:"themeId"`
	Language      string             `json:"language"`
	OpenTabs      []string           `json:"openTabs"`
	PaneState     *store.PaneState   `json:"paneState,omitempty"`
	WritingGoal   int                `json:"writingGoal"`
	RecoveryError *string            `json:"recoveryError"`
}

type WindowStateArgs struct {
	ActiveID    string           `json:"activeId"`
	Workspace   *string          `json:"workspace"`
	Workspaces  []string         `json:"workspaces,omitempty"`
	Window      string           `json:"window"`
	ThemeID     *string          `json:"themeId"`
	Language    *string          `json:"language"`
	OpenTabs    []string         `json:"openTabs,omitempty"`
	PaneState   *store.PaneState `json:"paneState,omitempty"`
	WritingGoal *int             `json:"writingGoal,omitempty"`
}

type SearchArgs struct {
	Root          string `json:"root"`
	Query         string `json:"query"`
	CaseSensitive bool   `json:"caseSensitive"`
	UseRegex      bool   `json:"useRegex"`
	DirFilter     string `json:"dirFilter"`
	TagFilter     string `json:"tagFilter"`
	Window        string `json:"window"`
}

type ReplaceArgs struct {
	Root          string   `json:"root"`
	Query         string   `json:"query"`
	Replacement   string   `json:"replacement"`
	CaseSensitive bool     `json:"caseSensitive"`
	UseRegex      bool     `json:"useRegex"`
	Paths         []string `json:"paths"`
}

type TypstSvgResult struct {
	SVG         string             `json:"svg"`
	Diagnostics []typst.Diagnostic `json:"diagnostics"`
}

type ToolStatus struct {
	Available bool    `json:"available"`
	Version   *string `json:"version"`
}

type PtyCell struct {
	Ch        string  `json:"ch"`
	Fg        *string `json:"fg"`
	Bg        *string `json:"bg"`
	Bold      bool    `json:"bold"`
	Italic    bool    `json:"italic"`
	Underline bool    `json:"underline"`
	Inverse   bool    `json:"inverse"`
	Dim       bool    `json:"dim"`
}

type PtySnapshot struct {
	Generation    uint64    `json:"generation"`
	Changed       bool      `json:"changed"`
	Cols          int       `json:"cols"`
	Rows          int       `json:"rows"`
	Cells         []PtyCell `json:"cells"`
	CursorRow     int       `json:"cursorRow"`
	CursorCol     int       `json:"cursorCol"`
	CursorVisible bool      `json:"cursorVisible"`
	Exited        *int      `json:"exited"`
	Title         string    `json:"title"`
	DisplayOffset int       `json:"displayOffset"`
	ScrollbackLen int       `json:"scrollbackLen"`
}

type TransferRec struct {
	Document string `json:"document"`
	Source   string `json:"source"`
	Target   string `json:"target"`
	Token    string `json:"token"`
}

type Service struct {
	mu            sync.Mutex
	Store         *store.Store
	Pty           *pty.Manager
	Watcher       *watch.Hub
	EventCh       chan watch.Event
	searchCancels map[string]*search.CancelFlag
	pendingFiles  []string
	transfers     map[string]TransferRec
	quitPending   map[string]bool
	shutdownOnce  sync.Once
}

var idCounter atomic.Uint64

func NewID() string {
	n := idCounter.Add(1)
	return fmt.Sprintf("%c%x-%d", 'a'+n%26, time.Now().UnixNano(), n)
}

func NewService(st *store.Store) *Service {
	ev := make(chan watch.Event, 128)
	return &Service{
		Store:         st,
		Pty:           pty.NewManager(),
		Watcher:       watch.NewHub(ev),
		EventCh:       ev,
		searchCancels: map[string]*search.CancelFlag{},
		transfers:     map[string]TransferRec{},
		quitPending:   map[string]bool{},
	}
}

// Shutdown flushes session state, terminates PTYs, stops file watchers, and closes EventCh.
func (s *Service) Shutdown() {
	s.shutdownOnce.Do(func() {
		s.Pty.CloseAll()
		s.Watcher.CleanupAll()
		s.Store.Mu.Lock()
		_ = s.Store.Persist()
		s.Store.Mu.Unlock()
		close(s.EventCh)
	})
}

func (s *Service) AcknowledgeRecovery() error {
	return s.Store.AcknowledgeRecovery()
}

// authorizeSafeDest validates that dest's parent is authorized and rejects existing symlinks
// at dest that resolve outside the authorized parent directory.
func (s *Service) authorizeSafeDest(dest string) (string, error) {
	parent := filepath.Dir(dest)
	cparent, err := s.Store.Authorized(parent)
	if err != nil {
		return "", err
	}
	target := filepath.Join(cparent, filepath.Base(dest))
	if lst, lerr := os.Lstat(target); lerr == nil && lst.Mode()&os.ModeSymlink != 0 {
		resolved, rerr := filepath.EvalSymlinks(target)
		if rerr != nil || !paths.IsWithinBase(cparent, resolved) {
			return "", apperr.New("unauthorized", "Refusing to overwrite symlink pointing outside authorized folder")
		}
	}
	if _, err := s.Store.AuthorizeFile(target); err != nil {
		return "", err
	}
	return target, nil
}

func WindowOrMain(w string) string {
	if w == "" {
		return "main"
	}
	return w
}

func (s *Service) Bootstrap(window string) BootstrapState {
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	docs := make([]store.Document, 0)
	for _, d := range s.Store.Session.Documents {
		if d.Owner == win {
			docs = append(docs, d)
		}
	}
	var active, ws *string
	if v, ok := s.Store.Session.ActiveByWindow[win]; ok && v != "" {
		c := v
		active = &c
	}
	if v, ok := s.Store.Session.WorkspaceByWindow[win]; ok && v != "" {
		c := v
		ws = &c
	}
	workspaces := append([]string{}, s.Store.Session.WorkspacesByWindow[win]...)
	if len(workspaces) == 0 && ws != nil {
		workspaces = []string{*ws}
	}
	openTabs := append([]string{}, s.Store.Session.OpenTabs[win]...)
	var pane *store.PaneState
	if ps, ok := s.Store.Session.PaneState[win]; ok {
		c := ps
		pane = &c
	}
	return BootstrapState{
		Documents:     docs,
		ActiveID:      active,
		Workspace:     ws,
		Workspaces:    workspaces,
		ThemeID:       s.Store.Session.ThemeID,
		Language:      s.Store.Session.Language,
		OpenTabs:      openTabs,
		PaneState:     pane,
		WritingGoal:   s.Store.Session.WritingGoal,
		RecoveryError: s.Store.RecoveryError,
	}
}

func (s *Service) WorkspaceOpen(path, window string) ([]fsapi.FileEntry, error) {
	entries, err := fsapi.OpenWorkspace(s.Store, path)
	if err != nil {
		return nil, err
	}
	cp, err := store.Canonical(path)
	if err != nil {
		cp = path
	}
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	if s.Store.Session.WorkspaceByWindow == nil {
		s.Store.Session.WorkspaceByWindow = map[string]string{}
	}
	if s.Store.Session.WorkspacesByWindow == nil {
		s.Store.Session.WorkspacesByWindow = map[string][]string{}
	}
	s.Store.Session.WorkspaceByWindow[win] = cp
	found := false
	for _, existing := range s.Store.Session.WorkspacesByWindow[win] {
		if existing == cp {
			found = true
			break
		}
	}
	if !found {
		s.Store.Session.WorkspacesByWindow[win] = append(s.Store.Session.WorkspacesByWindow[win], cp)
	}
	_ = s.Store.Persist()
	s.Store.Mu.Unlock()
	return entries, nil
}

func (s *Service) WorkspaceClose(path, window string) error {
	win := WindowOrMain(window)
	cp, err := store.Canonical(path)
	if err != nil {
		cp = filepath.Clean(path)
	}
	s.Store.Mu.Lock()
	list := s.Store.Session.WorkspacesByWindow[win]
	kept := make([]string, 0, len(list))
	for _, w := range list {
		if w != cp && w != path {
			kept = append(kept, w)
		}
	}
	s.Store.Session.WorkspacesByWindow[win] = kept
	if len(kept) > 0 {
		s.Store.Session.WorkspaceByWindow[win] = kept[0]
	} else {
		delete(s.Store.Session.WorkspaceByWindow, win)
	}
	stillReferenced := false
	for _, wList := range s.Store.Session.WorkspacesByWindow {
		for _, w := range wList {
			if w == cp || w == path {
				stillReferenced = true
				break
			}
		}
	}
	for _, w := range s.Store.Session.WorkspaceByWindow {
		if w == cp || w == path {
			stillReferenced = true
			break
		}
	}
	if !stillReferenced {
		delete(s.Store.Roots, cp)
		delete(s.Store.Files, cp)
	}
	_ = s.Store.Persist()
	s.Store.Mu.Unlock()
	s.Watcher.Unwatch(cp, win)
	return nil
}

func (s *Service) FsExists(path string) bool {
	if _, err := s.Store.Authorized(path); err != nil {
		return false
	}
	return fsapi.FileExists(path)
}

func (s *Service) FsRename(oldPath, newPath string) error {
	oldCanon, err := s.Store.Authorized(oldPath)
	if err != nil {
		return err
	}
	if err := fsapi.RenameEntry(s.Store, oldPath, newPath); err != nil {
		return err
	}
	newCanon, err := store.Canonical(newPath)
	if err != nil {
		newCanon = filepath.Clean(newPath)
	}
	s.Store.Mu.Lock()
	for i := range s.Store.Session.Documents {
		p := s.Store.Session.Documents[i].Path
		if p == nil {
			continue
		}
		if *p == oldCanon || *p == oldPath {
			np := newCanon
			s.Store.Session.Documents[i].Path = &np
			s.Store.Session.Documents[i].Name = filepath.Base(np)
		} else if paths.IsWithinBase(oldCanon, *p) {
			if rel, rerr := filepath.Rel(oldCanon, *p); rerr == nil {
				np := filepath.Join(newCanon, rel)
				s.Store.Session.Documents[i].Path = &np
				s.Store.Session.Documents[i].Name = filepath.Base(np)
			}
		}
	}
	for k, v := range s.Store.Session.FileTargets {
		if k == oldCanon || k == oldPath {
			delete(s.Store.Session.FileTargets, k)
			s.Store.Session.FileTargets[newCanon] = v
		} else if paths.IsWithinBase(oldCanon, k) {
			if rel, rerr := filepath.Rel(oldCanon, k); rerr == nil {
				delete(s.Store.Session.FileTargets, k)
				s.Store.Session.FileTargets[filepath.Join(newCanon, rel)] = v
			}
		}
	}
	_ = s.Store.Persist()
	s.Store.Mu.Unlock()
	s.Watcher.Transfer(oldCanon, newCanon)
	return nil
}

func (s *Service) DocOpen(path, window string) (*store.Document, error) {
	win := WindowOrMain(window)
	cp, err := s.Store.Authorized(path)
	if err != nil {
		return nil, err
	}
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	for _, d := range s.Store.Session.Documents {
		if d.Path != nil && *d.Path == cp {
			if d.Owner != win {
				return nil, nil
			}
			c := d
			return &c, nil
		}
	}
	txt, err := paths.ReadFileSafe(cp)
	if err != nil {
		return nil, apperr.New("io", err.Error())
	}
	v := store.Version(txt)
	doc := store.Document{
		ID:            NewID(),
		Name:          filepath.Base(cp),
		Path:          &cp,
		Text:          txt,
		SavedText:     txt,
		Revision:      0,
		SavedRevision: 0,
		DiskVersion:   &v,
		Owner:         win,
	}
	s.Store.Session.Documents = append(s.Store.Session.Documents, doc)
	_ = s.Store.Persist()
	return &doc, nil
}

func (s *Service) DocSync(documents []store.Document, window string) error {
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	for _, d := range documents {
		if err := s.Store.UpdateLocked(d, win); err != nil {
			return err
		}
	}
	return s.Store.Persist()
}

func (s *Service) DocSave(document store.Document, destination *string, force bool, window string) (store.Document, error) {
	return s.Store.Save(document, WindowOrMain(window), destination, force)
}

func (s *Service) DocRead(id, window string) (store.Document, error) {
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	owned, err := s.Store.OwnedLocked(id, win)
	if err != nil {
		s.Store.Mu.Unlock()
		return store.Document{}, err
	}
	d := *owned
	s.Store.Mu.Unlock()
	if d.Path == nil {
		return store.Document{}, apperr.New("needs_path", "Document has no file")
	}
	cp, err := s.Store.Authorized(*d.Path)
	if err != nil {
		return store.Document{}, err
	}
	txt, err := paths.ReadFileSafe(cp)
	if err != nil {
		return store.Document{}, apperr.New("io", err.Error())
	}
	v := store.Version(txt)
	d.DiskVersion = &v
	d.SavedText = txt
	d.Text = txt
	return d, nil
}

func (s *Service) DocAcceptReload(id, window string) (store.Document, error) {
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	owned, err := s.Store.OwnedLocked(id, win)
	if err != nil {
		s.Store.Mu.Unlock()
		return store.Document{}, err
	}
	d := *owned
	if d.Path == nil {
		s.Store.Mu.Unlock()
		return store.Document{}, apperr.New("needs_path", "Document has no file")
	}
	docPath := *d.Path
	s.Store.Mu.Unlock()
	cp, err := s.Store.Authorized(docPath)
	if err != nil {
		return store.Document{}, err
	}
	txt, err := paths.ReadFileSafe(cp)
	if err != nil {
		return store.Document{}, apperr.New("io", err.Error())
	}
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	owned2, err := s.Store.OwnedLocked(id, win)
	if err != nil {
		return store.Document{}, err
	}
	d = *owned2
	d.Text = txt
	d.SavedText = txt
	v := store.Version(txt)
	d.DiskVersion = &v
	d.Revision++
	d.SavedRevision = d.Revision
	for i := range s.Store.Session.Documents {
		if s.Store.Session.Documents[i].ID == d.ID {
			s.Store.Session.Documents[i] = d
			break
		}
	}
	_ = s.Store.Persist()
	return d, nil
}

func (s *Service) DocForget(id, window string) error {
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	if _, err := s.Store.OwnedLocked(id, win); err != nil {
		return err
	}
	kept := s.Store.Session.Documents[:0]
	for _, d := range s.Store.Session.Documents {
		if d.ID != id {
			kept = append(kept, d)
		}
	}
	s.Store.Session.Documents = kept
	return s.Store.Persist()
}

func (s *Service) DocMigrate(documents []store.Document, window string) (bool, error) {
	win := WindowOrMain(window)
	// Authorize BEFORE taking the store lock (Authorized locks internally;
	// calling it while holding Mu would deadlock).
	type resolved struct {
		doc store.Document
		cp  *string
	}
	pre := make([]resolved, 0, len(documents))
	for _, d := range documents {
		d.Owner = win
		r := resolved{doc: d}
		if d.Path != nil {
			if cp, err := s.Store.Authorized(*d.Path); err != nil {
				r.doc.Path = nil
				r.doc.SavedText = ""
			} else {
				r.cp = &cp
			}
		}
		pre = append(pre, r)
	}
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	if len(s.Store.Session.Documents) != 0 {
		return false, nil
	}
	for _, r := range pre {
		if r.cp != nil {
			r.doc.Path = r.cp
		}
		s.Store.Session.Documents = append(s.Store.Session.Documents, r.doc)
	}
	_ = s.Store.Persist()
	return true, nil
}

func (s *Service) WindowState(args WindowStateArgs) error {
	win := WindowOrMain(args.Window)
	// Authorize BEFORE taking the store lock: Authorized locks internally
	// (non-reentrant mutex), so checking while holding Mu would deadlock
	// the backend on every state persist once a workspace is open.
	if args.Workspace != nil && *args.Workspace != "" {
		if _, err := s.Store.Authorized(*args.Workspace); err != nil {
			return err
		}
	}
	for _, ws := range args.Workspaces {
		if ws != "" {
			if _, err := s.Store.Authorized(ws); err != nil {
				return err
			}
		}
	}
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	if s.Store.Session.ActiveByWindow == nil {
		s.Store.Session.ActiveByWindow = map[string]string{}
	}
	if s.Store.Session.WorkspaceByWindow == nil {
		s.Store.Session.WorkspaceByWindow = map[string]string{}
	}
	if s.Store.Session.WorkspacesByWindow == nil {
		s.Store.Session.WorkspacesByWindow = map[string][]string{}
	}
	if s.Store.Session.OpenTabs == nil {
		s.Store.Session.OpenTabs = map[string][]string{}
	}
	if s.Store.Session.PaneState == nil {
		s.Store.Session.PaneState = map[string]store.PaneState{}
	}
	s.Store.Session.ActiveByWindow[win] = args.ActiveID
	if args.Workspace != nil {
		if *args.Workspace == "" {
			delete(s.Store.Session.WorkspaceByWindow, win)
		} else {
			s.Store.Session.WorkspaceByWindow[win] = *args.Workspace
		}
	}
	if args.Workspaces != nil {
		s.Store.Session.WorkspacesByWindow[win] = append([]string{}, args.Workspaces...)
		if len(args.Workspaces) == 0 && args.Workspace == nil {
			delete(s.Store.Session.WorkspaceByWindow, win)
		}
	}
	if args.ThemeID != nil {
		s.Store.Session.ThemeID = *args.ThemeID
	}
	if args.Language != nil {
		s.Store.Session.Language = *args.Language
	}
	if args.OpenTabs != nil {
		s.Store.Session.OpenTabs[win] = append([]string{}, args.OpenTabs...)
	}
	if args.PaneState != nil {
		s.Store.Session.PaneState[win] = *args.PaneState
	}
	if args.WritingGoal != nil && *args.WritingGoal > 0 {
		s.Store.Session.WritingGoal = *args.WritingGoal
	}
	return s.Store.Persist()
}

func (s *Service) WindowClose(window string) error {
	win := WindowOrMain(window)
	s.Store.Mu.Lock()
	owners := map[string]bool{}
	for _, d := range s.Store.Session.Documents {
		owners[d.Owner] = true
	}
	if len(owners) > 1 {
		kept := s.Store.Session.Documents[:0]
		for _, d := range s.Store.Session.Documents {
			if d.Owner != win {
				kept = append(kept, d)
			}
		}
		s.Store.Session.Documents = kept
		delete(s.Store.Session.ActiveByWindow, win)
		delete(s.Store.Session.WorkspaceByWindow, win)
		delete(s.Store.Session.WorkspacesByWindow, win)
		delete(s.Store.Session.OpenTabs, win)
		delete(s.Store.Session.PaneState, win)
	}
	_ = s.Store.Persist()
	s.Store.Mu.Unlock()
	s.Watcher.Cleanup(win)
	return nil
}

func (s *Service) Search(args SearchArgs) (search.SearchResponse, error) {
	root, err := s.Store.Authorized(args.Root)
	if err != nil {
		return search.SearchResponse{}, err
	}
	var pattern *regexp.Regexp
	if args.UseRegex && args.Query != "" {
		p := args.Query
		if !args.CaseSensitive {
			p = "(?i)" + p
		}
		pattern, err = regexp.Compile(p)
		if err != nil {
			return search.SearchResponse{}, apperr.New("invalid_query", "Invalid pattern: "+err.Error())
		}
	}
	cancel := &search.CancelFlag{}
	win := WindowOrMain(args.Window)
	s.mu.Lock()
	if old, ok := s.searchCancels[win]; ok {
		old.Cancel()
	}
	s.searchCancels[win] = cancel
	s.mu.Unlock()
	res := search.Search(root, args.Query, args.CaseSensitive, pattern, args.DirFilter, args.TagFilter, cancel)
	s.mu.Lock()
	if cur, ok := s.searchCancels[win]; ok && cur == cancel {
		delete(s.searchCancels, win)
	}
	s.mu.Unlock()
	return res, nil
}

func (s *Service) SearchCancel(window string) {
	win := WindowOrMain(window)
	s.mu.Lock()
	if c, ok := s.searchCancels[win]; ok {
		c.Cancel()
		delete(s.searchCancels, win)
	}
	s.mu.Unlock()
}

func (s *Service) FilesList(root string) (search.FileListResponse, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.FileListResponse{}, err
	}
	return search.ListMarkdownFiles(r), nil
}

func (s *Service) TagsList(root string) ([]search.TagCount, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return nil, err
	}
	return search.ExtractTags(r), nil
}

func (s *Service) Graph(root string) (search.GraphResponse, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.GraphResponse{}, err
	}
	return search.BuildGraph(r), nil
}

func (s *Service) RenameTag(root, oldTag, newTag string) (search.RenameTagResult, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.RenameTagResult{}, err
	}
	return search.RenameTag(r, oldTag, newTag)
}

func (s *Service) WikiPreview(root, oldPath, newPath string) (search.WikilinkPreview, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.WikilinkPreview{}, err
	}
	oldName := filepath.Base(oldPath)
	newName := filepath.Base(newPath)
	if oldName == "" || newName == "" || oldName == newName {
		return search.WikilinkPreview{Files: []search.WikilinkFilePreview{}}, nil
	}
	updates, trunc := search.CollectWikilinkUpdates(r, oldName, newName, map[string]bool{})
	files := make([]search.WikilinkFilePreview, 0, len(updates))
	total := 0
	for _, u := range updates {
		p := u[0].(string)
		n := u[2].(int)
		files = append(files, search.WikilinkFilePreview{Path: p, Name: filepath.Base(p), Links: n})
		total += n
	}
	return search.WikilinkPreview{Files: files, TotalLinks: total, Truncated: trunc}, nil
}

func (s *Service) WikiApply(root, oldPath, newPath string, skipPaths []string) (search.WikilinkApplyResult, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.WikilinkApplyResult{}, err
	}
	oldName := filepath.Base(oldPath)
	newName := filepath.Base(newPath)
	if oldName == "" || newName == "" || oldName == newName {
		return search.WikilinkApplyResult{}, nil
	}
	skip := map[string]bool{}
	for _, p := range skipPaths {
		skip[p] = true
	}
	updates, trunc := search.CollectWikilinkUpdates(r, oldName, newName, skip)
	fu, lu := 0, 0
	for _, u := range updates {
		p := u[0].(string)
		content := u[1].(string)
		n := u[2].(int)
		if err := paths.AtomicWrite(p, []byte(content)); err == nil {
			fu++
			lu += n
		}
	}
	return search.WikilinkApplyResult{FilesUpdated: fu, LinksUpdated: lu, Truncated: trunc}, nil
}

func (s *Service) Replace(args ReplaceArgs) (search.ReplaceResult, error) {
	root, err := s.Store.Authorized(args.Root)
	if err != nil {
		return search.ReplaceResult{}, err
	}
	return search.ReplaceInFilesSync(root, args.Query, args.Replacement, args.CaseSensitive, args.UseRegex, args.Paths)
}

func (s *Service) Watch(path, window string) (string, error) {
	win := WindowOrMain(window)
	cp, err := s.Store.Authorized(path)
	if err != nil {
		return "", err
	}
	return s.Watcher.Watch(cp, win)
}

func (s *Service) Unwatch(path, window string) {
	cp, err := store.Canonical(path)
	if err != nil {
		cp = filepath.Clean(path)
	}
	s.Watcher.Unwatch(cp, WindowOrMain(window))
}

func (s *Service) MarkdownRender(content string) (string, error) {
	return markdown.Render(content)
}

func (s *Service) TypstSvg(path, content string) (TypstSvgResult, error) {
	if path != "" {
		if cp, err := s.Store.Authorized(path); err == nil {
			path = cp
		} else {
			return TypstSvgResult{}, err
		}
	}
	out, err := typst.CompileIn(content, "svg", path)
	if err != nil {
		return TypstSvgResult{}, err
	}
	svg := ""
	if out.SVG != nil {
		svg = *out.SVG
	}
	diags := out.Diagnostics
	if diags == nil {
		diags = []typst.Diagnostic{}
	}
	return TypstSvgResult{SVG: svg, Diagnostics: diags}, nil
}

func (s *Service) TypstPdf(path, content string) ([]byte, error) {
	if path != "" {
		if cp, err := s.Store.Authorized(path); err == nil {
			path = cp
		} else {
			return nil, err
		}
	}
	out, err := typst.CompileIn(content, "pdf", path)
	if err != nil {
		return nil, err
	}
	if out.PDF == nil {
		if len(out.Diagnostics) > 0 {
			return nil, fmt.Errorf("%s", out.Diagnostics[0].Message)
		}
		return nil, fmt.Errorf("Typst produced no PDF")
	}
	return out.PDF, nil
}

func (s *Service) TypstStatus() ToolStatus {
	v, err := typst.Version()
	if err != nil {
		return ToolStatus{Available: false}
	}
	return ToolStatus{Available: true, Version: &v}
}

func (s *Service) TypstExportPdf(path, content, dest string) (string, error) {
	if !strings.EqualFold(filepath.Ext(dest), ".pdf") {
		return "", apperr.New("invalid_path", "Destination must end in .pdf")
	}
	if path != "" {
		cp, err := s.Store.Authorized(path)
		if err != nil {
			return "", err
		}
		path = cp
	}
	target, err := s.authorizeSafeDest(dest)
	if err != nil {
		return "", err
	}
	out, err := typst.CompileIn(content, "pdf", path)
	if err != nil {
		return "", err
	}
	if out.PDF == nil {
		if len(out.Diagnostics) > 0 {
			return "", fmt.Errorf("%s", out.Diagnostics[0].Message)
		}
		return "", fmt.Errorf("Typst produced no PDF (see Diagnostics)")
	}
	if len(out.PDF) > paths.MaxWriteBytes {
		return "", apperr.New("too_large", "Generated PDF exceeds the 100 MiB limit")
	}
	if err := paths.AtomicWrite(target, out.PDF); err != nil {
		return "", apperr.New("io", err.Error())
	}
	return target, nil
}

func (s *Service) PandocStatus() ToolStatus {
	v := pandoc.Version()
	if v == nil {
		return ToolStatus{Available: false}
	}
	return ToolStatus{Available: true, Version: v}
}

func (s *Service) PandocConvert(mdText, to, outputPath string) error {
	target, err := s.authorizeSafeDest(outputPath)
	if err != nil {
		return err
	}
	return pandoc.ConvertMarkdown(mdText, to, target)
}

func (s *Service) PandocImport(inputPath, from string) (pandoc.ImportResult, error) {
	cp, err := s.Store.Authorized(inputPath)
	if err != nil {
		return pandoc.ImportResult{}, err
	}
	return pandoc.Import(cp, from)
}

func (s *Service) PandocEngines() map[string]bool {
	return pandoc.Engines()
}

func (s *Service) ProofStatus() proofing.ProofStatus {
	return proofing.Status()
}

func (s *Service) SpellCheck(text, lang string) []proofing.SpellIssue {
	return proofing.SpellCheck(text, lang)
}

func (s *Service) LanguageToolCheck(text, lang string) []proofing.WritingIssue {
	if len(text) > 64*1024 {
		text = text[:64*1024]
	}
	return proofing.LanguageToolCheck(text, lang)
}

func (s *Service) LintMarkdown(root, text string) []proofing.WritingIssue {
	if strings.TrimSpace(root) != "" {
		if r, err := s.Store.Authorized(root); err == nil {
			root = r
		} else {
			root = ""
		}
	}
	return proofing.LintMarkdown(root, text)
}

func (s *Service) LintTypst(text string) []proofing.WritingIssue {
	return proofing.LintTypst(text)
}

func (s *Service) Readability(text string) proofing.Readability {
	if len(text) > 512*1024 {
		text = text[:512*1024]
	}
	return proofing.ReadabilityScores(text)
}

func (s *Service) BibKeys(root string) ([]string, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return nil, err
	}
	entries, _, _ := bib.Library(r)
	keys := make([]string, 0, len(entries))
	seen := map[string]bool{}
	for _, e := range entries {
		if !seen[e.Key] {
			seen[e.Key] = true
			keys = append(keys, e.Key)
		}
	}
	sort.Strings(keys)
	if len(keys) > 2000 {
		keys = keys[:2000]
	}
	return keys, nil
}

func (s *Service) FileTargetGet(path string) int {
	return s.Store.FileTargetGet(path)
}

func (s *Service) FileTargetSet(path string, words int) error {
	cp, err := s.Store.Authorized(path)
	if err != nil {
		return err
	}
	return s.Store.FileTargetSet(cp, words)
}

func (s *Service) PandocConvertAdvanced(mdText, to, outputPath string, opts pandoc.ConvertOptions) error {
	target, err := s.authorizeSafeDest(outputPath)
	if err != nil {
		return err
	}
	resolveOpt := func(p string) (string, error) {
		if strings.TrimSpace(p) == "" {
			return "", nil
		}
		return s.Store.Authorized(p)
	}
	var err2 error
	if opts.Template, err2 = resolveOpt(opts.Template); err2 != nil {
		return err2
	}
	if opts.CSL, err2 = resolveOpt(opts.CSL); err2 != nil {
		return err2
	}
	if opts.Defaults, err2 = resolveOpt(opts.Defaults); err2 != nil {
		return err2
	}
	for i, b := range opts.Bibliography {
		if opts.Bibliography[i], err2 = resolveOpt(b); err2 != nil {
			return err2
		}
	}
	return pandoc.ConvertAdvanced(mdText, to, target, opts)
}

type CitationsResult struct {
	Citations      []bib.FormattedCitation `json:"citations"`
	Bibliographies []string               `json:"bibliographies"`
	Truncated      bool                   `json:"truncated"`
}

func (s *Service) CitationsFormat(root string, keys []string, style string) (CitationsResult, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return CitationsResult{}, err
	}
	cites, bibs, trunc := bib.FormatCitationsForKeys(r, keys, style)
	return CitationsResult{Citations: cites, Bibliographies: bibs, Truncated: trunc}, nil
}

func (s *Service) BibFiles(root string) ([]string, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return nil, err
	}
	files, _ := bib.BibFiles(r)
	return files, nil
}

type ProjectLocateResult struct {
	Root       string              `json:"root"`
	Descriptor *project.Descriptor `json:"descriptor"`
}

func (s *Service) ProjectRead(root string) (*project.Descriptor, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return nil, err
	}
	return project.Read(r)
}

func (s *Service) ProjectSave(root string, desc project.Descriptor) error {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return err
	}
	return project.Write(r, desc)
}

func (s *Service) ProjectCombine(root string) (project.CombineResult, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return project.CombineResult{}, err
	}
	return project.Combine(r)
}

func (s *Service) ProjectLocate(path string) (ProjectLocateResult, error) {
	cp, err := s.Store.Authorized(path)
	if err != nil {
		// Unopened files can still belong to a project: resolve canonically.
		if cp2, err2 := store.Canonical(path); err2 == nil {
			cp = cp2
		} else {
			return ProjectLocateResult{}, err
		}
	}
	root, desc, err := project.Locate(cp)
	if err != nil {
		return ProjectLocateResult{}, err
	}
	if desc == nil {
		return ProjectLocateResult{}, nil
	}
	return ProjectLocateResult{Root: root, Descriptor: desc}, nil
}

func (s *Service) ImagesSave(dir, name, b64 string) (string, error) {
	if name == "" || strings.ContainsAny(name, `/\`) || name == "." || name == ".." {
		return "", apperr.New("invalid_path", "Invalid filename")
	}
	d, err := s.Store.Authorized(dir)
	if err != nil {
		return "", err
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		data, err = base64.URLEncoding.DecodeString(b64)
		if err != nil {
			return "", apperr.New("image", err.Error())
		}
	}
	if len(data) > 20*1024*1024 {
		return "", apperr.New("too_large", "Image exceeds 20 MB")
	}
	target := filepath.Join(d, name)
	f, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return "", err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(target)
		return "", err
	}
	_ = f.Sync()
	_ = f.Close()
	return target, nil
}

func (s *Service) ImagesRead(id, source string) (map[string]string, error) {
	s.Store.Mu.Lock()
	var docP *store.Document
	for i := range s.Store.Session.Documents {
		if s.Store.Session.Documents[i].ID == id {
			d := s.Store.Session.Documents[i]
			docP = &d
			break
		}
	}
	s.Store.Mu.Unlock()
	if docP == nil || docP.Path == nil {
		return nil, apperr.New("missing", "Document missing")
	}
	baseDir, err := store.Canonical(filepath.Dir(*docP.Path))
	if err != nil {
		return nil, err
	}
	cand := filepath.Join(baseDir, source)
	clean, err := store.Canonical(cand)
	if err != nil {
		return nil, err
	}
	allowed := paths.IsWithinBase(baseDir, clean)
	if !allowed {
		if _, err := s.Store.Authorized(clean); err == nil {
			allowed = true
		}
	}
	if !allowed {
		return nil, apperr.New("unauthorized", "Image outside the document folder")
	}
	mime := pandoc.MimeFor(clean)
	if mime == "" {
		return nil, apperr.New("unsupported", "Unsupported image")
	}
	st, err := os.Stat(clean)
	if err != nil {
		return nil, apperr.New("missing", err.Error())
	}
	if st.Size() > 20*1024*1024 {
		return nil, apperr.New("too_large", "Image exceeds 20 MB")
	}
	b, err := os.ReadFile(clean)
	if err != nil {
		return nil, apperr.New("io", err.Error())
	}
	return map[string]string{"dataUrl": "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b)}, nil
}

func (s *Service) ExportHtml(path, htmlStr string) error {
	cp, err := s.Store.Authorized(path)
	if err != nil {
		target, err2 := s.authorizeSafeDest(path)
		if err2 != nil {
			return err
		}
		cp = target
	}
	s.Store.Mu.Lock()
	for _, d := range s.Store.Session.Documents {
		if d.Path != nil && *d.Path == cp {
			s.Store.Mu.Unlock()
			return apperr.New("already_open", "Export destination is an open document")
		}
	}
	s.Store.Mu.Unlock()
	return paths.AtomicWrite(cp, []byte(htmlStr))
}

func (s *Service) PtyCreate(cwd *string, cols, rows int) (uint64, error) {
	var c *string
	if cwd != nil && *cwd != "" {
		cp, err := s.Store.Authorized(*cwd)
		if err != nil {
			return 0, err
		}
		c = &cp
	}
	return s.Pty.Create(c, cols, rows)
}

func (s *Service) PtySnapshot(id, known uint64) (PtySnapshot, error) {
	snap, err := s.Pty.Snapshot(id, known)
	if err != nil {
		return PtySnapshot{}, err
	}
	cells := make([]PtyCell, len(snap.Cells))
	for i, c := range snap.Cells {
		cells[i] = PtyCell{Ch: string(c.Ch), Fg: c.Fg, Bg: c.Bg, Bold: c.Bold, Italic: c.Italic, Underline: c.Underline, Inverse: c.Inverse, Dim: c.Dim}
	}
	return PtySnapshot{
		Generation: snap.Generation, Changed: snap.Changed, Cols: snap.Cols, Rows: snap.Rows,
		Cells: cells, CursorRow: snap.CursorRow, CursorCol: snap.CursorCol,
		CursorVisible: snap.CursorVisible, Exited: snap.Exited, Title: snap.Title,
		DisplayOffset: snap.DisplayOffset, ScrollbackLen: snap.ScrollbackLen,
	}, nil
}

func (s *Service) ToolchainStatus(name string) toolchain.ToolStatus {
	return toolchain.Check(name)
}

func (s *Service) ToolchainDownload(name string) (toolchain.ToolStatus, error) {
	return toolchain.Download(name)
}

func (s *Service) ToolchainEnsure() []toolchain.ToolStatus {
	return toolchain.Ensure()
}

func (s *Service) HostShell() (string, error) {
	p, _ := host.Shell()
	return p, nil
}

func (s *Service) HostTypst() (string, error) {
	return host.LookupBin("typst")
}

func (s *Service) HostPandoc() (string, error) {
	return host.LookupBin("pandoc")
}

func (s *Service) OsOpenFiles(pathsList []string) {
	var clean []string
	for _, p := range pathsList {
		if cp, err := s.Store.AuthorizeFile(p); err == nil {
			clean = append(clean, cp)
		}
	}
	if len(clean) == 0 {
		return
	}
	s.mu.Lock()
	s.pendingFiles = append(s.pendingFiles, clean...)
	s.mu.Unlock()
	for _, p := range clean {
		select {
		case s.EventCh <- watch.Event{Path: "open-files:" + p}:
		default:
		}
	}
}

func (s *Service) OsPendingFiles() []string {
	s.mu.Lock()
	out := append([]string{}, s.pendingFiles...)
	s.pendingFiles = []string{}
	s.mu.Unlock()
	if out == nil {
		out = []string{}
	}
	return out
}

func (s *Service) MermaidFix(code string) map[string]interface{} {
	trimmed := strings.TrimSpace(code)
	fixed := trimmed
	if fixed != "" && !strings.HasPrefix(fixed, "flowchart") && !strings.HasPrefix(fixed, "graph") &&
		!strings.HasPrefix(fixed, "sequenceDiagram") && !strings.HasPrefix(fixed, "classDiagram") &&
		!strings.HasPrefix(fixed, "stateDiagram") && !strings.HasPrefix(fixed, "erDiagram") &&
		!strings.HasPrefix(fixed, "gantt") && !strings.HasPrefix(fixed, "pie") {
		fixed = "flowchart TD\n  " + strings.ReplaceAll(fixed, "\n", "\n  ")
	}
	return map[string]interface{}{"fixed": fixed, "changed": fixed != code}
}

func (s *Service) TransferCreate(document store.Document, target, window string) (map[string]string, error) {
	win := WindowOrMain(window)
	if target == "" {
		target = "doc-" + NewID()
	}
	tok := NewID()
	s.mu.Lock()
	s.transfers[tok] = TransferRec{Document: document.ID, Source: win, Target: target, Token: tok}
	s.mu.Unlock()
	s.Store.Mu.Lock()
	for i := range s.Store.Session.Documents {
		if s.Store.Session.Documents[i].ID == document.ID {
			s.Store.Session.Documents[i].Owner = target
			break
		}
	}
	_ = s.Store.Persist()
	s.Store.Mu.Unlock()
	return map[string]string{"token": tok, "target": target}, nil
}

func (s *Service) TransferReceive(token, window string) (store.Document, error) {
	win := WindowOrMain(window)
	s.mu.Lock()
	t, ok := s.transfers[token]
	s.mu.Unlock()
	if !ok || t.Target != win {
		return store.Document{}, apperr.New("transfer", "Transfer expired")
	}
	s.Store.Mu.Lock()
	defer s.Store.Mu.Unlock()
	for _, d := range s.Store.Session.Documents {
		if d.ID == t.Document {
			return d, nil
		}
	}
	return store.Document{}, apperr.New("missing", "Document no longer exists")
}

func (s *Service) TransferAck(token, window string) error {
	win := WindowOrMain(window)
	s.mu.Lock()
	t, ok := s.transfers[token]
	if ok && t.Target == win {
		delete(s.transfers, token)
	}
	s.mu.Unlock()
	if !ok {
		return apperr.New("transfer", "Transfer expired")
	}
	return nil
}

func (s *Service) QuitRequest() []string {
	s.Store.Mu.Lock()
	wins := map[string]bool{}
	for _, d := range s.Store.Session.Documents {
		wins[d.Owner] = true
	}
	for k := range s.Store.Session.ActiveByWindow {
		wins[k] = true
	}
	if len(wins) == 0 {
		wins["main"] = true
	}
	s.Store.Mu.Unlock()
	s.mu.Lock()
	s.quitPending = wins
	s.mu.Unlock()
	out := make([]string, 0, len(wins))
	for k := range wins {
		out = append(out, k)
	}
	return out
}

func (s *Service) QuitReady(window string) bool {
	win := WindowOrMain(window)
	s.mu.Lock()
	delete(s.quitPending, win)
	empty := len(s.quitPending) == 0
	s.mu.Unlock()
	if empty {
		s.Store.Mu.Lock()
		_ = s.Store.Persist()
		s.Store.Mu.Unlock()
	}
	return empty
}

func (s *Service) QuitCancel() {
	s.mu.Lock()
	s.quitPending = map[string]bool{}
	s.mu.Unlock()
}
