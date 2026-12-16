package store

import (
	"os"
	"path/filepath"
	"testing"
)

func doc(text string) Document {
	return Document{ID: "doc", Name: "a.md", Text: text, SavedText: "", Revision: 1, Owner: "main"}
}

func TestSnapshots(t *testing.T) {
	dir := t.TempDir()
	st := Load(filepath.Join(dir, "session.json"))
	d := doc("draft")
	if err := st.Sync(d, "main"); err != nil {
		t.Fatal(err)
	}
	newer := d
	newer.Text = "newer"
	newer.Revision = 2
	if err := st.Sync(newer, "main"); err != nil {
		t.Fatal(err)
	}
	_ = st.Sync(d, "main")
	restored := Load(st.SessionPath)
	if restored.Session.Documents[0].Text != "newer" {
		t.Fatalf("got %q", restored.Session.Documents[0].Text)
	}
}

func TestConflict(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "a.md")
	os.WriteFile(p, []byte("disk"), 0644)
	st := Load(filepath.Join(dir, "session.json"))
	st.AuthorizeFile(p)
	d := doc("mine")
	d.Path = &p
	v := Version("disk")
	d.SavedText = "disk"
	d.DiskVersion = &v
	st.Mu.Lock()
	st.Session.Documents = append(st.Session.Documents, d)
	st.Mu.Unlock()
	os.WriteFile(p, []byte("external"), 0644)
	if _, err := st.Save(d, "main", nil, false); err == nil {
		t.Fatal("expected conflict")
	}
	saved, err := st.Save(d, "main", nil, true)
	if err != nil {
		t.Fatal(err)
	}
	if saved.SavedText != "mine" {
		t.Fatal("force save failed")
	}
}
