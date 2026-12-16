package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"littera-go/pkg/apperr"
	"littera-go/pkg/paths"
)

// persistDelay is the coalescing window for SchedulePersist. It is a package
// var so tests can shorten it.
var persistDelay = 1200 * time.Millisecond

const (
	persistIdle uint32 = iota
	persistRunning
	persistClosed
)

type persistSnapshot struct {
	session     Session
	path        string
	blocked     bool
	recoveryMsg string
	seq         uint64
}

// snapshotLocked captures an independent, compacted copy of the session and
// must be called with s.Mu held. The returned snapshot can be marshaled and
// written without holding s.Mu.
func (s *Store) snapshotLocked() persistSnapshot {
	s.persistSeq++
	snap := persistSnapshot{
		path:        s.SessionPath,
		blocked:     s.persistenceBlocked,
		recoveryMsg: "",
		seq:         s.persistSeq,
	}
	if s.RecoveryError != nil {
		snap.recoveryMsg = *s.RecoveryError
	}
	if snap.blocked {
		return snap
	}
	s.Session.Version = 1
	snap.session = compactSession(s.Session)
	return snap
}

func cloneStringPtr(p *string) *string {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func cloneBoolPtr(p *bool) *bool {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func cloneDocument(d Document) Document {
	d.Path = cloneStringPtr(d.Path)
	d.DiskVersion = cloneStringPtr(d.DiskVersion)
	return d
}

func clonePaneState(ps PaneState) PaneState {
	ps.SidebarOpen = cloneBoolPtr(ps.SidebarOpen)
	ps.SidebarCollapsed = cloneBoolPtr(ps.SidebarCollapsed)
	ps.ViewerOpen = cloneBoolPtr(ps.ViewerOpen)
	ps.DarkPage = cloneBoolPtr(ps.DarkPage)
	ps.ReadingMode = cloneBoolPtr(ps.ReadingMode)
	ps.InspectorOpen = cloneBoolPtr(ps.InspectorOpen)
	ps.InspectorCollapsed = cloneBoolPtr(ps.InspectorCollapsed)
	ps.DrawerOpen = cloneBoolPtr(ps.DrawerOpen)
	ps.DrawerCollapsed = cloneBoolPtr(ps.DrawerCollapsed)
	ps.RibbonCollapsed = cloneBoolPtr(ps.RibbonCollapsed)
	ps.ShowStatusbar = cloneBoolPtr(ps.ShowStatusbar)
	ps.Typewriter = cloneBoolPtr(ps.Typewriter)
	ps.FocusMode = cloneBoolPtr(ps.FocusMode)
	return ps
}

func cloneSession(in Session) Session {
	out := in
	out.Documents = make([]Document, len(in.Documents))
	for i, d := range in.Documents {
		out.Documents[i] = cloneDocument(d)
	}
	if in.ActiveByWindow != nil {
		out.ActiveByWindow = make(map[string]string, len(in.ActiveByWindow))
		for k, v := range in.ActiveByWindow {
			out.ActiveByWindow[k] = v
		}
	}
	if in.WorkspaceByWindow != nil {
		out.WorkspaceByWindow = make(map[string]string, len(in.WorkspaceByWindow))
		for k, v := range in.WorkspaceByWindow {
			out.WorkspaceByWindow[k] = v
		}
	}
	if in.WorkspacesByWindow != nil {
		out.WorkspacesByWindow = make(map[string][]string, len(in.WorkspacesByWindow))
		for k, v := range in.WorkspacesByWindow {
			out.WorkspacesByWindow[k] = append([]string(nil), v...)
		}
	}
	if in.OpenTabs != nil {
		out.OpenTabs = make(map[string][]string, len(in.OpenTabs))
		for k, v := range in.OpenTabs {
			out.OpenTabs[k] = append([]string(nil), v...)
		}
	}
	if in.PaneState != nil {
		out.PaneState = make(map[string]PaneState, len(in.PaneState))
		for k, v := range in.PaneState {
			out.PaneState[k] = clonePaneState(v)
		}
	}
	if in.FileTargets != nil {
		out.FileTargets = make(map[string]int, len(in.FileTargets))
		for k, v := range in.FileTargets {
			out.FileTargets[k] = v
		}
	}
	return out
}

// compactSession clones the session and omits duplicate text for clean
// file-backed documents. Load restores their text from disk when
// Text == SavedText. Dirty and untitled documents keep their exact text.
func compactSession(in Session) Session {
	out := cloneSession(in)
	out.Version = 1
	for i := range out.Documents {
		d := &out.Documents[i]
		if d.Path != nil && d.Text == d.SavedText {
			d.Text = ""
			d.SavedText = ""
		}
	}
	return out
}

// SchedulePersist signals that session state should be persisted soon. It is
// safe to call with or without s.Mu held, never blocks, and coalesces bursts:
// the timer starts at the first pending signal and fires after persistDelay
// without being extended by later signals. It is a no-op after Close.
func (s *Store) SchedulePersist() {
	for {
		state := s.persistState.Load()
		if state == persistClosed {
			return
		}
		if state == persistIdle {
			if s.persistState.CompareAndSwap(persistIdle, persistRunning) {
				go s.persistLoop()
				break
			}
			continue
		}
		break
	}
	s.persistPending.Store(true)
	select {
	case s.persistWake <- struct{}{}:
	default:
	}
}

func (s *Store) persistLoop() {
	defer close(s.persistDone)
	for {
		if !s.persistPending.Load() {
			select {
			case <-s.persistStop:
				return
			case <-s.persistWake:
			}
			if !s.persistPending.Load() {
				continue
			}
		}
		timer := time.NewTimer(persistDelay)
		select {
		case <-s.persistStop:
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return
		case <-timer.C:
		}
		// Clear pending before snapshotting so signals that arrive during the
		// snapshot/write trigger a fresh cycle instead of being lost.
		s.persistPending.Store(false)
		s.Mu.Lock()
		snap := s.snapshotLocked()
		s.Mu.Unlock()
		_ = s.writeSnapshot(snap)
	}
}

// Flush synchronously persists the latest session state and returns any write
// error. Marshal and disk I/O happen outside s.Mu, serialized with the
// background writer. Do not call Flush while holding s.Mu.
func (s *Store) Flush() error {
	s.Mu.Lock()
	snap := s.snapshotLocked()
	s.Mu.Unlock()
	return s.writeSnapshot(snap)
}

// Close flushes the final state and stops the background writer. It is
// idempotent; repeated calls return the first call's Flush error. After Close,
// SchedulePersist is a no-op.
func (s *Store) Close() error {
	s.closeOnce.Do(func() {
		for {
			state := s.persistState.Load()
			if state == persistClosed {
				break
			}
			if state == persistIdle {
				if s.persistState.CompareAndSwap(persistIdle, persistClosed) {
					break
				}
				continue
			}
			if s.persistState.CompareAndSwap(persistRunning, persistClosed) {
				close(s.persistStop)
				<-s.persistDone
				break
			}
		}
		s.closeErr = s.Flush()
	})
	return s.closeErr
}

func (s *Store) commitWriteError(seq uint64, err error) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if seq <= s.highestSeq {
		return s.lastErr
	}
	s.highestSeq = seq
	s.lastErr = err
	return err
}

func (s *Store) writeSnapshot(snap persistSnapshot) error {
	if snap.blocked {
		return s.commitWriteError(snap.seq, apperr.New("recovery", snap.recoveryMsg))
	}
	b, err := json.Marshal(snap.session)
	if err != nil {
		return s.commitWriteError(snap.seq, apperr.New("recovery", err.Error()))
	}
	if hook := s.persistBeforeWriteHook; hook != nil {
		hook()
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if snap.seq <= s.highestSeq {
		// A newer snapshot has already been attempted (written or failed), so
		// never overwrite newer state with an older snapshot.
		return s.lastErr
	}
	if dir := filepath.Dir(snap.path); dir != "" {
		_ = os.MkdirAll(dir, 0755)
	}
	err = paths.AtomicWrite(snap.path, b)
	s.highestSeq = snap.seq
	if hook := s.persistWriteHook; hook != nil {
		hook()
	}
	if err != nil {
		wrapped := apperr.New("recovery", err.Error())
		s.lastErr = wrapped
		return wrapped
	}
	s.lastErr = nil
	return nil
}
