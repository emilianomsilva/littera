package api

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"littera-go/pkg/store"
	"littera-go/pkg/watch"
)

func TestEventsStreamForwardsPtyChange(t *testing.T) {
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	srv := NewServer(st)
	defer srv.Core.Shutdown()
	mux := http.NewServeMux()
	srv.Routes(mux, "secret-token")
	ts := httptest.NewServer(mux)
	defer ts.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ts.URL+"/v1/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer secret-token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	srv.Events <- watch.Event{Kind: "pty", PtyID: 7, Generation: 42}

	scanner := bufio.NewScanner(resp.Body)
	var eventName, data string
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "event:") {
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		}
		if strings.HasPrefix(line, "data:") {
			data = strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			break
		}
	}
	if eventName != "pty-change" {
		t.Fatalf("expected pty-change event, got %q (data=%q)", eventName, data)
	}
	var payload struct {
		ID         uint64 `json:"id"`
		Generation uint64 `json:"generation"`
	}
	if err := json.Unmarshal([]byte(data), &payload); err != nil {
		t.Fatalf("invalid pty payload %q: %v", data, err)
	}
	if payload.ID != 7 || payload.Generation != 42 {
		t.Fatalf("unexpected payload: %+v", payload)
	}
}

func TestEventsStreamClosesOnCoreShutdown(t *testing.T) {
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	srv := NewServer(st)
	mux := http.NewServeMux()
	srv.Routes(mux, "secret-token")
	ts := httptest.NewServer(mux)
	defer ts.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ts.URL+"/v1/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer secret-token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	closed := make(chan struct{})
	go func() {
		buf := make([]byte, 256)
		for {
			if _, err := resp.Body.Read(buf); err != nil {
				close(closed)
				return
			}
		}
	}()
	srv.Core.Shutdown()
	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("SSE stream did not close after Core.Shutdown")
	}
}
