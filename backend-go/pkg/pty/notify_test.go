package pty

import (
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type changeNote struct {
	id      uint64
	gen     uint64
	snapErr error
}

func TestOnChangeNotifiesAfterOutput(t *testing.T) {
	m := NewManager()
	notes := make(chan changeNote, 64)
	m.SetOnChange(func(id, generation uint64) {
		// Snapshotting from inside the callback proves it is invoked without
		// holding Manager or Session locks.
		_, err := m.Snapshot(id, 0)
		select {
		case notes <- changeNote{id: id, gen: generation, snapErr: err}:
		default:
		}
	})

	id, err := m.Create(nil, 80, 24)
	if err != nil {
		t.Skipf("pty unavailable in CI: %v", err)
	}
	defer m.Close(id)

	if err := m.Write(id, "echo PTY_CHANGE_MARKER\n"); err != nil {
		t.Fatal(err)
	}

	deadline := time.NewTimer(10 * time.Second)
	defer deadline.Stop()
	for {
		select {
		case n := <-notes:
			if n.id != id || n.gen < 2 || n.snapErr != nil {
				continue
			}
			snap, err := m.Snapshot(id, 0)
			if err != nil {
				t.Fatal(err)
			}
			var sb strings.Builder
			for _, c := range snap.Cells {
				sb.WriteRune(c.Ch)
			}
			if strings.Contains(sb.String(), "PTY_CHANGE_MARKER") {
				return
			}
		case <-deadline.C:
			t.Fatal("timed out waiting for pty change notification")
		}
	}
}

func TestOnChangeNotifiesOnExit(t *testing.T) {
	m := NewManager()
	notes := make(chan uint64, 64)
	m.SetOnChange(func(id, generation uint64) {
		select {
		case notes <- generation:
		default:
		}
	})

	id, err := m.Create(nil, 80, 24)
	if err != nil {
		t.Skipf("pty unavailable in CI: %v", err)
	}
	defer m.Close(id)

	if err := m.Write(id, "exit 7\n"); err != nil {
		t.Fatal(err)
	}

	deadline := time.NewTimer(10 * time.Second)
	defer deadline.Stop()
	for {
		select {
		case <-notes:
			snap, err := m.Snapshot(id, 0)
			if err != nil {
				t.Fatal(err)
			}
			if snap.Exited != nil && *snap.Exited == 7 {
				return
			}
		case <-deadline.C:
			t.Fatal("timed out waiting for pty exit notification")
		}
	}
}

func TestOnChangeCoalescesBurst(t *testing.T) {
	m := NewManager()
	const id = uint64(1)
	s := &Session{
		id:         id,
		cols:       20,
		rows:       5,
		curVisible: true,
		screen:     makeGrid(20, 5),
		generation: 1,
	}
	m.mu.Lock()
	m.sessions[id] = s
	m.next = id
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		delete(m.sessions, id)
		m.mu.Unlock()
	}()

	var calls atomic.Int64
	var lastGen atomic.Uint64
	m.SetOnChange(func(cid, gen uint64) {
		if cid != id {
			return
		}
		if _, err := m.Snapshot(cid, 0); err != nil {
			return
		}
		calls.Add(1)
		lastGen.Store(gen)
	})

	const chunks = 1000
	start := time.Now()
	for i := 0; i < chunks; i++ {
		s.mu.Lock()
		s.generation++
		s.mu.Unlock()
		m.notifyChange(id)
		time.Sleep(200 * time.Microsecond)
	}
	elapsed := time.Since(start)

	finalGen := uint64(1 + chunks)
	deadline := time.Now().Add(3 * time.Second)
	for lastGen.Load() < finalGen && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if got := lastGen.Load(); got != finalGen {
		t.Fatalf("last notified generation = %d, want %d", got, finalGen)
	}
	gotCalls := calls.Load()
	maxAllowed := int64(elapsed/notifyCoalesce) + 4
	if gotCalls > maxAllowed {
		t.Fatalf("notifications not coalesced: got %d in %v (max expected ~%d)", gotCalls, elapsed, maxAllowed)
	}
	if gotCalls >= chunks/2 {
		t.Fatalf("notifications (%d) not bounded well below chunk count (%d)", gotCalls, chunks)
	}
	if gotCalls == 0 {
		t.Fatal("expected at least one notification")
	}
}
