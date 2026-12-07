package fsapi

import (
	"os"
	"path/filepath"
	"testing"

	"littera-go/pkg/store"
)

func TestOpenWorkspaceDoesNotPoisonRootsOnInvalidPath(t *testing.T) {
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	missing := filepath.Join(dir, "does-not-exist")
	if _, err := OpenWorkspace(st, missing); err == nil {
		t.Fatal("expected error for missing workspace")
	}
	if _, err := st.Authorized(missing); err == nil {
		t.Fatal("invalid workspace must not remain authorized")
	}
}

func TestCreateRenameWriteRoundtrip(t *testing.T) {
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	if _, err := OpenWorkspace(st, dir); err != nil {
		t.Fatal(err)
	}
	note := filepath.Join(dir, "note.md")
	if err := CreateFile(st, note, false); err != nil {
		t.Fatal(err)
	}
	if err := CreateFile(st, note, false); err == nil {
		t.Fatal("expected duplicate create to fail")
	}
	out, err := WriteFile(st, note, "v1", nil)
	if err != nil || out.Conflict {
		t.Fatalf("write v1: %v %+v", err, out)
	}
	old := "stale"
	out, err = WriteFile(st, note, "v2", &old)
	if err != nil || !out.Conflict {
		t.Fatalf("expected conflict, got %v %+v", err, out)
	}
	renamed := filepath.Join(dir, "renamed.md")
	if err := RenameEntry(st, note, renamed); err != nil {
		t.Fatal(err)
	}
	got, err := ReadFile(st, renamed)
	if err != nil || got != "v1" {
		t.Fatalf("read renamed: %v %q", err, got)
	}
}

func TestDeleteEntryRejectsOpenDoc(t *testing.T) {
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	if _, err := OpenWorkspace(st, dir); err != nil {
		t.Fatal(err)
	}
	note := filepath.Join(dir, "open.md")
	if err := os.WriteFile(note, []byte("hi"), 0644); err != nil {
		t.Fatal(err)
	}
	cp, _ := store.Canonical(note)
	docs := []store.Document{{ID: "1", Path: &cp}}
	if err := DeleteEntry(st, note, docs); err == nil {
		t.Fatal("expected busy error deleting open doc")
	}
}
