package toolchain

import "testing"

func TestAllowlistRejectsArbitraryCommands(t *testing.T) {
	st := Check("sh")
	if st.Installed || st.Source != "unknown" {
		t.Fatalf("expected unknown tool to be rejected, got %+v", st)
	}
	if _, err := DownloadURL("sh"); err == nil {
		t.Fatal("expected DownloadURL to reject unknown tool")
	}
	if _, err := Download("sh"); err == nil {
		t.Fatal("expected Download to reject unknown tool")
	}
	if u, err := DownloadURL("typst"); err != nil || u == "" {
		t.Fatalf("expected typst url, got %q %v", u, err)
	}
	if u, err := DownloadURL("pandoc"); err != nil || u == "" {
		t.Fatalf("expected pandoc url, got %q %v", u, err)
	}
}
