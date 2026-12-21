package watch

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"littera-go/pkg/paths"

	"github.com/fsnotify/fsnotify"
)

type Event struct {
	Path   string
	Window string

	// Kind is empty for filesystem events (Path holds the changed path).
	// Kind == "pty" signals that a PTY's screen generation advanced; PtyID
	// and Generation identify the session and its new generation.
	Kind       string
	PtyID      uint64
	Generation uint64
}

type sub struct {
	path    string
	isDir   bool
	windows map[string]bool
	watcher *fsnotify.Watcher
	stop    chan struct{}
}

type Hub struct {
	mu       sync.Mutex
	subs     map[string]*sub
	eventsCh chan<- Event
	onEvent  func(Event)
}

func NewHub(events chan<- Event) *Hub {
	return &Hub{subs: map[string]*sub{}, eventsCh: events}
}

// SetOnEvent registers an optional observer invoked for every filesystem event
// (before delivery to the EventCh). It must be non-blocking. Set it before Watch.
func (h *Hub) SetOnEvent(fn func(Event)) {
	h.mu.Lock()
	h.onEvent = fn
	h.mu.Unlock()
}

func (h *Hub) send(ev Event) {
	// The consumer may close eventsCh during shutdown while watcher goroutines
	// are still winding down; drop rather than panic the process.
	defer func() { _ = recover() }()
	select {
	case h.eventsCh <- ev:
	default:
	}
}

func addTree(w *fsnotify.Watcher, root string) error {
	if err := w.Add(root); err != nil {
		return err
	}
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return filepath.SkipDir
		}
		if p != root && isIgnored(p) {
			return filepath.SkipDir
		}
		_ = w.Add(p)
		return nil
	})
	return nil
}

func (h *Hub) Watch(path, window string) (string, error) {
	cp := filepath.Clean(path)
	h.mu.Lock()
	defer h.mu.Unlock()
	if s, ok := h.subs[cp]; ok {
		s.windows[window] = true
		return cp, nil
	}
	isDir := false
	if st, err := os.Stat(cp); err == nil && st.IsDir() {
		isDir = true
	}
	s := &sub{path: cp, isDir: isDir, windows: map[string]bool{window: true}, stop: make(chan struct{})}
	if w, err := fsnotify.NewWatcher(); err == nil {
		var addErr error
		if isDir {
			addErr = addTree(w, cp)
		} else {
			addErr = w.Add(filepath.Dir(cp))
		}
		if addErr == nil {
			s.watcher = w
			go h.loopNative(s, w)
			h.subs[cp] = s
			return cp, nil
		}
		_ = w.Close()
	}
	go h.loopPoll(s)
	h.subs[cp] = s
	return cp, nil
}

func (h *Hub) loopNative(s *sub, w *fsnotify.Watcher) {
	for {
		select {
		case <-s.stop:
			_ = w.Close()
			return
		case ev, ok := <-w.Events:
			if !ok {
				return
			}
			if ev.Op == fsnotify.Chmod || isIgnored(ev.Name) {
				continue
			}
			if s.isDir && ev.Op&fsnotify.Create != 0 {
				if st, err := os.Lstat(ev.Name); err == nil && st.IsDir() && st.Mode()&os.ModeSymlink == 0 {
					_ = addTree(w, ev.Name)
				}
			}
			match := false
			emitPath := s.path
			if s.isDir {
				if paths.IsWithinBase(s.path, ev.Name) {
					match = true
					emitPath = ev.Name
				}
			} else if filepath.Clean(ev.Name) == s.path {
				match = true
			}
			if match {
				h.emit(s, emitPath)
			}
		case <-w.Errors:
		}
	}
}

func (h *Hub) emit(s *sub, p string) {
	// Littera's own atomic writes (autosave, saves, exports) must not look like
	// external filesystem changes: otherwise every autosave clears analysis
	// caches and triggers a full tree/workspace rescan in the UI.
	if paths.IsRecentSelfWrite(p) {
		return
	}
	h.mu.Lock()
	wins := make([]string, 0, len(s.windows))
	for k := range s.windows {
		wins = append(wins, k)
	}
	observer := h.onEvent
	h.mu.Unlock()
	if observer != nil {
		observer(Event{Path: p})
	}
	for _, w := range wins {
		h.send(Event{Path: p, Window: w})
	}
}

func stamp(p string, recursive bool) string {
	h := sha256.New()
	var stack []string
	stack = append(stack, p)
	n := 0
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if isIgnored(cur) {
			continue
		}
		st, err := os.Lstat(cur)
		if err != nil {
			continue
		}
		if st.Mode()&os.ModeSymlink != 0 {
			continue
		}
		io.WriteString(h, cur)
		io.WriteString(h, fmt.Sprintf(":%d:", st.Size()))
		if m, err := st.ModTime().MarshalBinary(); err == nil {
			h.Write(m)
		}
		if recursive && st.IsDir() {
			entries, err := os.ReadDir(cur)
			if err != nil {
				continue
			}
			var names []string
			for _, e := range entries {
				names = append(names, filepath.Join(cur, e.Name()))
			}
			sort.Strings(names)
			stack = append(stack, names...)
		}
		n++
		if n >= 100000 {
			break
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}

func isIgnored(p string) bool {
	base := filepath.Base(p)
	return base == ".git" || base == "node_modules" || base == "target" || base == "dist" ||
		strings.HasPrefix(base, ".littera-tmp-") || strings.HasPrefix(base, ".littera-output-") || strings.HasPrefix(base, ".littera-atomic-")
}

func (h *Hub) loopPoll(s *sub) {
	prev := stamp(s.path, s.isDir)
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-t.C:
			next := stamp(s.path, s.isDir)
			if next != prev {
				prev = next
				if s.isDir {
					if paths.HasRecentSelfWriteUnder(s.path) {
						continue
					}
				} else if paths.IsRecentSelfWrite(s.path) {
					continue
				}
				h.emit(s, s.path)
			}
		}
	}
}

func (h *Hub) Unwatch(path, window string) {
	cp := filepath.Clean(path)
	h.mu.Lock()
	defer h.mu.Unlock()
	if s, ok := h.subs[cp]; ok {
		delete(s.windows, window)
		if len(s.windows) == 0 {
			func() {
				defer func() { _ = recover() }()
				close(s.stop)
			}()
			if s.watcher != nil {
				_ = s.watcher.Close()
			}
			delete(h.subs, cp)
		}
	}
}

func (h *Hub) Cleanup(window string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for p, s := range h.subs {
		delete(s.windows, window)
		if len(s.windows) == 0 {
			func() {
				defer func() { _ = recover() }()
				close(s.stop)
			}()
			if s.watcher != nil {
				_ = s.watcher.Close()
			}
			delete(h.subs, p)
		}
	}
}

func (h *Hub) CleanupAll() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for p, s := range h.subs {
		func() {
			defer func() { _ = recover() }()
			close(s.stop)
		}()
		if s.watcher != nil {
			_ = s.watcher.Close()
		}
		delete(h.subs, p)
	}
}

// Transfer re-registers watches when oldPath (file or folder) is renamed to newPath.
func (h *Hub) Transfer(oldPath, newPath string) {
	oldClean := filepath.Clean(oldPath)
	newClean := filepath.Clean(newPath)
	type item struct {
		newP string
		wins []string
	}
	var toRewatch []item
	h.mu.Lock()
	for p, s := range h.subs {
		var dst string
		if p == oldClean {
			dst = newClean
		} else if paths.IsWithinBase(oldClean, p) {
			if rel, err := filepath.Rel(oldClean, p); err == nil {
				dst = filepath.Join(newClean, rel)
			}
		}
		if dst == "" {
			continue
		}
		wins := make([]string, 0, len(s.windows))
		for w := range s.windows {
			wins = append(wins, w)
		}
		func() {
			defer func() { _ = recover() }()
			close(s.stop)
		}()
		if s.watcher != nil {
			_ = s.watcher.Close()
		}
		delete(h.subs, p)
		toRewatch = append(toRewatch, item{newP: dst, wins: wins})
	}
	h.mu.Unlock()
	for _, it := range toRewatch {
		for _, w := range it.wins {
			_, _ = h.Watch(it.newP, w)
		}
	}
}
