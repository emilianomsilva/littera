package core

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"littera-go/pkg/store"
)

func TestTypstLspIntegrationWithFakeServer(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("GO_WANT_FAKE_TINYMIST", "1")
	t.Setenv("LITTERA_TINYMIST_BIN", exe)
	t.Setenv("LITTERA_TINYMIST_ARGS", "-test.run=^TestFakeTinymistHelper$")

	dir := t.TempDir()
	ws := filepath.Join(dir, "ws")
	if err := os.MkdirAll(ws, 0755); err != nil {
		t.Fatal(err)
	}
	docPath := filepath.Join(ws, "a.typ")
	if err := os.WriteFile(docPath, []byte("= Hello\n"), 0644); err != nil {
		t.Fatal(err)
	}
	st := store.Load(filepath.Join(dir, "session.json"))
	svc := NewService(st)
	if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.DocOpen(docPath, "main"); err != nil {
		t.Fatal(err)
	}

	status := svc.TypstLspStatus()
	if !status.Available {
		t.Fatalf("expected fake tinymist available, got %+v", status)
	}
	content := "= Hello\n#let x = 1\n"
	items, err := svc.TypstLspComplete(docPath, content, 1, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) == 0 || items[0].Label != "#figure" {
		t.Fatalf("unexpected completions: %+v", items)
	}
	if !strings.Contains(items[0].Detail, fmt.Sprintf("len=%d", len(content))) {
		t.Fatalf("tinymist did not receive synced content: %q", items[0].Detail)
	}
	// Subsequent content update must be sent via didChange and reflected.
	updated := content + "// extra\n"
	items, err = svc.TypstLspComplete(docPath, updated, 1, 3)
	if err != nil || len(items) == 0 || !strings.Contains(items[0].Detail, fmt.Sprintf("len=%d", len(updated))) {
		t.Fatalf("updated content not synced: %+v err=%v", items, err)
	}
	hover, err := svc.TypstLspHover(docPath, updated, 1, 3)
	if err != nil || !strings.Contains(hover, "Hover docs") {
		t.Fatalf("unexpected hover %q err=%v", hover, err)
	}
	locs, err := svc.TypstLspDefinition(docPath, updated, 1, 3)
	if err != nil || len(locs) != 1 || !strings.HasSuffix(locs[0].URI, "/a.typ") {
		t.Fatalf("unexpected definition %+v err=%v", locs, err)
	}
	formatted, err := svc.TypstLspFormat(docPath, updated)
	if err != nil || !strings.HasPrefix(formatted, "// fmt\n") {
		t.Fatalf("unexpected format %q err=%v", formatted, err)
	}
	svc.Shutdown()
}

// TestFakeTinymistHelper re-execs the test binary as a minimal LSP server.
func TestFakeTinymistHelper(t *testing.T) {
	if os.Getenv("GO_WANT_FAKE_TINYMIST") == "1" {
		runFakeTinymist()
		os.Exit(0)
	}
}

func runFakeTinymist() {
	reader := bufio.NewReader(os.Stdin)
	var lastContent, lastURI string
	writeMsg := func(v interface{}) {
		b, _ := json.Marshal(v)
		fmt.Fprintf(os.Stdout, "Content-Length: %d\r\n\r\n%s", len(b), b)
	}
	for {
		length := -1
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			line = strings.TrimRight(line, "\r\n")
			if line == "" {
				break
			}
			if strings.HasPrefix(strings.ToLower(line), "content-length:") {
				length, _ = strconv.Atoi(strings.TrimSpace(line[len("content-length:"):]))
			}
		}
		if length < 0 {
			return
		}
		body := make([]byte, length)
		if _, err := io.ReadFull(reader, body); err != nil {
			return
		}
		var msg struct {
			ID     interface{}     `json:"id"`
			Method string          `json:"method"`
			Params json.RawMessage `json:"params"`
		}
		if err := json.Unmarshal(body, &msg); err != nil {
			continue
		}
		if msg.Method == "exit" {
			return
		}
		if msg.ID == nil {
			// notifications: didOpen/didChange/initialized
			if msg.Method == "textDocument/didOpen" {
				var p struct {
					TextDocument struct {
						URI  string `json:"uri"`
						Text string `json:"text"`
					} `json:"textDocument"`
				}
				_ = json.Unmarshal(msg.Params, &p)
				lastURI, lastContent = p.TextDocument.URI, p.TextDocument.Text
			} else if msg.Method == "textDocument/didChange" {
				var p struct {
					TextDocument struct {
						URI string `json:"uri"`
					} `json:"textDocument"`
					ContentChanges []struct {
						Text string `json:"text"`
					} `json:"contentChanges"`
				}
				_ = json.Unmarshal(msg.Params, &p)
				lastURI = p.TextDocument.URI
				if len(p.ContentChanges) > 0 {
					lastContent = p.ContentChanges[len(p.ContentChanges)-1].Text
				}
			}
			continue
		}
		var result interface{}
		switch msg.Method {
		case "initialize":
			result = map[string]interface{}{"capabilities": map[string]interface{}{"textDocumentSync": 1}}
		case "textDocument/completion":
			result = map[string]interface{}{
				"isIncomplete": false,
				"items": []map[string]interface{}{{
					"label":      "#figure",
					"kind":       3,
					"detail":     fmt.Sprintf("len=%d", len(lastContent)),
					"insertText": "#figure()",
				}},
			}
		case "textDocument/hover":
			result = map[string]interface{}{"contents": map[string]string{"kind": "markdown", "value": "**Hover docs**"}}
		case "textDocument/definition":
			result = []map[string]interface{}{{
				"uri":   lastURI,
				"range": map[string]interface{}{"start": map[string]int{"line": 0, "character": 0}, "end": map[string]int{"line": 0, "character": 1}},
			}}
		case "textDocument/formatting":
			result = []map[string]interface{}{{
				"range":   map[string]interface{}{"start": map[string]int{"line": 0, "character": 0}, "end": map[string]int{"line": 0, "character": 0}},
				"newText": "// fmt\n",
			}}
		case "shutdown":
			result = nil
		default:
			result = nil
		}
		writeMsg(map[string]interface{}{"jsonrpc": "2.0", "id": msg.ID, "result": result})
	}
}
