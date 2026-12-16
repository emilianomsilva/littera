package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func withPersistDelay(t *testing.T, d time.Duration) {
	t.Helper()
	old := persistDelay
	persistDelay = d
	t.Cleanup(func() { persistDelay = old })
}

func readDiskSession(t *testing.T, path string) Session {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read session file: %v", err)
	}
	var sess Session
	if err := json.Unmarshal(data, &sess); err != nil {
		t.Fatalf("unmarshal session file: %v", err)
	}
	return sess
}

func tryReadDiskSession(path string) (Session, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Session{}, false
	}
	var sess Session
	if err := json.Unmarshal(data, &sess); err != nil {
		return Session{}, false
	}
	return sess, true
}

func waitUntil(t *testing.T, timeout time.Duration, cond func() bool, what string) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestSchedulePersistNonBlockingAndBounded(t *testing.T) {
	withPersistDelay(t, 20*time.Millisecond)
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	defer st.Close()

	// Holding Store.Mu must not prevent SchedulePersist from returning.
	st.Mu.Lock()
	returned := make(chan struct{})
	go func() {
		st.SchedulePersist()
		close(returned)
	}()
	select {
	case <-returned:
	case <-time.After(500 * time.Millisecond):
		st.Mu.Unlock()
		t.Fatal("SchedulePersist blocked while Store.Mu was held")
	}
	if err := st.UpdateLocked(doc("hello async"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()

	waitUntil(t, 3*time.Second, func() bool {
		sess, ok := tryReadDiskSession(sessionPath)
		return ok && len(sess.Documents) == 1 && sess.Documents[0].Text == "hello async"
	}, "async persist to reach disk")

	// Calling without Store.Mu held is also non-blocking.
	returned2 := make(chan struct{})
	go func() {
		st.SchedulePersist()
		close(returned2)
	}()
	select {
	case <-returned2:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("SchedulePersist blocked without Store.Mu held")
	}
}

func TestSchedulePersistCoalesces(t *testing.T) {
	withPersistDelay(t, 60*time.Millisecond)
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	defer st.Close()

	var writes atomic.Int64
	st.persistWriteHook = func() { writes.Add(1) }

	st.Mu.Lock()
	if err := st.UpdateLocked(doc("coalesced"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()

	for i := 0; i < 50; i++ {
		st.SchedulePersist()
	}

	waitUntil(t, 3*time.Second, func() bool {
		sess, ok := tryReadDiskSession(sessionPath)
		return ok && len(sess.Documents) == 1 && sess.Documents[0].Text == "coalesced"
	}, "coalesced persist to reach disk")

	// Let any trailing cycle settle, then ensure the burst did not cause one
	// write per call.
	time.Sleep(3 * 60 * time.Millisecond)
	n := writes.Load()
	if n == 0 || n >= 10 {
		t.Fatalf("expected coalesced writes (1..9), got %d", n)
	}
}

func TestFlushErrorAndDurability(t *testing.T) {
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	defer st.Close()

	blocker := filepath.Join(dir, "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0644); err != nil {
		t.Fatal(err)
	}

	st.Mu.Lock()
	st.SessionPath = filepath.Join(blocker, "session.json")
	if err := st.UpdateLocked(doc("flush error"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()

	if err := st.Flush(); err == nil {
		t.Fatal("expected Flush to return a write error")
	}

	st.Mu.Lock()
	st.SessionPath = sessionPath
	updated := doc("durable")
	updated.Revision = 2
	if err := st.UpdateLocked(updated, "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()

	if err := st.Flush(); err != nil {
		t.Fatalf("Flush after fixing path: %v", err)
	}
	sess := readDiskSession(t, sessionPath)
	if len(sess.Documents) != 1 || sess.Documents[0].Text != "durable" {
		t.Fatalf("unexpected flushed session: %+v", sess.Documents)
	}
}

func TestFlushWaitsForBackgroundWriteAndLatestWins(t *testing.T) {
	withPersistDelay(t, 10*time.Millisecond)
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	defer st.Close()

	started := make(chan struct{})
	release := make(chan struct{})
	var paused atomic.Bool
	st.persistWriteHook = func() {
		if paused.CompareAndSwap(false, true) {
			close(started)
			<-release
		}
	}

	st.Mu.Lock()
	if err := st.UpdateLocked(doc("old"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()
	st.SchedulePersist()

	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("background writer did not reach disk write")
	}

	st.Mu.Lock()
	newer := doc("new")
	newer.Revision = 2
	if err := st.UpdateLocked(newer, "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()

	flushDone := make(chan error, 1)
	go func() { flushDone <- st.Flush() }()
	select {
	case err := <-flushDone:
		t.Fatalf("Flush returned while background write was in flight: %v", err)
	case <-time.After(50 * time.Millisecond):
	}

	close(release)
	if err := <-flushDone; err != nil {
		t.Fatalf("Flush: %v", err)
	}
	if sess := readDiskSession(t, sessionPath); len(sess.Documents) != 1 || sess.Documents[0].Text != "new" {
		t.Fatalf("expected latest text on disk, got %+v", sess.Documents)
	}
}

func TestFlushLatestWinsOverStaleBackgroundSnapshot(t *testing.T) {
	withPersistDelay(t, 10*time.Millisecond)
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	defer st.Close()

	started := make(chan struct{})
	release := make(chan struct{})
	var paused atomic.Bool
	st.persistBeforeWriteHook = func() {
		if paused.CompareAndSwap(false, true) {
			close(started)
			<-release
		}
	}
	var diskWrites atomic.Int64
	st.persistWriteHook = func() { diskWrites.Add(1) }

	st.Mu.Lock()
	if err := st.UpdateLocked(doc("stale"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()
	st.SchedulePersist()

	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("background snapshot did not reach pre-write hook")
	}

	st.Mu.Lock()
	fresh := doc("fresh")
	fresh.Revision = 2
	if err := st.UpdateLocked(fresh, "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()

	if err := st.Flush(); err != nil {
		t.Fatalf("Flush: %v", err)
	}
	if sess := readDiskSession(t, sessionPath); len(sess.Documents) != 1 || sess.Documents[0].Text != "fresh" {
		t.Fatalf("expected fresh text after Flush, got %+v", sess.Documents)
	}
	writesAfterFlush := diskWrites.Load()

	close(release)
	time.Sleep(60 * time.Millisecond)
	if sess := readDiskSession(t, sessionPath); len(sess.Documents) != 1 || sess.Documents[0].Text != "fresh" {
		t.Fatalf("stale background snapshot overwrote fresh state: %+v", sess.Documents)
	}
	if diskWrites.Load() != writesAfterFlush {
		t.Fatalf("stale background snapshot performed a disk write")
	}
}

func TestCloseIdempotentFlushesAndStopsBackground(t *testing.T) {
	withPersistDelay(t, time.Hour)
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	defer st.Close()

	st.Mu.Lock()
	if err := st.UpdateLocked(doc("final state"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()
	st.SchedulePersist()

	start := time.Now()
	if err := st.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("Close waited for persistence timer: %v", elapsed)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	if sess := readDiskSession(t, sessionPath); len(sess.Documents) != 1 || sess.Documents[0].Text != "final state" {
		t.Fatalf("Close did not persist final state: %+v", sess.Documents)
	}

	// After Close, SchedulePersist is a no-op even if state is mutated.
	prevDelay := persistDelay
	persistDelay = 5 * time.Millisecond
	defer func() { persistDelay = prevDelay }()
	st.Mu.Lock()
	after := doc("after close")
	after.Revision = 2
	if err := st.UpdateLocked(after, "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()
	st.SchedulePersist()
	time.Sleep(60 * time.Millisecond)
	if sess := readDiskSession(t, sessionPath); len(sess.Documents) != 1 || sess.Documents[0].Text != "final state" {
		t.Fatalf("SchedulePersist after Close persisted new state: %+v", sess.Documents)
	}
}

func TestCloseWithoutSchedulePersistsFinalState(t *testing.T) {
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)
	st.Mu.Lock()
	if err := st.UpdateLocked(doc("never scheduled"), "main"); err != nil {
		st.Mu.Unlock()
		t.Fatal(err)
	}
	st.Mu.Unlock()
	if err := st.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	if sess := readDiskSession(t, sessionPath); len(sess.Documents) != 1 || sess.Documents[0].Text != "never scheduled" {
		t.Fatalf("Close did not persist state: %+v", sess.Documents)
	}
}

func TestSnapshotCompactionAndRecovery(t *testing.T) {
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	cleanPath := filepath.Join(dir, "clean.md")
	dirtyPath := filepath.Join(dir, "dirty.md")
	cleanContent := strings.Repeat("clean content line\n", 12000)
	if err := os.WriteFile(cleanPath, []byte(cleanContent), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dirtyPath, []byte("on disk"), 0644); err != nil {
		t.Fatal(err)
	}
	cpClean, err := Canonical(cleanPath)
	if err != nil {
		t.Fatal(err)
	}
	cpDirty, err := Canonical(dirtyPath)
	if err != nil {
		t.Fatal(err)
	}
	vClean := Version(cleanContent)
	vDirty := Version("on disk")

	st := Load(sessionPath)
	defer st.Close()
	st.Mu.Lock()
	st.Session.Documents = []Document{
		{
			ID: "clean", Name: "clean.md", Path: &cpClean,
			Text: cleanContent, SavedText: cleanContent,
			Revision: 3, SavedRevision: 3, DiskVersion: &vClean, Owner: "main",
		},
		{
			ID: "dirty", Name: "dirty.md", Path: &cpDirty,
			Text: "unsaved edits", SavedText: "on disk",
			Revision: 4, SavedRevision: 2, DiskVersion: &vDirty, Owner: "main",
		},
		{
			ID: "untitled", Name: "draft.md", Path: nil,
			Text: "untitled draft text", SavedText: "",
			Revision: 1, SavedRevision: 0, Owner: "main",
		},
	}
	full, err := json.Marshal(st.Session)
	st.Mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Flush(); err != nil {
		t.Fatalf("Flush: %v", err)
	}

	disk, err := os.ReadFile(sessionPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(disk) >= len(full)/4 {
		t.Fatalf("compacted session too large: disk=%d full=%d", len(disk), len(full))
	}
	var raw struct {
		Documents []struct {
			ID        string `json:"id"`
			Text      string `json:"text"`
			SavedText string `json:"savedText"`
		} `json:"documents"`
	}
	if err := json.Unmarshal(disk, &raw); err != nil {
		t.Fatalf("unmarshal compacted JSON: %v", err)
	}
	rawByID := map[string]string{}
	for _, d := range raw.Documents {
		rawByID[d.ID] = d.Text + "\x00" + d.SavedText
	}
	if got := rawByID["clean"]; got != "\x00" {
		t.Fatalf("clean doc should have empty text/savedText on disk, got %q", got)
	}
	if got := rawByID["dirty"]; got != "unsaved edits\x00on disk" {
		t.Fatalf("dirty doc text changed on disk: %q", got)
	}
	if got := rawByID["untitled"]; got != "untitled draft text\x00" {
		t.Fatalf("untitled doc text changed on disk: %q", got)
	}

	restored := Load(sessionPath)
	byID := map[string]Document{}
	for _, d := range restored.Session.Documents {
		byID[d.ID] = d
	}
	clean := byID["clean"]
	if clean.Text != cleanContent || clean.SavedText != cleanContent {
		t.Fatalf("clean doc not restored from disk: text=%d saved=%d want=%d", len(clean.Text), len(clean.SavedText), len(cleanContent))
	}
	dirty := byID["dirty"]
	if dirty.Text != "unsaved edits" || dirty.SavedText != "on disk" {
		t.Fatalf("dirty doc not restored exactly: %+v", dirty)
	}
	untitled := byID["untitled"]
	if untitled.Text != "untitled draft text" || untitled.SavedText != "" {
		t.Fatalf("untitled doc not restored exactly: %+v", untitled)
	}
}

func TestConcurrentScheduleFlushAndMutations(t *testing.T) {
	withPersistDelay(t, 5*time.Millisecond)
	dir := t.TempDir()
	sessionPath := filepath.Join(dir, "session.json")
	st := Load(sessionPath)

	const workers = 4
	const iters = 20
	finalTexts := make([]string, workers)
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			id := fmt.Sprintf("doc-%d", w)
			for i := 0; i < iters; i++ {
				text := fmt.Sprintf("w%d-i%d", w, i)
				st.Mu.Lock()
				err := st.UpdateLocked(Document{
					ID: id, Name: id + ".md", Text: text, Revision: uint64(i + 1), Owner: "main",
				}, "main")
				if err == nil {
					st.Session.WritingGoal = i + 1
					st.Session.OpenTabs["win"] = append(st.Session.OpenTabs["win"], text)
					open := true
					st.Session.PaneState["win"] = PaneState{SidebarOpen: &open, SidebarWidth: 200}
				}
				st.Mu.Unlock()
				if err != nil {
					t.Errorf("worker %d update: %v", w, err)
					return
				}
				st.SchedulePersist()
				if i%7 == 0 {
					if err := st.Flush(); err != nil {
						t.Errorf("worker %d Flush: %v", w, err)
						return
					}
				}
			}
			finalTexts[w] = fmt.Sprintf("w%d-i%d", w, iters-1)
		}(w)
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 20; i++ {
			if err := st.Flush(); err != nil {
				t.Errorf("concurrent Flush: %v", err)
				return
			}
			time.Sleep(time.Millisecond)
		}
	}()
	wg.Wait()
	if t.Failed() {
		_ = st.Close()
		return
	}
	if err := st.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	sess := readDiskSession(t, sessionPath)
	byID := map[string]Document{}
	for _, d := range sess.Documents {
		byID[d.ID] = d
	}
	for w := 0; w < workers; w++ {
		id := fmt.Sprintf("doc-%d", w)
		if byID[id].Text != finalTexts[w] {
			t.Fatalf("doc %s text=%q want %q", id, byID[id].Text, finalTexts[w])
		}
	}
}
