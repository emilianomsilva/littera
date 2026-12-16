package tinymist

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func fakeServer(t *testing.T, mode string) *Client {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatalf("os.Executable: %v", err)
	}
	args := []string{"-test.run=TestHelperProcess", "--", "--fake-lsp"}
	if mode != "" {
		args = append(args, mode)
	}
	c := New(exe, args, t.TempDir())
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func testContext(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func TestFileURI(t *testing.T) {
	root := t.TempDir()
	p := filepath.Join(root, "my dir", "a#b.typ")
	uri, err := FileURI(p)
	if err != nil {
		t.Fatalf("FileURI: %v", err)
	}
	if !strings.HasPrefix(uri, "file://") {
		t.Fatalf("expected file:// uri, got %q", uri)
	}
	if strings.Contains(uri, " ") || !strings.Contains(uri, "my%20dir") || !strings.Contains(uri, "a%23b.typ") {
		t.Fatalf("uri not properly escaped: %q", uri)
	}
	if _, err := FileURI(""); err == nil {
		t.Fatalf("expected error for empty path")
	}
}

func TestCompletionListAndSync(t *testing.T) {
	c := fakeServer(t, "")
	root := t.TempDir()
	path := filepath.Join(root, "main.typ")
	ctx := testContext(t)

	items, err := c.Complete(ctx, path, "= Hello", 0, 2)
	if err != nil {
		t.Fatalf("Complete: %v", err)
	}
	byLabel := map[string]CompletionItem{}
	for _, it := range items {
		byLabel[it.Label] = it
	}

	hello, ok := byLabel["hello"]
	if !ok {
		t.Fatalf("missing hello item in %#v", items)
	}
	if hello.Kind != 3 || hello.Detail != "fn hello()" || hello.Documentation != "**doc**" || hello.InsertText != "hello" || hello.SortText != "a" {
		t.Fatalf("unexpected hello item: %#v", hello)
	}
	if it := byLabel["docstr"]; it.Documentation != "plain docs" {
		t.Fatalf("string documentation not flattened: %#v", it)
	}
	if it := byLabel["ld-obj"]; it.Detail != "() -> str mod" || it.InsertText != "ld-obj" {
		t.Fatalf("labelDetails object not flattened: %#v", it)
	}
	if it := byLabel["ld-str"]; it.Detail != "sig-str" {
		t.Fatalf("labelDetails string not flattened: %#v", it)
	}
	if it := byLabel["te"]; it.InsertText != "te_new" {
		t.Fatalf("textEdit newText not used: %#v", it)
	}
	if it := byLabel["it"]; it.InsertText != "it_text" {
		t.Fatalf("insertText not used: %#v", it)
	}
	if it := byLabel["plain"]; it.InsertText != "plain" {
		t.Fatalf("insertText fallback to label failed: %#v", it)
	}
	if it := byLabel["server-checks"]; it.Detail != "reg=true progress=true config=true" {
		t.Fatalf("server request handling failed: %#v", it)
	}
	syncItem, ok := byLabel["sync:1:0:1"]
	if !ok {
		t.Fatalf("expected initial didOpen sync item, got %#v", items)
	}
	if syncItem.Detail != "= Hello" {
		t.Fatalf("unexpected synced content: %q", syncItem.Detail)
	}

	// Same content: no extra didOpen/didChange.
	items, err = c.Complete(ctx, path, "= Hello", 0, 2)
	if err != nil {
		t.Fatalf("Complete same content: %v", err)
	}
	if !hasItem(items, "sync:1:0:1") {
		t.Fatalf("unexpected sync after same content: %#v", labels(items))
	}

	// Changed content: one didChange, version 2.
	items, err = c.Complete(ctx, path, "= Hello world", 0, 2)
	if err != nil {
		t.Fatalf("Complete changed content: %v", err)
	}
	if !hasItem(items, "sync:1:1:2") {
		t.Fatalf("unexpected sync after changed content: %#v", labels(items))
	}

	// Plain array completion response on a separate document.
	arrayPath := filepath.Join(root, "array.typ")
	items, err = c.Complete(ctx, arrayPath, "#let ARRAY_MODE", 0, 1)
	if err != nil {
		t.Fatalf("Complete array: %v", err)
	}
	if !hasItem(items, "hello") || !hasItem(items, "sync:1:0:1") {
		t.Fatalf("unexpected array items: %#v", labels(items))
	}

	// Close is idempotent and subsequent calls fail with ErrClosed.
	if err := c.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	if _, err := c.Complete(ctx, path, "= Hello", 0, 2); !errors.Is(err, ErrClosed) {
		t.Fatalf("expected ErrClosed after Close, got %v", err)
	}
}

func TestHoverDefinitionFormat(t *testing.T) {
	c := fakeServer(t, "")
	ctx := testContext(t)
	path := filepath.Join(t.TempDir(), "main.typ")

	cases := []struct {
		content string
		want    string
	}{
		{"#let x", "hover:#let x"},
		{"HOVER_STRING", "plain hover text"},
		{"HOVER_ARRAY", "code block\n\nplain text"},
		{"HOVER_NULL", ""},
	}
	for _, tc := range cases {
		got, err := c.Hover(ctx, path, tc.content, 0, 1)
		if err != nil {
			t.Fatalf("Hover(%q): %v", tc.content, err)
		}
		if got != tc.want {
			t.Fatalf("Hover(%q) = %q, want %q", tc.content, got, tc.want)
		}
	}

	locs, err := c.Definition(ctx, path, "DEF_ARRAY", 0, 0)
	if err != nil {
		t.Fatalf("Definition array: %v", err)
	}
	if len(locs) != 2 || locs[0].URI != "file:///one.typ" || locs[1].URI != "file:///two.typ" {
		t.Fatalf("unexpected array locations: %#v", locs)
	}
	if locs[0].Range.Start.Line != 0 || locs[0].Range.End.Character != 5 {
		t.Fatalf("unexpected range: %#v", locs[0].Range)
	}

	locs, err = c.Definition(ctx, path, "DEF_LINK", 0, 0)
	if err != nil {
		t.Fatalf("Definition link: %v", err)
	}
	if len(locs) != 1 || locs[0].URI != "file:///def.typ" {
		t.Fatalf("unexpected link location: %#v", locs)
	}
	if locs[0].Range.Start.Line != 1 || locs[0].Range.Start.Character != 2 || locs[0].Range.End.Character != 4 {
		t.Fatalf("expected targetSelectionRange, got %#v", locs[0].Range)
	}

	locs, err = c.Definition(ctx, path, "plain", 0, 0)
	if err != nil {
		t.Fatalf("Definition single: %v", err)
	}
	if len(locs) != 1 || locs[0].URI != "file:///single.typ" {
		t.Fatalf("unexpected single location: %#v", locs)
	}

	locs, err = c.Definition(ctx, path, "DEF_NULL", 0, 0)
	if err != nil {
		t.Fatalf("Definition null: %v", err)
	}
	if len(locs) != 0 {
		t.Fatalf("expected no locations, got %#v", locs)
	}

	got, err := c.Format(ctx, path, "hello world")
	if err != nil {
		t.Fatalf("Format: %v", err)
	}
	if got != "HELLO WORLD" {
		t.Fatalf("Format = %q, want %q", got, "HELLO WORLD")
	}

	got, err = c.Format(ctx, path, "FMT_NULL")
	if err != nil {
		t.Fatalf("Format null: %v", err)
	}
	if got != "FMT_NULL" {
		t.Fatalf("Format null changed content: %q", got)
	}

	got, err = c.Format(ctx, path, "foo\nbar")
	if err != nil {
		t.Fatalf("Format multiline: %v", err)
	}
	if got != "FOO\nBAR" {
		t.Fatalf("Format multiline = %q", got)
	}

	got, err = c.Format(ctx, path, "a😀b")
	if err != nil {
		t.Fatalf("Format unicode: %v", err)
	}
	if got != "A😀B" {
		t.Fatalf("Format unicode = %q, want %q", got, "A😀B")
	}
}

func TestCompletionErrorPropagation(t *testing.T) {
	c := fakeServer(t, "")
	ctx := testContext(t)
	path := filepath.Join(t.TempDir(), "main.typ")

	_, err := c.Complete(ctx, path, "COMPLETE_ERROR", 0, 0)
	if err == nil {
		t.Fatalf("expected error")
	}
	var rpcErr *RPCError
	if !errors.As(err, &rpcErr) {
		t.Fatalf("expected RPCError, got %T: %v", err, err)
	}
	if rpcErr.Code != -32601 || !strings.Contains(rpcErr.Message, "completion failed") {
		t.Fatalf("unexpected RPCError: %#v", rpcErr)
	}

	// Client remains usable after an error response.
	if _, err := c.Hover(ctx, path, "#let x", 0, 0); err != nil {
		t.Fatalf("Hover after error: %v", err)
	}
}

func TestCancellationPrompt(t *testing.T) {
	c := fakeServer(t, "")
	path := filepath.Join(t.TempDir(), "main.typ")

	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := c.Complete(ctx, path, "COMPLETE_HANG", 0, 0)
	elapsed := time.Since(start)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
	if elapsed > time.Second {
		t.Fatalf("cancellation took too long: %v", elapsed)
	}

	// Server is still responsive and the pending waiter was cleaned up.
	ctx2 := testContext(t)
	if _, err := c.Hover(ctx2, path, "#let x", 0, 0); err != nil {
		t.Fatalf("Hover after cancel: %v", err)
	}
}

func TestProcessCrash(t *testing.T) {
	c := fakeServer(t, "")
	ctx := testContext(t)
	path := filepath.Join(t.TempDir(), "main.typ")
	_, err := c.Complete(ctx, path, "CRASH", 0, 0)
	if err == nil {
		t.Fatalf("expected error from crashed server")
	}
	if !strings.Contains(err.Error(), "exited") && !strings.Contains(err.Error(), "write") {
		t.Fatalf("expected clear process error, got %v", err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("Close after crash: %v", err)
	}
}

func TestInitializeError(t *testing.T) {
	c := fakeServer(t, "init-error")
	ctx := testContext(t)
	err := c.Start(ctx)
	if err == nil {
		t.Fatalf("expected initialize error")
	}
	var rpcErr *RPCError
	if !errors.As(err, &rpcErr) || rpcErr.Code != -32002 {
		t.Fatalf("expected RPCError -32002, got %T: %v", err, err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
}

func TestInitializeProcessExit(t *testing.T) {
	c := fakeServer(t, "init-exit")
	ctx := testContext(t)
	err := c.Start(ctx)
	if err == nil {
		t.Fatalf("expected initialize error from process exit")
	}
	if !strings.Contains(err.Error(), "exited") {
		t.Fatalf("expected clear exit error, got %v", err)
	}
	if !strings.Contains(err.Error(), "init boom") {
		t.Fatalf("expected stderr diagnostics, got %v", err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
}

func TestInitializeTimeoutCleanup(t *testing.T) {
	c := fakeServer(t, "init-hang")
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	if err := c.Start(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
	done := make(chan struct{})
	go func() {
		_ = c.Close()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatalf("Close deadlocked after initialize timeout")
	}
}

func TestCloseStubbornServer(t *testing.T) {
	c := fakeServer(t, "stubborn")
	ctx := testContext(t)
	if err := c.Start(ctx); err != nil {
		t.Fatalf("Start: %v", err)
	}
	start := time.Now()
	if err := c.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("Close took too long: %v", elapsed)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
}

func TestEmptyPath(t *testing.T) {
	c := fakeServer(t, "")
	ctx := testContext(t)
	if _, err := c.Complete(ctx, "", "x", 0, 0); err == nil {
		t.Fatalf("expected error for empty path")
	}
	if _, err := c.Hover(ctx, "", "x", 0, 0); err == nil {
		t.Fatalf("expected error for empty path")
	}
	if _, err := c.Definition(ctx, "", "x", 0, 0); err == nil {
		t.Fatalf("expected error for empty path")
	}
	if _, err := c.Format(ctx, "", "x"); err == nil {
		t.Fatalf("expected error for empty path")
	}
}

func TestConcurrentRequests(t *testing.T) {
	c := fakeServer(t, "")
	ctx := testContext(t)
	root := t.TempDir()

	var wg sync.WaitGroup
	errCh := make(chan error, 8)
	for i := 0; i < 4; i++ {
		i := i
		wg.Add(2)
		go func() {
			defer wg.Done()
			path := filepath.Join(root, fmt.Sprintf("f%d.typ", i))
			if _, err := c.Complete(ctx, path, "= Hello", 0, 0); err != nil {
				errCh <- err
			}
		}()
		go func() {
			defer wg.Done()
			path := filepath.Join(root, fmt.Sprintf("h%d.typ", i))
			if _, err := c.Hover(ctx, path, "#let x", 0, 0); err != nil {
				errCh <- err
			}
		}()
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent request failed: %v", err)
	}
}

func hasItem(items []CompletionItem, label string) bool {
	for _, it := range items {
		if it.Label == label {
			return true
		}
	}
	return false
}

func labels(items []CompletionItem) []string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.Label)
	}
	return out
}

// --- Fake LSP server (test binary re-exec) ---

type helperDoc struct {
	text    string
	version int
	opens   int
	changes int
}

type helperPendingCompletion struct {
	id  json.RawMessage
	doc helperDoc
}

func TestHelperProcess(t *testing.T) {
	found := -1
	for i, arg := range os.Args {
		if arg == "--fake-lsp" {
			found = i
			break
		}
	}
	if found < 0 {
		return
	}
	mode := ""
	if found+1 < len(os.Args) {
		mode = os.Args[found+1]
	}
	runFakeServer(mode)
	os.Exit(0)
}

func helperReadFrame(r *bufio.Reader) ([]byte, error) {
	length := -1
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		idx := strings.IndexByte(line, ':')
		if idx < 0 {
			return nil, fmt.Errorf("bad header")
		}
		if strings.EqualFold(strings.TrimSpace(line[:idx]), "content-length") {
			n, err := strconv.Atoi(strings.TrimSpace(line[idx+1:]))
			if err != nil {
				return nil, err
			}
			length = n
		}
	}
	if length < 0 {
		return nil, errors.New("missing length")
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(r, body); err != nil {
		return nil, err
	}
	return body, nil
}

func helperWriteFrame(w io.Writer, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	fmt.Fprintf(&buf, "Content-Length: %d\r\n\r\n", len(data))
	buf.Write(data)
	_, err = w.Write(buf.Bytes())
	return err
}

func helperIsNull(result, errRaw json.RawMessage) bool {
	r := strings.TrimSpace(string(result))
	e := strings.TrimSpace(string(errRaw))
	if e != "" && e != "null" {
		return false
	}
	return r == "null"
}

func helperIsArrayLen(result, errRaw json.RawMessage, want int) bool {
	r := strings.TrimSpace(string(result))
	e := strings.TrimSpace(string(errRaw))
	if e != "" && e != "null" {
		return false
	}
	var arr []json.RawMessage
	if json.Unmarshal([]byte(r), &arr) != nil {
		return false
	}
	return len(arr) == want
}

func helperRange(sl, sc, el, ec int) map[string]any {
	return map[string]any{
		"start": map[string]any{"line": sl, "character": sc},
		"end":   map[string]any{"line": el, "character": ec},
	}
}

func helperEdit(sl, sc, el, ec int, newText string) map[string]any {
	return map[string]any{
		"range":   helperRange(sl, sc, el, ec),
		"newText": newText,
	}
}

func helperCompletionItems(d helperDoc, regOK, progressOK, configOK bool) []any {
	return []any{
		map[string]any{
			"label":         "hello",
			"kind":          3,
			"detail":        "fn hello()",
			"documentation": map[string]any{"kind": "markdown", "value": "**doc**"},
			"sortText":      "a",
		},
		map[string]any{
			"label":         "docstr",
			"documentation": "plain docs",
		},
		map[string]any{
			"label":        "ld-obj",
			"labelDetails": map[string]any{"detail": "() -> str", "description": "mod"},
		},
		map[string]any{
			"label":        "ld-str",
			"labelDetails": "sig-str",
		},
		map[string]any{
			"label":    "te",
			"textEdit": helperEdit(0, 0, 0, 2, "te_new"),
		},
		map[string]any{
			"label":      "it",
			"insertText": "it_text",
		},
		map[string]any{
			"label": "plain",
		},
		map[string]any{
			"label":  "server-checks",
			"detail": fmt.Sprintf("reg=%t progress=%t config=%t", regOK, progressOK, configOK),
		},
		map[string]any{
			"label":  fmt.Sprintf("sync:%d:%d:%d", d.opens, d.changes, d.version),
			"detail": d.text,
		},
	}
}

func runFakeServer(mode string) {
	in := bufio.NewReader(os.Stdin)
	out := os.Stdout
	docs := map[string]*helperDoc{}
	regOK, progressOK, configOK := false, false, false
	var pending *helperPendingCompletion

	fail := func(format string, args ...any) {
		fmt.Fprintf(os.Stderr, format+"\n", args...)
		os.Exit(2)
	}

	write := func(v any) {
		if err := helperWriteFrame(out, v); err != nil {
			fail("fake server write: %v", err)
		}
	}
	writeErr := func(id json.RawMessage, code int, msg string) {
		write(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(id),
			"error": map[string]any{
				"code":    code,
				"message": msg,
			},
		})
	}
	complete := func(p *helperPendingCompletion) {
		items := helperCompletionItems(p.doc, regOK, progressOK, configOK)
		if strings.Contains(p.doc.text, "ARRAY_MODE") {
			write(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(p.id), "result": items})
			return
		}
		write(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(p.id),
			"result": map[string]any{
				"isIncomplete": false,
				"items":        items,
			},
		})
	}

	for {
		body, err := helperReadFrame(in)
		if err != nil {
			if mode == "stubborn" {
				for {
					time.Sleep(time.Hour)
				}
			}
			return
		}
		var msg struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Method  string          `json:"method"`
			Params  json.RawMessage `json:"params"`
			Result  json.RawMessage `json:"result"`
			Error   json.RawMessage `json:"error"`
		}
		if json.Unmarshal(body, &msg) != nil {
			continue
		}
		if msg.Method == "" {
			// Response from client to one of our server->client requests.
			idRaw := strings.TrimSpace(string(msg.ID))
			switch idRaw {
			case `"srv-reg"`:
				regOK = helperIsNull(msg.Result, msg.Error)
			case "8888":
				progressOK = helperIsNull(msg.Result, msg.Error)
			case "7777":
				configOK = helperIsArrayLen(msg.Result, msg.Error, 1)
				if pending != nil {
					complete(pending)
					pending = nil
				}
			}
			continue
		}

		idTrim := strings.TrimSpace(string(msg.ID))
		hasID := len(idTrim) > 0 && idTrim != "null"

		switch msg.Method {
		case "initialize":
			switch mode {
			case "init-error":
				writeErr(msg.ID, -32002, "initialize exploded")
				continue
			case "init-exit":
				fmt.Fprintln(os.Stderr, "fake tinymist init boom")
				os.Exit(1)
			case "init-hang":
				continue
			}
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      json.RawMessage(msg.ID),
				"result": map[string]any{
					"capabilities": map[string]any{
						"textDocumentSync": 1,
						"completionProvider": map[string]any{
							"triggerCharacters": []string{"."},
						},
						"hoverProvider":              true,
						"definitionProvider":         true,
						"documentFormattingProvider": true,
					},
					"serverInfo": map[string]any{"name": "fake-tinymist", "version": "0.1"},
				},
			})
		case "initialized":
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      "srv-reg",
				"method":  "client/registerCapability",
				"params": map[string]any{
					"registrations": []any{},
				},
			})
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      8888,
				"method":  "window/workDoneProgress/create",
				"params":  map[string]any{"token": "fake-token"},
			})
		case "shutdown":
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      json.RawMessage(msg.ID),
				"result":  nil,
			})
		case "exit":
			if mode == "stubborn" {
				continue
			}
			os.Exit(0)
		case "textDocument/didOpen":
			var params struct {
				TextDocument struct {
					URI     string `json:"uri"`
					Version int    `json:"version"`
					Text    string `json:"text"`
				} `json:"textDocument"`
			}
			if json.Unmarshal(msg.Params, &params) != nil {
				fail("bad didOpen params")
			}
			d := docs[params.TextDocument.URI]
			if d == nil {
				d = &helperDoc{}
				docs[params.TextDocument.URI] = d
			}
			d.opens++
			d.version = params.TextDocument.Version
			d.text = params.TextDocument.Text
		case "textDocument/didChange":
			var params struct {
				TextDocument struct {
					URI     string `json:"uri"`
					Version int    `json:"version"`
				} `json:"textDocument"`
				ContentChanges []struct {
					Text string `json:"text"`
				} `json:"contentChanges"`
			}
			if json.Unmarshal(msg.Params, &params) != nil {
				fail("bad didChange params")
			}
			d := docs[params.TextDocument.URI]
			if d == nil {
				d = &helperDoc{}
				docs[params.TextDocument.URI] = d
			}
			d.changes++
			d.version = params.TextDocument.Version
			if len(params.ContentChanges) > 0 {
				d.text = params.ContentChanges[len(params.ContentChanges)-1].Text
			}
		case "textDocument/completion":
			if !hasID {
				continue
			}
			var params struct {
				TextDocument struct {
					URI string `json:"uri"`
				} `json:"textDocument"`
			}
			if json.Unmarshal(msg.Params, &params) != nil {
				fail("bad completion params")
			}
			d := docs[params.TextDocument.URI]
			if d == nil {
				d = &helperDoc{}
			}
			snapshot := *d
			switch {
			case strings.Contains(snapshot.text, "COMPLETE_HANG"):
				continue
			case strings.Contains(snapshot.text, "COMPLETE_ERROR"):
				writeErr(msg.ID, -32601, "completion failed")
				continue
			case strings.Contains(snapshot.text, "CRASH"):
				fmt.Fprintln(os.Stderr, "fake crash")
				os.Exit(1)
			}
			pending = &helperPendingCompletion{id: append([]byte(nil), msg.ID...), doc: snapshot}
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      7777,
				"method":  "workspace/configuration",
				"params": map[string]any{
					"items": []any{map[string]any{"section": "tinymist"}},
				},
			})
		case "textDocument/hover":
			var params struct {
				TextDocument struct {
					URI string `json:"uri"`
				} `json:"textDocument"`
			}
			if json.Unmarshal(msg.Params, &params) != nil {
				fail("bad hover params")
			}
			d := docs[params.TextDocument.URI]
			if d == nil {
				d = &helperDoc{}
			}
			var result any
			switch {
			case strings.Contains(d.text, "HOVER_NULL"):
				result = nil
			case strings.Contains(d.text, "HOVER_STRING"):
				result = map[string]any{"contents": "plain hover text"}
			case strings.Contains(d.text, "HOVER_ARRAY"):
				result = map[string]any{
					"contents": []any{
						map[string]any{"language": "typst", "value": "code block"},
						"plain text",
					},
				}
			default:
				result = map[string]any{
					"contents": map[string]any{"kind": "markdown", "value": "hover:" + d.text},
				}
			}
			write(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(msg.ID), "result": result})
		case "textDocument/definition":
			var params struct {
				TextDocument struct {
					URI string `json:"uri"`
				} `json:"textDocument"`
			}
			if json.Unmarshal(msg.Params, &params) != nil {
				fail("bad definition params")
			}
			d := docs[params.TextDocument.URI]
			if d == nil {
				d = &helperDoc{}
			}
			r1 := helperRange(0, 0, 0, 5)
			var result any
			switch {
			case strings.Contains(d.text, "DEF_NULL"):
				result = nil
			case strings.Contains(d.text, "DEF_ARRAY"):
				result = []any{
					map[string]any{"uri": "file:///one.typ", "range": r1},
					map[string]any{"uri": "file:///two.typ", "range": helperRange(2, 1, 2, 3)},
				}
			case strings.Contains(d.text, "DEF_LINK"):
				result = []any{
					map[string]any{
						"targetUri":            "file:///def.typ",
						"targetRange":          helperRange(0, 0, 1, 0),
						"targetSelectionRange": helperRange(1, 2, 1, 4),
					},
				}
			default:
				result = map[string]any{"uri": "file:///single.typ", "range": r1}
			}
			write(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(msg.ID), "result": result})
		case "textDocument/formatting":
			var params struct {
				TextDocument struct {
					URI string `json:"uri"`
				} `json:"textDocument"`
			}
			if json.Unmarshal(msg.Params, &params) != nil {
				fail("bad formatting params")
			}
			d := docs[params.TextDocument.URI]
			if d == nil {
				d = &helperDoc{}
			}
			var result any
			switch {
			case strings.Contains(d.text, "FMT_NULL"):
				result = nil
			case d.text == "hello world":
				result = []any{
					helperEdit(0, 6, 0, 11, "WORLD"),
					helperEdit(0, 0, 0, 5, "HELLO"),
				}
			case d.text == "foo\nbar":
				result = []any{
					helperEdit(1, 0, 1, 3, "BAR"),
					helperEdit(0, 0, 0, 3, "FOO"),
				}
			case d.text == "a😀b":
				result = []any{
					helperEdit(0, 3, 0, 4, "B"),
					helperEdit(0, 0, 0, 1, "A"),
				}
			default:
				result = []any{}
			}
			write(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(msg.ID), "result": result})
		default:
			if hasID {
				write(map[string]any{
					"jsonrpc": "2.0",
					"id":      json.RawMessage(msg.ID),
					"result":  nil,
				})
			}
		}
	}
}
