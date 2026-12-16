package services

import (
	"os"
	"path/filepath"
	"testing"
)

func testService(t *testing.T) *AppService {
	t.Helper()
	dir := t.TempDir()
	return NewAppService(filepath.Join(dir, "session-v1.json"))
}

func TestBootstrapEmpty(t *testing.T) {
	s := testService(t)
	st, err := s.Bootstrap("main")
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Documents) != 0 {
		t.Fatalf("expected no documents, got %d", len(st.Documents))
	}
}

func TestFsWriteReadRoundtrip(t *testing.T) {
	s := testService(t)
	dir := t.TempDir()
	if _, err := s.store.AuthorizeFile(dir); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, "note.md")
	out, err := s.FsWrite(p, "# hello", nil)
	if err != nil {
		t.Fatal(err)
	}
	if out.Conflict {
		t.Fatal("unexpected conflict")
	}
	got, err := s.FsRead(p)
	if err != nil {
		t.Fatal(err)
	}
	if got != "# hello" {
		t.Fatalf("got %q", got)
	}
	if !s.FsExists(p) {
		t.Fatal("expected file to exist")
	}
	info, err := s.FsInfo(p)
	if err != nil {
		t.Fatal(err)
	}
	if info.Name != "note.md" || info.IsDir {
		t.Fatalf("bad info %+v", info)
	}
}

func TestDocOpenSaveFlow(t *testing.T) {
	s := testService(t)
	dir := t.TempDir()
	p := filepath.Join(dir, "a.md")
	if err := os.WriteFile(p, []byte("disk"), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := s.store.AuthorizeFile(p); err != nil {
		t.Fatal(err)
	}
	doc, err := s.DocOpen(p, "main")
	if err != nil || doc == nil {
		t.Fatalf("open: %v", err)
	}
	doc.Text = "edited"
	saved, err := s.DocSave(*doc, nil, false, "main")
	if err != nil {
		t.Fatal(err)
	}
	if saved.SavedText != "edited" {
		t.Fatalf("saved text %q", saved.SavedText)
	}
}

func TestPtyCreateClose(t *testing.T) {
	s := testService(t)
	id, err := s.PtyCreate(nil, 80, 24)
	if err != nil {
		t.Skipf("pty unavailable: %v", err)
	}
	if err := s.PtyWrite(id, "echo hi\n"); err != nil {
		t.Fatal(err)
	}
	snap, err := s.PtySnapshot(id, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Cells) != 80*24 {
		t.Fatalf("cells %d", len(snap.Cells))
	}
	s.PtyClose(id)
}

func TestHostBinariesPresent(t *testing.T) {
	s := testService(t)
	if sh, err := s.HostShell(); err != nil || sh == "" {
		t.Fatalf("shell: %v %q", err, sh)
	}
	// typst/pandoc may be missing on CI runners; only check error shape.
	_, _ = s.HostTypst()
	_, _ = s.HostPandoc()
}

func TestSearchEmpty(t *testing.T) {
	s := testService(t)
	root := t.TempDir()
	if _, err := s.store.AuthorizeFile(root); err != nil {
		t.Fatal(err)
	}
	res, err := s.Search(SearchArgs{Root: root, Query: "x"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Matches) != 0 {
		t.Fatalf("expected no matches, got %d", len(res.Matches))
	}
}

func TestTransferQuitFlow(t *testing.T) {
	s := testService(t)
	pending := s.QuitRequest()
	if len(pending) == 0 {
		t.Fatal("expected main window pending")
	}
	if !s.QuitReady("main") {
		t.Fatal("expected ready after last window")
	}
	s.QuitCancel()
}

func TestSecurityAndStatePersistence(t *testing.T) {
	s := testService(t)
	root := t.TempDir()
	ws := filepath.Join(root, "ws")
	sib := filepath.Join(root, "ws-secret")
	_ = os.MkdirAll(ws, 0755)
	_ = os.MkdirAll(sib, 0755)
	note := filepath.Join(ws, "note.md")
	_ = os.WriteFile(note, []byte("#tag1\n"), 0644)
	_ = os.WriteFile(filepath.Join(sib, "secret.png"), []byte("png"), 0644)

	if _, err := s.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	doc, err := s.DocOpen(note, "main")
	if err != nil || doc == nil {
		t.Fatal(err)
	}
	if _, err := s.ImagesRead(doc.ID, "../ws-secret/secret.png"); err == nil {
		t.Fatal("expected sibling dir escape in ImagesRead to fail")
	}
	if _, err := s.TypstExportPdf(note, "= Hi", "ab"); err == nil {
		t.Fatal("expected short non-.pdf destination to fail")
	}
	if err := s.WindowState(WindowStateArgs{
		ActiveID: doc.ID,
		Window:   "main",
		ThemeID:  strPtr("dark-blue"),
		Language: strPtr("pt"),
		OpenTabs: []string{doc.ID},
	}); err != nil {
		t.Fatal(err)
	}
	boot, err := s.Bootstrap("main")
	if err != nil {
		t.Fatal(err)
	}
	if boot.ThemeID != "dark-blue" || boot.Language != "pt" || len(boot.OpenTabs) != 1 {
		t.Fatalf("unexpected bootstrap state: %+v", boot)
	}
	tags, err := s.TagsList(ws)
	if err != nil || len(tags) != 1 || tags[0].Tag != "#tag1" {
		t.Fatalf("unexpected tags: %+v %v", tags, err)
	}
	if err := s.WorkspaceClose(ws, "main"); err != nil {
		t.Fatal(err)
	}
}

func strPtr(v string) *string { return &v }
