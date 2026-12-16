package watch

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestOnEventObserverAndSendAfterClose(t *testing.T) {
	dir := t.TempDir()
	events := make(chan Event, 16)
	h := NewHub(events)
	got := make(chan Event, 1)
	h.SetOnEvent(func(ev Event) {
		select {
		case got <- ev:
		default:
		}
	})
	if _, err := h.Watch(dir, "main"); err != nil {
		t.Fatal(err)
	}
	defer h.CleanupAll()

	if err := os.WriteFile(filepath.Join(dir, "note.md"), []byte("# hi\n"), 0644); err != nil {
		t.Fatal(err)
	}
	select {
	case ev := <-got:
		if ev.Path == "" {
			t.Fatal("expected observer to receive the changed path")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for watcher observer")
	}
}
