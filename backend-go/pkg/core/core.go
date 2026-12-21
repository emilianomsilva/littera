package core

import (
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"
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
	"littera-go/pkg/tinymist"
	"littera-go/pkg/toolchain"
	"littera-go/pkg/typst"
	"littera-go/pkg/watch"
)

type BootstrapState struct {
	Documents     []store.Document `json:"documents"`
	ActiveID      *string          `json:"activeId"`
	Workspace     *string          `json:"workspace"`
	Workspaces    []string         `json:"workspaces"`
	ThemeID       string           `json:"themeId"`
	Language      string           `json:"language"`
	OpenTabs      []string         `json:"openTabs"`
	PaneState     *store.PaneState `json:"paneState,omitempty"`
	WritingGoal   int              `json:"writingGoal"`
	RecoveryError *string          `json:"recoveryError"`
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
	Fg        *string `json:"fg,omitempty"`
	Bg        *string `json:"bg,omitempty"`
	Bold      bool    `json:"bold,omitempty"`
	Italic    bool    `json:"italic,omitempty"`
	Underline bool    `json:"underline,omitempty"`
	Inverse   bool    `json:"inverse,omitempty"`
	Dim       bool    `json:"dim,omitempty"`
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

type typstJob struct {
	ctx    context.Context
	cancel context.CancelFunc
}

type scanFlight struct {
	done  chan struct{}
	value any
}

type Service struct {
	mu            sync.Mutex
	scanMu        sync.Mutex
	scanFlights   map[string]*scanFlight
	Store         *store.Store
	Pty           *pty.Manager
	Watcher       *watch.Hub
	EventCh       chan watch.Event
	done          chan struct{}
	searchCancels map[string]*search.CancelFlag
	typstJobs     map[string]*typstJob
	lspMu         sync.Mutex
	lspClients    map[string]*tinymist.Client
	analysis      *analysisCache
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
	s := &Service{
		Store:         st,
		Pty:           pty.NewManager(),
		Watcher:       watch.NewHub(ev),
		EventCh:       ev,
		done:          make(chan struct{}),
		searchCancels: map[string]*search.CancelFlag{},
		typstJobs:     map[string]*typstJob{},
		lspClients:    map[string]*tinymist.Client{},
		analysis:      newAnalysisCache(workspaceTTL),
		transfers:     map[string]TransferRec{},
		quitPending:   map[string]bool{},
	}
	s.Watcher.SetOnEvent(func(watch.Event) {
		s.InvalidateAnalysis()
	})
	s.Pty.SetOnChange(func(id, generation uint64) {
		s.emitEvent(watch.Event{Kind: "pty", PtyID: id, Generation: generation})
	})
	return s
}

// emitEvent delivers a non-blocking event to EventCh; it is safe if called
// concurrently with Shutdown closing the channel.
func (s *Service) emitEvent(ev watch.Event) {
	defer func() { _ = recover() }()
	select {
	case <-s.done:
		return
	default:
	}
	select {
	case s.EventCh <- ev:
	default:
		// Coalesced notifications are best-effort; consumers poll as fallback.
	}
}

// Shutdown flushes session state, terminates PTYs, stops file watchers, and closes EventCh.
func (s *Service) Shutdown() {
	s.shutdownOnce.Do(func() {
		close(s.done)
		s.Pty.CloseAll()
		s.Watcher.CleanupAll()
		s.mu.Lock()
		if job := s.typstJobs["main"]; job != nil {
			job.cancel()
		}
		s.mu.Unlock()
		s.lspMu.Lock()
		clients := s.lspClients
		s.lspClients = map[string]*tinymist.Client{}
		s.lspMu.Unlock()
		for _, c := range clients {
			_ = c.Close()
		}
		_ = s.Store.Close()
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
	s.Store.SchedulePersist()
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
	s.Store.SchedulePersist()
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
	s.Store.SchedulePersist()
	s.Store.Mu.Unlock()
	s.Watcher.Transfer(oldCanon, newCanon)
	s.InvalidateAnalysis()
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
	s.Store.SchedulePersist()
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
	s.Store.SchedulePersist()
	return nil
}

func (s *Service) DocSave(document store.Document, destination *string, force bool, window string) (store.Document, error) {
	saved, err := s.Store.Save(document, WindowOrMain(window), destination, force)
	if err == nil {
		s.InvalidateAnalysis()
	}
	return saved, err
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
	s.Store.SchedulePersist()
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
	s.Store.SchedulePersist()
	return nil
}

// --- documents (continued) ---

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
	s.Store.SchedulePersist()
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
	s.Store.SchedulePersist()
	return nil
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
	s.Store.SchedulePersist()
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

func (s *Service) InvalidateAnalysis() {
	if s.analysis != nil {
		s.analysis.clear()
	}
}

// cachedCompute returns a cached derived value or computes it once even when
// several requests for the same key arrive concurrently (no duplicate scans).
func (s *Service) cachedCompute(key string, compute func() any) any {
	if v, ok := s.analysis.get(key); ok {
		return v
	}
	s.scanMu.Lock()
	if s.scanFlights == nil {
		s.scanFlights = map[string]*scanFlight{}
	}
	if flight, ok := s.scanFlights[key]; ok {
		s.scanMu.Unlock()
		<-flight.done
		return flight.value
	}
	flight := &scanFlight{done: make(chan struct{})}
	s.scanFlights[key] = flight
	s.scanMu.Unlock()

	value := compute()
	s.analysis.set(key, value)

	s.scanMu.Lock()
	flight.value = value
	delete(s.scanFlights, key)
	close(flight.done)
	s.scanMu.Unlock()
	return value
}

// workspaceFileScan returns the file listing and note paths for root from one
// recursive directory walk, shared by FilesList and TagsList.
func (s *Service) workspaceFileScan(root string) (search.FileListResponse, []string) {
	hit := s.cachedCompute("filescan:"+root, func() any {
		files, notePaths := search.ScanWorkspaceFiles(root)
		s.analysis.set("files:"+root, files)
		return workspaceFileScanResult{files: files, notePaths: notePaths}
	}).(workspaceFileScanResult)
	return hit.files, hit.notePaths
}

type workspaceFileScanResult struct {
	files     search.FileListResponse
	notePaths []string
}

func (s *Service) FilesList(root string) (search.FileListResponse, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.FileListResponse{}, err
	}
	res, _ := s.workspaceFileScan(r)
	return res, nil
}

func (s *Service) TagsList(root string) ([]search.TagCount, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return nil, err
	}
	res := s.cachedCompute("tags:"+r, func() any {
		_, notePaths := s.workspaceFileScan(r)
		return search.ExtractTagsFromFiles(notePaths)
	}).([]search.TagCount)
	return res, nil
}

func (s *Service) Graph(root string) (search.GraphResponse, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.GraphResponse{}, err
	}
	key := "graph:" + r
	if v, ok := s.analysis.get(key); ok {
		return v.(search.GraphResponse), nil
	}
	res := search.BuildGraph(r)
	s.analysis.set(key, res)
	return res, nil
}

func (s *Service) RenameTag(root, oldTag, newTag string) (search.RenameTagResult, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return search.RenameTagResult{}, err
	}
	res, err := search.RenameTag(r, oldTag, newTag)
	if err == nil {
		s.InvalidateAnalysis()
	}
	return res, err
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
	if fu > 0 {
		s.InvalidateAnalysis()
	}
	return search.WikilinkApplyResult{FilesUpdated: fu, LinksUpdated: lu, Truncated: trunc}, nil
}

func (s *Service) Replace(args ReplaceArgs) (search.ReplaceResult, error) {
	root, err := s.Store.Authorized(args.Root)
	if err != nil {
		return search.ReplaceResult{}, err
	}
	res, err := search.ReplaceInFilesSync(root, args.Query, args.Replacement, args.CaseSensitive, args.UseRegex, args.Paths)
	if err == nil && res.FilesUpdated > 0 {
		s.InvalidateAnalysis()
	}
	return res, err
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

type typstCompileTarget struct {
	DocPath  string
	Root     string
	MainPath string
	Overlays map[string]string
}

// resolveTypstTarget finds the effective Typst compile target for a document.
// When the document belongs to an authorized publication project with a Main
// file configured, compilation targets that main file while overlaying unsaved
// open buffers (within the project root) via a shadow tree.
func (s *Service) resolveTypstTarget(path, content string) (typstCompileTarget, error) {
	t := typstCompileTarget{}
	if path != "" {
		cp, err := s.Store.Authorized(path)
		if err != nil {
			return t, err
		}
		t.DocPath = cp
	}
	overlays := map[string]string{}
	s.Store.Mu.Lock()
	for _, d := range s.Store.Session.Documents {
		if d.Path != nil && d.Text != d.SavedText && len(d.Text) <= paths.MaxWriteBytes {
			overlays[*d.Path] = d.Text
		}
	}
	s.Store.Mu.Unlock()
	if t.DocPath != "" {
		overlays[t.DocPath] = content
		if root, desc, err := project.Locate(t.DocPath); err == nil && desc != nil && root != "" && desc.Main != "" {
			// Only compile project-wide when the project root itself is authorized.
			if _, aerr := s.Store.Authorized(root); aerr == nil {
				mainPath, merr := project.MainFile(root, desc)
				if merr != nil {
					return t, apperr.New("invalid_path", "Project main file: "+merr.Error())
				}
				if mainPath != "" {
					t.Root = root
					t.MainPath = mainPath
				}
			}
		}
	}
	if t.Root != "" {
		filtered := map[string]string{}
		for p, txt := range overlays {
			if paths.IsWithinBase(t.Root, p) {
				filtered[p] = txt
			}
		}
		overlays = filtered
	}
	t.Overlays = overlays
	return t, nil
}

func (s *Service) compileTypstTarget(ctx context.Context, t typstCompileTarget, content, format string, opts typst.Options) (typst.TypstOutput, error) {
	if t.Root != "" && t.MainPath != "" {
		return typst.CompileProjectContext(ctx, t.MainPath, t.Root, t.Overlays, format, opts)
	}
	return typst.CompileInOptions(ctx, content, format, t.DocPath, opts)
}

func (s *Service) TypstSvg(path, content string) (TypstSvgResult, error) {
	target, err := s.resolveTypstTarget(path, content)
	if err != nil {
		return TypstSvgResult{}, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	job := &typstJob{ctx: ctx, cancel: cancel}
	s.mu.Lock()
	if old := s.typstJobs["main"]; old != nil {
		old.cancel()
	}
	s.typstJobs["main"] = job
	s.mu.Unlock()
	defer func() {
		cancel()
		s.mu.Lock()
		if s.typstJobs["main"] == job {
			delete(s.typstJobs, "main")
		}
		s.mu.Unlock()
	}()
	out, err := s.compileTypstTarget(ctx, target, content, "svg", typst.Options{})
	if err != nil {
		if ctx.Err() != nil {
			return TypstSvgResult{}, apperr.New("cancelled", "Typst compile cancelled")
		}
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
	target, err := s.resolveTypstTarget(path, content)
	if err != nil {
		return nil, err
	}
	out, err := s.compileTypstTarget(context.Background(), target, content, "pdf", typst.Options{})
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
	target, err := s.resolveTypstTarget(path, content)
	if err != nil {
		return "", err
	}
	destPath, err := s.authorizeSafeDest(dest)
	if err != nil {
		return "", err
	}
	out, err := s.compileTypstTarget(context.Background(), target, content, "pdf", typst.Options{})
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
	if err := paths.AtomicWrite(destPath, out.PDF); err != nil {
		return "", apperr.New("io", err.Error())
	}
	return destPath, nil
}

// TypstExportPages exports one or more Typst pages as SVG or PNG. For a
// single-page document the exact destination path is used; multi-page export
// writes sibling files suffixed -01, -02, ... next to the chosen destination.
func (s *Service) TypstExportPages(path, content, dest, format string, ppi int) ([]string, error) {
	format = strings.ToLower(strings.TrimSpace(format))
	if format != "svg" && format != "png" {
		return nil, apperr.New("invalid_query", "Unsupported page format (use svg or png)")
	}
	ext := "." + format
	if !strings.EqualFold(filepath.Ext(dest), ext) {
		return nil, apperr.New("invalid_path", "Destination must end in "+ext)
	}
	target, err := s.resolveTypstTarget(path, content)
	if err != nil {
		return nil, err
	}
	destPath, err := s.authorizeSafeDest(dest)
	if err != nil {
		return nil, err
	}
	if ppi <= 0 {
		ppi = 144
	}
	if ppi < 36 {
		ppi = 36
	}
	if ppi > 600 {
		ppi = 600
	}
	out, err := s.compileTypstTarget(context.Background(), target, content, format, typst.Options{PPI: ppi})
	if err != nil {
		return nil, err
	}
	var pages [][]byte
	if format == "svg" {
		for _, svg := range out.SVGs {
			pages = append(pages, []byte(svg))
		}
		if len(pages) == 0 && out.SVG != nil {
			pages = append(pages, []byte(*out.SVG))
		}
	} else {
		pages = out.PNG
	}
	if len(pages) == 0 {
		if len(out.Diagnostics) > 0 {
			return nil, fmt.Errorf("%s", out.Diagnostics[0].Message)
		}
		return nil, fmt.Errorf("Typst produced no %s pages", strings.ToUpper(format))
	}
	base := strings.TrimSuffix(destPath, ext)
	outPaths := make([]string, 0, len(pages))
	for i, page := range pages {
		dst := destPath
		if len(pages) > 1 {
			dst = fmt.Sprintf("%s-%02d%s", base, i+1, ext)
		}
		// Re-authorize every generated sibling (parent already authorized).
		safeDst, err := s.authorizeSafeDest(dst)
		if err != nil {
			return outPaths, err
		}
		if len(page) > paths.MaxWriteBytes {
			return outPaths, apperr.New("too_large", "Generated page exceeds the 100 MiB limit")
		}
		if err := paths.AtomicWrite(safeDst, page); err != nil {
			return outPaths, apperr.New("io", err.Error())
		}
		outPaths = append(outPaths, safeDst)
	}
	return outPaths, nil
}

// --- Optional tinymist (Typst language server) integration ---

func tinymistCommand() (string, []string, error) {
	args := []string{"lsp"}
	if raw := strings.TrimSpace(os.Getenv("LITTERA_TINYMIST_ARGS")); raw != "" {
		args = strings.Fields(raw)
	}
	bin := strings.TrimSpace(os.Getenv("LITTERA_TINYMIST_BIN"))
	if bin == "" {
		if p, err := host.LookupBin("tinymist"); err == nil {
			return p, args, nil
		}
		// Fallback for desktop launches whose PATH omits ~/.local/bin.
		if home, herr := os.UserHomeDir(); herr == nil && home != "" {
			for _, name := range []string{"tinymist", "tinymist.exe"} {
				candidate := filepath.Join(home, ".local", "bin", name)
				if st, serr := os.Stat(candidate); serr == nil && !st.IsDir() {
					return candidate, args, nil
				}
			}
		}
		return "", nil, apperr.New("not_found", "tinymist (Typst LSP) not found on PATH or ~/.local/bin/tinymist; install it to enable Typst completion, hover, go-to-definition and formatting")
	}
	p, err := exec.LookPath(bin)
	if err != nil {
		return "", nil, apperr.New("not_found", "tinymist binary not found: "+bin)
	}
	return p, args, nil
}

func (s *Service) TypstLspStatus() ToolStatus {
	bin, _, err := tinymistCommand()
	if err != nil {
		return ToolStatus{Available: false}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, bin, "--version").Output()
	if err != nil {
		return ToolStatus{Available: true}
	}
	v := strings.TrimSpace(string(out))
	if idx := strings.IndexByte(v, '\n'); idx >= 0 {
		v = strings.TrimSpace(v[:idx])
	}
	if len(v) > 120 {
		v = v[:120]
	}
	if v == "" {
		return ToolStatus{Available: true}
	}
	return ToolStatus{Available: true, Version: &v}
}

func (s *Service) tinymistRootFor(path string) string {
	if root, desc, err := project.Locate(path); err == nil && desc != nil && root != "" {
		if _, aerr := s.Store.Authorized(root); aerr == nil {
			return root
		}
	}
	s.Store.Mu.Lock()
	roots := make([]string, 0, len(s.Store.Roots))
	for r := range s.Store.Roots {
		roots = append(roots, r)
	}
	s.Store.Mu.Unlock()
	best := ""
	for _, r := range roots {
		if paths.IsWithinBase(r, path) && len(r) > len(best) {
			best = r
		}
	}
	if best != "" {
		return best
	}
	return filepath.Dir(path)
}

func (s *Service) getTinymistClient(root string) (*tinymist.Client, error) {
	s.lspMu.Lock()
	defer s.lspMu.Unlock()
	if c := s.lspClients[root]; c != nil {
		return c, nil
	}
	bin, args, err := tinymistCommand()
	if err != nil {
		return nil, err
	}
	c := tinymist.New(bin, args, root)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if err := c.Start(ctx); err != nil {
		_ = c.Close()
		return nil, apperr.New("lsp", "Failed to start tinymist: "+err.Error())
	}
	s.lspClients[root] = c
	return c, nil
}

func (s *Service) typstLspPath(path string) (string, error) {
	if strings.TrimSpace(path) == "" {
		return "", apperr.New("invalid_path", "Open a saved Typst file to use tinymist")
	}
	cp, err := s.Store.Authorized(path)
	if err != nil {
		return "", err
	}
	return cp, nil
}

func (s *Service) TypstLspComplete(path, content string, line, character int) ([]tinymist.CompletionItem, error) {
	cp, err := s.typstLspPath(path)
	if err != nil {
		return nil, err
	}
	if line < 0 || character < 0 {
		return []tinymist.CompletionItem{}, nil
	}
	c, err := s.getTinymistClient(s.tinymistRootFor(cp))
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	items, err := c.Complete(ctx, cp, content, line, character)
	if err != nil {
		return nil, apperr.New("lsp", err.Error())
	}
	if items == nil {
		items = []tinymist.CompletionItem{}
	}
	return items, nil
}

func (s *Service) TypstLspHover(path, content string, line, character int) (string, error) {
	cp, err := s.typstLspPath(path)
	if err != nil {
		return "", err
	}
	if line < 0 || character < 0 {
		return "", nil
	}
	c, err := s.getTinymistClient(s.tinymistRootFor(cp))
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	text, err := c.Hover(ctx, cp, content, line, character)
	if err != nil {
		return "", apperr.New("lsp", err.Error())
	}
	return text, nil
}

func (s *Service) TypstLspDefinition(path, content string, line, character int) ([]tinymist.Location, error) {
	cp, err := s.typstLspPath(path)
	if err != nil {
		return nil, err
	}
	if line < 0 || character < 0 {
		return []tinymist.Location{}, nil
	}
	c, err := s.getTinymistClient(s.tinymistRootFor(cp))
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	locs, err := c.Definition(ctx, cp, content, line, character)
	if err != nil {
		return nil, apperr.New("lsp", err.Error())
	}
	if locs == nil {
		locs = []tinymist.Location{}
	}
	return locs, nil
}

func (s *Service) TypstLspFormat(path, content string) (string, error) {
	cp, err := s.typstLspPath(path)
	if err != nil {
		return "", err
	}
	c, err := s.getTinymistClient(s.tinymistRootFor(cp))
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	formatted, err := c.Format(ctx, cp, content)
	if err != nil {
		return "", apperr.New("lsp", err.Error())
	}
	if formatted == "" {
		formatted = content
	}
	return formatted, nil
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
	if err := pandoc.ConvertMarkdown(mdText, to, target); err != nil {
		return err
	}
	s.InvalidateAnalysis()
	return nil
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

type bibLibraryScan struct {
	entries   []bib.Entry
	files     []string
	truncated bool
}

// bibLibrary caches one recursive bibliography walk for BibKeys and BibFiles.
func (s *Service) bibLibrary(root string) bibLibraryScan {
	return s.cachedCompute("biblibrary:"+root, func() any {
		entries, files, truncated := bib.Library(root)
		return bibLibraryScan{entries: entries, files: files, truncated: truncated}
	}).(bibLibraryScan)
}

func (s *Service) BibKeys(root string) ([]string, error) {
	r, err := s.Store.Authorized(root)
	if err != nil {
		return nil, err
	}
	keys := s.cachedCompute("bibkeys:"+r, func() any {
		entries := s.bibLibrary(r).entries
		out := make([]string, 0, len(entries))
		seen := map[string]bool{}
		for _, e := range entries {
			if !seen[e.Key] {
				seen[e.Key] = true
				out = append(out, e.Key)
			}
		}
		sort.Strings(out)
		if len(out) > 2000 {
			out = out[:2000]
		}
		return out
	}).([]string)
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
	if err := pandoc.ConvertAdvanced(mdText, to, target, opts); err != nil {
		return err
	}
	s.InvalidateAnalysis()
	return nil
}

type CitationsResult struct {
	Citations      []bib.FormattedCitation `json:"citations"`
	Bibliographies []string                `json:"bibliographies"`
	Truncated      bool                    `json:"truncated"`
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
	files := s.cachedCompute("bibfiles:"+r, func() any {
		return s.bibLibrary(r).files
	}).([]string)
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
		s.emitEvent(watch.Event{Path: "open-files:" + p})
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
	s.Store.SchedulePersist()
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
		_ = s.Store.Flush()
	}
	return empty
}

func (s *Service) QuitCancel() {
	s.mu.Lock()
	s.quitPending = map[string]bool{}
	s.mu.Unlock()
}
