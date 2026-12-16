package core

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"littera-go/pkg/search"
	"littera-go/pkg/store"
)

func TestShutdownFlushesScheduledPersistence(t *testing.T) {
	dir := t.TempDir()
	session := filepath.Join(dir, "session-v1.json")
	ws := filepath.Join(dir, "ws")
	if err := os.MkdirAll(ws, 0755); err != nil {
		t.Fatal(err)
	}
	docPath := filepath.Join(ws, "a.md")
	if err := os.WriteFile(docPath, []byte("# Alpha\n"), 0644); err != nil {
		t.Fatal(err)
	}

	st := store.Load(session)
	svc := NewService(st)
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	d, err := svc.DocOpen(docPath, "main")
	if err != nil || d == nil {
		t.Fatalf("DocOpen: %v %+v", err, d)
	}
	edited := *d
	edited.Text = "# Alpha\n\nunsaved draft\n"
	edited.Revision++
	if err := svc.DocSync([]store.Document{edited}, "main"); err != nil {
		t.Fatal(err)
	}
	// DocSync schedules persistence asynchronously; Shutdown must flush the latest state.
	svc.Shutdown()

	restored := store.Load(session)
	if len(restored.Session.WorkspacesByWindow["main"]) != 1 || restored.Session.WorkspacesByWindow["main"][0] != ws {
		t.Fatalf("workspace was not persisted: %+v", restored.Session.WorkspacesByWindow)
	}
	if len(restored.Session.Documents) != 1 {
		t.Fatalf("expected 1 document, got %d", len(restored.Session.Documents))
	}
	if !strings.Contains(restored.Session.Documents[0].Text, "unsaved draft") {
		t.Fatalf("dirty draft was not flushed: %q", restored.Session.Documents[0].Text)
	}
}

func TestPtyChangeEventsEmitted(t *testing.T) {
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()

	id, err := svc.PtyCreate(nil, 80, 24)
	if err != nil {
		t.Skipf("pty unavailable in CI: %v", err)
	}
	if err := svc.Pty.Write(id, "echo PTY_EVENT_OK\n"); err != nil {
		t.Fatal(err)
	}

	deadline := time.After(5 * time.Second)
	gotPtyEvent := false
	for !gotPtyEvent {
		select {
		case ev := <-svc.EventCh:
			if ev.Kind == "pty" && ev.PtyID == id && ev.Generation > 0 {
				gotPtyEvent = true
			}
		case <-deadline:
			t.Fatal("timed out waiting for pty-change event")
		}
	}

	snap, err := svc.PtySnapshot(id, 0)
	if err != nil {
		t.Fatal(err)
	}
	var sb strings.Builder
	for _, c := range snap.Cells {
		sb.WriteString(c.Ch)
	}
	if !strings.Contains(sb.String(), "PTY_EVENT_OK") {
		t.Fatalf("pty screen missing marker: %q", sb.String())
	}
}

func TestAnalysisCacheInvalidation(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	if err := os.MkdirAll(ws, 0755); err != nil {
		t.Fatal(err)
	}
	note := filepath.Join(ws, "a.md")
	if err := os.WriteFile(note, []byte("# Alpha #alpha\n"), 0644); err != nil {
		t.Fatal(err)
	}
	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}

	tags, err := svc.TagsList(ws)
	if err != nil {
		t.Fatal(err)
	}
	if !containsTag(tags, "alpha") {
		t.Fatalf("expected alpha tag, got %+v", tags)
	}

	// External edit: cached result is reused until invalidated (bounded by TTL).
	if err := os.WriteFile(note, []byte("# Beta #beta\n"), 0644); err != nil {
		t.Fatal(err)
	}
	tags, err = svc.TagsList(ws)
	if err != nil {
		t.Fatal(err)
	}
	if containsTag(tags, "beta") || !containsTag(tags, "alpha") {
		t.Fatalf("expected cached alpha result, got %+v", tags)
	}
	svc.InvalidateAnalysis()
	tags, err = svc.TagsList(ws)
	if err != nil {
		t.Fatal(err)
	}
	if !containsTag(tags, "beta") || containsTag(tags, "alpha") {
		t.Fatalf("expected fresh beta result after invalidation, got %+v", tags)
	}
}

func containsTag(tags []search.TagCount, want string) bool {
	for _, tc := range tags {
		if tc.Tag == "#"+want {
			return true
		}
	}
	return false
}
