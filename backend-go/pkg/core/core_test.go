package core

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"littera-go/pkg/store"
)

func TestWorkspaceCloseRevokesAuthorizationAndClearsPrimary(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "notes")
	_ = os.MkdirAll(ws, 0755)
	_ = os.WriteFile(filepath.Join(ws, "a.md"), []byte("# Hi\n"), 0644)

	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()

	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Authorized(filepath.Join(ws, "a.md")); err != nil {
		t.Fatalf("expected authorized inside open workspace: %v", err)
	}
	if err := svc.WorkspaceClose(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Authorized(filepath.Join(ws, "a.md")); err == nil {
		t.Fatal("expected authorization to be revoked after WorkspaceClose")
	}
	boot := svc.Bootstrap("main")
	if len(boot.Workspaces) != 0 || boot.Workspace != nil {
		t.Fatalf("expected empty workspaces after close, got %+v", boot)
	}
}

func TestConcurrentDerivedScansShareResults(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	if err := os.MkdirAll(filepath.Join(ws, "chapters"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "a.md"), []byte("# A\n\n#alpha #shared\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "chapters", "b.md"), []byte("# B\n\n#beta #shared\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "refs.bib"), []byte("@article{key1, title={T}}\n"), 0644); err != nil {
		t.Fatal(err)
	}

	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			files, err := svc.FilesList(ws)
			if err != nil || len(files.Files) < 2 {
				errs <- err
				t.Errorf("FilesList: files=%d err=%v", len(files.Files), err)
			}
			tags, err := svc.TagsList(ws)
			if err != nil || len(tags) < 3 {
				errs <- err
				t.Errorf("TagsList: tags=%d err=%v", len(tags), err)
			}
			keys, err := svc.BibKeys(ws)
			if err != nil || len(keys) != 1 {
				errs <- err
				t.Errorf("BibKeys: keys=%v err=%v", keys, err)
			}
			bibs, err := svc.BibFiles(ws)
			if err != nil || len(bibs) != 1 {
				errs <- err
				t.Errorf("BibFiles: files=%v err=%v", bibs, err)
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestWindowStateClearsWorkspaceOnEmptyList(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	_ = os.MkdirAll(ws, 0755)

	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()

	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if err := svc.WindowState(WindowStateArgs{
		ActiveID:   "",
		Workspace:  nil,
		Workspaces: []string{},
		Window:     "main",
	}); err != nil {
		t.Fatal(err)
	}
	boot := svc.Bootstrap("main")
	if len(boot.Workspaces) != 0 || boot.Workspace != nil {
		t.Fatalf("expected empty workspaces, got ws=%v list=%v", boot.Workspace, boot.Workspaces)
	}
}

func TestDocAcceptReloadRequiresAuthorizationAndPreservesRevisionSave(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	_ = os.MkdirAll(ws, 0755)
	docPath := filepath.Join(ws, "doc.md")
	_ = os.WriteFile(docPath, []byte("v1"), 0644)

	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()

	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	d, err := svc.DocOpen(docPath, "main")
	if err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(docPath, []byte("v2"), 0644)
	reloaded, err := svc.DocAcceptReload(d.ID, "main")
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.Revision <= d.Revision || reloaded.Text != "v2" {
		t.Fatalf("unexpected reload result: %+v", reloaded)
	}
	reloaded.Text = "v3"
	saved, err := svc.DocSave(reloaded, nil, false, "main")
	if err != nil {
		t.Fatal(err)
	}
	if saved.Text != "v3" {
		t.Fatalf("expected saved v3, got %q", saved.Text)
	}
	if err := svc.WorkspaceClose(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.DocAcceptReload(d.ID, "main"); err == nil {
		t.Fatal("expected DocAcceptReload to fail after workspace closed")
	}
}

func TestAuthorizeSafeDestBlocksSymlinkEscape(t *testing.T) {
	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	outside := filepath.Join(dir, "outside.html")
	_ = os.MkdirAll(ws, 0755)
	_ = os.WriteFile(outside, []byte("keep"), 0644)
	linkPath := filepath.Join(ws, "link.html")
	if err := os.Symlink(outside, linkPath); err != nil {
		t.Skipf("symlinks unsupported: %v", err)
	}

	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	defer svc.Shutdown()
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if err := svc.ExportHtml(linkPath, "overwrite"); err == nil {
		t.Fatal("expected symlink escape export to be rejected")
	}
	got, _ := os.ReadFile(outside)
	if string(got) != "keep" {
		t.Fatalf("outside file modified through symlink: %q", string(got))
	}
}
