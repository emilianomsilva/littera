package pty

import (
	"strings"
	"testing"
	"time"
)

func TestPtySpawnsHostShell(t *testing.T) {
	m := NewManager()
	id, err := m.Create(nil, 80, 24)
	if err != nil {
		t.Skipf("pty unavailable in CI: %v", err)
	}
	defer m.Close(id)
	// ask host shell for its own binary + hostname: proves execution on user's computer
	if err := m.Write(id, "echo HOST_SHELL_OK:$0:$(hostname)\n"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		snap, err := m.Snapshot(id, 0)
		if err != nil {
			t.Fatal(err)
		}
		var sb strings.Builder
		for _, c := range snap.Cells {
			sb.WriteRune(c.Ch)
		}
		if strings.Contains(sb.String(), "HOST_SHELL_OK") {
			t.Logf("host pty output ok")
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("pty did not echo host shell marker; grid=%q", sb.String()[:min(200, sb.Len())])
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func TestPtyVTScreenScrollAndKey(t *testing.T) {
	s := &Session{
		cols:       20,
		rows:       5,
		curVisible: true,
		screen:     makeGrid(20, 5),
	}
	for i := 1; i <= 10; i++ {
		s.feedBytes([]byte("line\r\n"))
	}
	if len(s.scrollback) == 0 {
		t.Fatal("expected scrollback lines when exceeding rows")
	}
	s.feedBytes([]byte("\x1b[31mRED\x1b[0m\x1b]0;MyTitle\x07"))
	if s.title != "MyTitle" {
		t.Fatalf("expected OSC title MyTitle, got %q", s.title)
	}
	foundR := false
	for _, cell := range s.screen[s.curRow] {
		if cell.Ch == 'R' && cell.Fg != nil {
			foundR = true
			break
		}
	}
	if !foundR {
		t.Fatal("expected colored 'R' cell on current row")
	}
}
