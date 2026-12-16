// Package tinymist provides a small JSON-RPC/LSP client for the optional
// tinymist Typst language server (stdio transport with Content-Length framing).
package tinymist

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

const maxMessageSize = 64 << 20 // 64 MiB safety limit for a single LSP frame

// CompletionItem is the flattened representation of an LSP CompletionItem
// returned to the frontend.
type CompletionItem struct {
	Label         string `json:"label"`
	Kind          int    `json:"kind"`
	Detail        string `json:"detail"`
	Documentation string `json:"documentation"`
	InsertText    string `json:"insertText"`
	SortText      string `json:"sortText"`
}

// Position is a 0-based LSP position. Character is measured in UTF-16 code
// units as required by the LSP specification.
type Position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

// Range is an LSP range with 0-based start and end positions.
type Range struct {
	Start Position `json:"start"`
	End   Position `json:"end"`
}

// Location is an LSP location (definition target).
type Location struct {
	URI   string `json:"uri"`
	Range Range  `json:"range"`
}

// RPCError is a JSON-RPC error returned by the language server.
type RPCError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

func (e *RPCError) Error() string {
	if e == nil {
		return "tinymist: rpc error"
	}
	return fmt.Sprintf("tinymist: rpc error %d: %s", e.Code, e.Message)
}

// ErrClosed is returned when an operation is attempted on a closed client.
var ErrClosed = errors.New("tinymist: client is closed")

// Client is a JSON-RPC/LSP client for a single tinymist language server
// process. It starts the process lazily on the first request (or explicitly
// via Start) and is safe for concurrent use.
type Client struct {
	bin  string
	args []string
	root string

	startSem  chan struct{}
	opSem     chan struct{}
	closeDone chan struct{}

	stateMu sync.Mutex
	closed  bool
	proc    *process

	idCounter atomic.Int64

	pendingMu sync.Mutex
	pending   map[int64]*pendingCall

	docsMu sync.Mutex
	docs   map[string]*docState
}

type process struct {
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	stdout  io.ReadCloser
	done    chan struct{}
	writeCh chan []byte
	cancel  context.CancelFunc
	stderr  *stderrBuffer
	errMu   sync.Mutex
	exitErr error
}

type docState struct {
	proc    *process
	version int
	content string
}

type pendingCall struct {
	proc *process
	ch   chan rpcOutcome
}

type rpcOutcome struct {
	result json.RawMessage
	err    *RPCError
}

type rpcMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
	Result  json.RawMessage `json:"result"`
	Error   *RPCError       `json:"error"`
}

type rpcRequest struct {
	JSONRPC string `json:"jsonrpc"`
	ID      int64  `json:"id"`
	Method  string `json:"method"`
	Params  any    `json:"params,omitempty"`
}

type rpcNotification struct {
	JSONRPC string `json:"jsonrpc"`
	Method  string `json:"method"`
	Params  any    `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result"`
}

// New creates a client that launches bin with args in root (the workspace
// folder). The process is not started until Start or the first request.
// The package never looks up PATH itself; callers pass the binary and its
// arguments (for example bin="tinymist", args=[]string{"lsp"}).
func New(bin string, args []string, root string) *Client {
	root = strings.TrimSpace(root)
	if root == "" {
		if wd, err := os.Getwd(); err == nil {
			root = wd
		}
	} else if abs, err := filepath.Abs(root); err == nil {
		root = abs
	}
	root = filepath.Clean(root)
	return &Client{
		bin:       bin,
		args:      append([]string(nil), args...),
		root:      root,
		startSem:  make(chan struct{}, 1),
		opSem:     make(chan struct{}, 1),
		closeDone: make(chan struct{}),
		pending:   make(map[int64]*pendingCall),
		docs:      make(map[string]*docState),
	}
}

// FileURI converts a filesystem path to a properly escaped canonical file://
// URI (absolute path).
func FileURI(path string) (string, error) {
	if strings.TrimSpace(path) == "" {
		return "", errors.New("tinymist: empty document path")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", fmt.Errorf("tinymist: resolve path %q: %w", path, err)
	}
	abs = filepath.Clean(abs)
	slash := filepath.ToSlash(abs)
	if runtime.GOOS == "windows" && !strings.HasPrefix(slash, "/") {
		slash = "/" + slash
	}
	u := &url.URL{Scheme: "file", Path: slash}
	return u.String(), nil
}

func normalizeContext(ctx context.Context) context.Context {
	if ctx == nil {
		return context.Background()
	}
	return ctx
}

func acquireSem(ctx context.Context, sem chan struct{}) error {
	select {
	case sem <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func releaseSem(sem chan struct{}) {
	<-sem
}

// Start launches the language server and performs the initialize/initialized
// handshake. It is idempotent if the process is already running.
func (c *Client) Start(ctx context.Context) error {
	ctx = normalizeContext(ctx)
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("tinymist: start: %w", err)
	}
	if err := acquireSem(ctx, c.startSem); err != nil {
		return fmt.Errorf("tinymist: start: %w", err)
	}
	defer releaseSem(c.startSem)
	return c.startLocked(ctx)
}

func (c *Client) ensureStarted(ctx context.Context) (*process, error) {
	c.stateMu.Lock()
	if c.closed {
		c.stateMu.Unlock()
		return nil, ErrClosed
	}
	if p := c.proc; p != nil {
		c.stateMu.Unlock()
		select {
		case <-p.done:
			return nil, c.procError(p)
		default:
			return p, nil
		}
	}
	c.stateMu.Unlock()

	if err := acquireSem(ctx, c.startSem); err != nil {
		return nil, err
	}
	defer releaseSem(c.startSem)
	if err := c.startLocked(ctx); err != nil {
		return nil, err
	}
	c.stateMu.Lock()
	p := c.proc
	c.stateMu.Unlock()
	if p == nil {
		return nil, errors.New("tinymist: language server is not running")
	}
	return p, nil
}

func (c *Client) startLocked(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("tinymist: start: %w", err)
	}

	c.stateMu.Lock()
	if c.closed {
		c.stateMu.Unlock()
		return ErrClosed
	}
	if p := c.proc; p != nil {
		select {
		case <-p.done:
			c.stateMu.Unlock()
			return c.procError(p)
		default:
			c.stateMu.Unlock()
			return nil
		}
	}
	c.stateMu.Unlock()

	if strings.TrimSpace(c.bin) == "" {
		return errors.New("tinymist: language server binary path is empty")
	}

	lifeCtx, cancel := context.WithCancel(context.Background())
	cmd := exec.CommandContext(lifeCtx, c.bin, c.args...)
	if c.root != "" {
		cmd.Dir = c.root
	}
	cmd.WaitDelay = 2 * time.Second
	stderr := &stderrBuffer{max: 8192}
	cmd.Stderr = stderr

	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return fmt.Errorf("tinymist: create stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		_ = stdin.Close()
		return fmt.Errorf("tinymist: create stdout pipe: %w", err)
	}
	if err := cmd.Start(); err != nil {
		cancel()
		_ = stdin.Close()
		return fmt.Errorf("tinymist: start %q: %w", c.bin, err)
	}

	p := &process{
		cmd:     cmd,
		stdin:   stdin,
		stdout:  stdout,
		done:    make(chan struct{}),
		writeCh: make(chan []byte, 128),
		cancel:  cancel,
		stderr:  stderr,
	}
	go c.writeLoop(p)
	go c.readLoop(p)

	c.stateMu.Lock()
	if c.closed {
		c.stateMu.Unlock()
		c.abortProcess(p)
		return ErrClosed
	}
	c.proc = p
	c.stateMu.Unlock()

	fail := func(err error) error {
		c.abortProcess(p)
		c.stateMu.Lock()
		if c.proc == p {
			c.proc = nil
		}
		c.stateMu.Unlock()
		return err
	}

	rootURI, uriErr := FileURI(c.root)
	if uriErr != nil {
		return fail(fmt.Errorf("tinymist: initialize: %w", uriErr))
	}

	initParams := map[string]any{
		"processId": os.Getpid(),
		"clientInfo": map[string]any{
			"name":    "littera",
			"version": "1.0.0",
		},
		"rootPath": c.root,
		"rootUri":  rootURI,
		"workspaceFolders": []any{
			map[string]any{
				"uri":  rootURI,
				"name": filepath.Base(c.root),
			},
		},
		"capabilities": map[string]any{
			"workspace": map[string]any{
				"applyEdit":              false,
				"configuration":          true,
				"workspaceFolders":       true,
				"didChangeConfiguration": map[string]any{"dynamicRegistration": false},
			},
			"textDocument": map[string]any{
				"synchronization": map[string]any{
					"dynamicRegistration": false,
					"willSave":            false,
					"willSaveWaitUntil":   false,
					"didSave":             false,
				},
				"completion": map[string]any{
					"dynamicRegistration": false,
					"completionItem": map[string]any{
						"snippetSupport":          false,
						"documentationFormat":     []string{"markdown", "plaintext"},
						"insertReplaceSupport":    false,
						"deprecatedSupport":       true,
						"preselectSupport":        true,
						"labelDetailsSupport":     true,
						"commitCharactersSupport": false,
					},
					"completionItemKind": map[string]any{
						"valueSet": []int{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25},
					},
				},
				"hover": map[string]any{
					"dynamicRegistration": false,
					"contentFormat":       []string{"markdown", "plaintext"},
				},
				"definition": map[string]any{
					"dynamicRegistration": false,
					"linkSupport":         true,
				},
				"formatting": map[string]any{
					"dynamicRegistration": false,
				},
				"publishDiagnostics": map[string]any{
					"relatedInformation": true,
				},
			},
			"window": map[string]any{
				"workDoneProgress": true,
			},
			"general": map[string]any{
				"positionEncodings": []string{"utf-16"},
			},
		},
	}

	if _, err := c.sendRequest(ctx, p, "initialize", initParams); err != nil {
		return fail(fmt.Errorf("tinymist: initialize: %w", err))
	}
	if err := c.sendNotification(ctx, p, "initialized", struct{}{}); err != nil {
		return fail(fmt.Errorf("tinymist: initialized notification: %w", err))
	}

	c.stateMu.Lock()
	if c.closed || c.proc != p {
		c.stateMu.Unlock()
		return fail(ErrClosed)
	}
	c.stateMu.Unlock()
	return nil
}

func (c *Client) abortProcess(p *process) {
	if p.cancel != nil {
		p.cancel()
	}
	if p.cmd != nil && p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
	_ = p.stdin.Close()
	_ = p.stdout.Close()
	select {
	case <-p.done:
	case <-time.After(2 * time.Second):
	}
}

// Close shuts the language server down gracefully (shutdown request + exit
// notification), then kills it if it does not exit promptly. It is idempotent
// and safe to call concurrently.
func (c *Client) Close() error {
	c.stateMu.Lock()
	if c.closed {
		done := c.closeDone
		c.stateMu.Unlock()
		<-done
		return nil
	}
	c.closed = true
	p := c.proc
	c.stateMu.Unlock()

	if p != nil {
		select {
		case <-p.done:
		default:
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
			_, _ = c.sendRequest(shutdownCtx, p, "shutdown", nil)
			cancel()
			exitCtx, exitCancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
			_ = c.sendNotification(exitCtx, p, "exit", nil)
			exitCancel()
			_ = p.stdin.Close()

			select {
			case <-p.done:
			case <-time.After(250 * time.Millisecond):
				if p.cancel != nil {
					p.cancel()
				}
				if p.cmd != nil && p.cmd.Process != nil {
					_ = p.cmd.Process.Kill()
				}
				_ = p.stdout.Close()
				select {
				case <-p.done:
				case <-time.After(2 * time.Second):
				}
			}
		}
		c.stateMu.Lock()
		if c.proc == p {
			c.proc = nil
		}
		c.stateMu.Unlock()
	}
	close(c.closeDone)
	return nil
}

// readLoop reads framed LSP messages from stdout, dispatches responses and
// server requests, and tears the process down when the stream ends.
func (c *Client) readLoop(p *process) {
	r := bufio.NewReader(p.stdout)
	var readErr error
	for {
		body, err := readFrame(r)
		if err != nil {
			readErr = err
			break
		}
		var msg rpcMessage
		if err := json.Unmarshal(body, &msg); err != nil {
			// Ignore malformed JSON bodies with valid framing.
			continue
		}
		c.dispatch(p, &msg)
	}
	c.finishProc(p, readErr)
}

func readFrame(r *bufio.Reader) ([]byte, error) {
	contentLength := -1
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			if errors.Is(err, io.EOF) && len(line) == 0 {
				return nil, io.EOF
			}
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		idx := strings.IndexByte(line, ':')
		if idx < 0 {
			return nil, fmt.Errorf("tinymist: malformed LSP header %q", line)
		}
		key := strings.ToLower(strings.TrimSpace(line[:idx]))
		val := strings.TrimSpace(line[idx+1:])
		if key == "content-length" {
			n, err := strconv.Atoi(val)
			if err != nil || n < 0 || n > maxMessageSize {
				return nil, fmt.Errorf("tinymist: invalid Content-Length %q", val)
			}
			contentLength = n
		}
	}
	if contentLength < 0 {
		return nil, errors.New("tinymist: LSP message missing Content-Length")
	}
	body := make([]byte, contentLength)
	if _, err := io.ReadFull(r, body); err != nil {
		return nil, err
	}
	return body, nil
}

func (c *Client) dispatch(p *process, msg *rpcMessage) {
	if msg == nil {
		return
	}
	id := bytes.TrimSpace(msg.ID)
	hasID := len(id) > 0 && !bytes.Equal(id, []byte("null"))
	if msg.Method != "" {
		if hasID {
			c.handleServerRequest(p, msg)
		}
		// Notifications (publishDiagnostics, logMessage, ...) are ignored.
		return
	}
	if !hasID {
		return
	}
	numericID, ok := parseRPCID(id)
	if !ok {
		return
	}
	c.pendingMu.Lock()
	call := c.pending[numericID]
	if call != nil && call.proc == p {
		delete(c.pending, numericID)
	} else {
		call = nil
	}
	c.pendingMu.Unlock()
	if call == nil {
		return
	}
	out := rpcOutcome{result: msg.Result, err: msg.Error}
	select {
	case call.ch <- out:
	default:
	}
}

func (c *Client) handleServerRequest(p *process, msg *rpcMessage) {
	id := append(json.RawMessage(nil), bytes.TrimSpace(msg.ID)...)
	var result any
	switch msg.Method {
	case "workspace/configuration":
		var params struct {
			Items []json.RawMessage `json:"items"`
		}
		if err := json.Unmarshal(msg.Params, &params); err == nil {
			result = make([]any, len(params.Items))
		} else {
			result = []any{}
		}
	case "workspace/workspaceFolders":
		result = nil
	case "client/registerCapability", "client/unregisterCapability", "window/workDoneProgress/create":
		result = nil
	default:
		result = nil
	}
	_ = c.writeMessage(context.Background(), p, rpcResponse{JSONRPC: "2.0", ID: id, Result: result})
}

func parseRPCID(raw json.RawMessage) (int64, bool) {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 {
		return 0, false
	}
	if b[0] == '"' {
		var s string
		if json.Unmarshal(b, &s) != nil {
			return 0, false
		}
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return 0, false
		}
		return n, true
	}
	n, err := strconv.ParseInt(string(b), 10, 64)
	if err != nil {
		return 0, false
	}
	return n, true
}

func (c *Client) finishProc(p *process, readErr error) {
	if p.cancel != nil {
		p.cancel()
	}
	waitErr := p.cmd.Wait()
	_ = p.stdin.Close()
	_ = p.stdout.Close()

	var reason error
	switch {
	case waitErr != nil:
		reason = waitErr
	case readErr != nil && !errors.Is(readErr, io.EOF):
		reason = readErr
	default:
		reason = errors.New("process exited")
	}
	msg := fmt.Sprintf("tinymist: language server exited: %v", reason)
	if stderr := p.stderr.String(); stderr != "" {
		if len(stderr) > 2048 {
			stderr = stderr[len(stderr)-2048:]
		}
		msg += ": " + stderr
	}
	exitErr := errors.New(msg)
	p.errMu.Lock()
	p.exitErr = exitErr
	p.errMu.Unlock()

	c.pendingMu.Lock()
	for id, call := range c.pending {
		if call.proc == p {
			delete(c.pending, id)
		}
	}
	c.pendingMu.Unlock()

	c.docsMu.Lock()
	for uri, d := range c.docs {
		if d.proc == p {
			delete(c.docs, uri)
		}
	}
	c.docsMu.Unlock()

	close(p.done)

	c.stateMu.Lock()
	if c.proc == p {
		c.proc = nil
	}
	c.stateMu.Unlock()
}

func (c *Client) procError(p *process) error {
	p.errMu.Lock()
	err := p.exitErr
	p.errMu.Unlock()
	if err != nil {
		return err
	}
	return errors.New("tinymist: language server is not running")
}

// writeLoop serializes all writes to the server's stdin. Callers only enqueue
// frames, so a stalled server can never block request dispatch or Close.
func (c *Client) writeLoop(p *process) {
	for {
		select {
		case <-p.done:
			return
		case frame := <-p.writeCh:
			if _, err := p.stdin.Write(frame); err != nil {
				if p.cancel != nil {
					p.cancel()
				}
				return
			}
		}
	}
}

func (c *Client) writeMessage(ctx context.Context, p *process, msg any) error {
	ctx = normalizeContext(ctx)
	if err := ctx.Err(); err != nil {
		return err
	}
	data, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("tinymist: encode message: %w", err)
	}
	var frame bytes.Buffer
	frame.Grow(len(data) + 32)
	fmt.Fprintf(&frame, "Content-Length: %d\r\n\r\n", len(data))
	frame.Write(data)

	select {
	case <-p.done:
		return c.procError(p)
	default:
	}
	select {
	case p.writeCh <- frame.Bytes():
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-p.done:
		return c.procError(p)
	}
}

func (c *Client) sendNotification(ctx context.Context, p *process, method string, params any) error {
	return c.writeMessage(ctx, p, rpcNotification{JSONRPC: "2.0", Method: method, Params: params})
}

func (c *Client) removePending(id int64) {
	c.pendingMu.Lock()
	delete(c.pending, id)
	c.pendingMu.Unlock()
}

func decodeResponse(out rpcOutcome) (json.RawMessage, error) {
	if out.err != nil {
		return nil, out.err
	}
	if len(bytes.TrimSpace(out.result)) == 0 {
		return json.RawMessage("null"), nil
	}
	return out.result, nil
}

func (c *Client) sendRequest(ctx context.Context, p *process, method string, params any) (json.RawMessage, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	id := c.idCounter.Add(1)
	call := &pendingCall{proc: p, ch: make(chan rpcOutcome, 1)}

	c.pendingMu.Lock()
	select {
	case <-p.done:
		c.pendingMu.Unlock()
		return nil, c.procError(p)
	default:
	}
	c.pending[id] = call
	c.pendingMu.Unlock()

	if err := c.writeMessage(ctx, p, rpcRequest{JSONRPC: "2.0", ID: id, Method: method, Params: params}); err != nil {
		c.removePending(id)
		select {
		case <-p.done:
			return nil, c.procError(p)
		default:
		}
		return nil, fmt.Errorf("tinymist: write %s request: %w", method, err)
	}

	select {
	case <-ctx.Done():
		c.removePending(id)
		return nil, ctx.Err()
	case out := <-call.ch:
		return decodeResponse(out)
	case <-p.done:
		select {
		case out := <-call.ch:
			return decodeResponse(out)
		default:
		}
		c.removePending(id)
		return nil, c.procError(p)
	}
}

func (c *Client) acquireOp(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return acquireSem(ctx, c.opSem)
}

func (c *Client) releaseOp() {
	releaseSem(c.opSem)
}

func (c *Client) syncDocument(ctx context.Context, p *process, uri, content string) error {
	c.docsMu.Lock()
	defer c.docsMu.Unlock()

	d := c.docs[uri]
	if d == nil || d.proc != p {
		params := map[string]any{
			"textDocument": map[string]any{
				"uri":        uri,
				"languageId": "typst",
				"version":    1,
				"text":       content,
			},
		}
		if err := c.sendNotification(ctx, p, "textDocument/didOpen", params); err != nil {
			return fmt.Errorf("tinymist: textDocument/didOpen: %w", err)
		}
		c.docs[uri] = &docState{proc: p, version: 1, content: content}
		return nil
	}
	if d.content == content {
		return nil
	}
	version := d.version + 1
	params := map[string]any{
		"textDocument": map[string]any{
			"uri":     uri,
			"version": version,
		},
		"contentChanges": []any{
			map[string]any{"text": content},
		},
	}
	if err := c.sendNotification(ctx, p, "textDocument/didChange", params); err != nil {
		return fmt.Errorf("tinymist: textDocument/didChange: %w", err)
	}
	d.version = version
	d.content = content
	return nil
}

// Complete requests completions at the given UTF-16 position.
func (c *Client) Complete(ctx context.Context, path, content string, line, char int) ([]CompletionItem, error) {
	ctx = normalizeContext(ctx)
	uri, err := FileURI(path)
	if err != nil {
		return nil, err
	}
	if err := c.acquireOp(ctx); err != nil {
		return nil, fmt.Errorf("tinymist: completion: %w", err)
	}
	defer c.releaseOp()

	p, err := c.ensureStarted(ctx)
	if err != nil {
		return nil, fmt.Errorf("tinymist: completion: %w", err)
	}
	if err := c.syncDocument(ctx, p, uri, content); err != nil {
		return nil, err
	}
	raw, err := c.sendRequest(ctx, p, "textDocument/completion", map[string]any{
		"textDocument": map[string]any{"uri": uri},
		"position":     Position{Line: line, Character: char},
		"context":      map[string]any{"triggerKind": 1},
	})
	if err != nil {
		return nil, fmt.Errorf("tinymist: completion: %w", err)
	}
	items, err := parseCompletionItems(raw)
	if err != nil {
		return nil, fmt.Errorf("tinymist: completion: %w", err)
	}
	return items, nil
}

// Hover requests hover information at the given UTF-16 position and returns
// flattened markdown/plaintext. An empty string is returned when the server
// has no hover for the position.
func (c *Client) Hover(ctx context.Context, path, content string, line, char int) (string, error) {
	ctx = normalizeContext(ctx)
	uri, err := FileURI(path)
	if err != nil {
		return "", err
	}
	if err := c.acquireOp(ctx); err != nil {
		return "", fmt.Errorf("tinymist: hover: %w", err)
	}
	defer c.releaseOp()

	p, err := c.ensureStarted(ctx)
	if err != nil {
		return "", fmt.Errorf("tinymist: hover: %w", err)
	}
	if err := c.syncDocument(ctx, p, uri, content); err != nil {
		return "", err
	}
	raw, err := c.sendRequest(ctx, p, "textDocument/hover", map[string]any{
		"textDocument": map[string]any{"uri": uri},
		"position":     Position{Line: line, Character: char},
	})
	if err != nil {
		return "", fmt.Errorf("tinymist: hover: %w", err)
	}
	text, err := parseHover(raw)
	if err != nil {
		return "", fmt.Errorf("tinymist: hover: %w", err)
	}
	return text, nil
}

// Definition requests definition locations at the given UTF-16 position.
// Location, []Location and LocationLink responses are normalized.
func (c *Client) Definition(ctx context.Context, path, content string, line, char int) ([]Location, error) {
	ctx = normalizeContext(ctx)
	uri, err := FileURI(path)
	if err != nil {
		return nil, err
	}
	if err := c.acquireOp(ctx); err != nil {
		return nil, fmt.Errorf("tinymist: definition: %w", err)
	}
	defer c.releaseOp()

	p, err := c.ensureStarted(ctx)
	if err != nil {
		return nil, fmt.Errorf("tinymist: definition: %w", err)
	}
	if err := c.syncDocument(ctx, p, uri, content); err != nil {
		return nil, err
	}
	raw, err := c.sendRequest(ctx, p, "textDocument/definition", map[string]any{
		"textDocument": map[string]any{"uri": uri},
		"position":     Position{Line: line, Character: char},
	})
	if err != nil {
		return nil, fmt.Errorf("tinymist: definition: %w", err)
	}
	locs, err := parseLocations(raw)
	if err != nil {
		return nil, fmt.Errorf("tinymist: definition: %w", err)
	}
	return locs, nil
}

// Format requests document formatting and applies the returned TextEdits to
// content. If the server returns null or no edits, content is returned
// unchanged.
func (c *Client) Format(ctx context.Context, path, content string) (string, error) {
	ctx = normalizeContext(ctx)
	uri, err := FileURI(path)
	if err != nil {
		return "", err
	}
	if err := c.acquireOp(ctx); err != nil {
		return "", fmt.Errorf("tinymist: formatting: %w", err)
	}
	defer c.releaseOp()

	p, err := c.ensureStarted(ctx)
	if err != nil {
		return "", fmt.Errorf("tinymist: formatting: %w", err)
	}
	if err := c.syncDocument(ctx, p, uri, content); err != nil {
		return "", err
	}
	raw, err := c.sendRequest(ctx, p, "textDocument/formatting", map[string]any{
		"textDocument": map[string]any{"uri": uri},
		"options": map[string]any{
			"tabSize":      2,
			"insertSpaces": true,
		},
	})
	if err != nil {
		return "", fmt.Errorf("tinymist: formatting: %w", err)
	}
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		return content, nil
	}
	var edits []textEdit
	if err := json.Unmarshal(b, &edits); err != nil {
		return "", fmt.Errorf("tinymist: formatting: decode edits: %w", err)
	}
	if len(edits) == 0 {
		return content, nil
	}
	out, err := applyEdits(content, edits)
	if err != nil {
		return "", fmt.Errorf("tinymist: formatting: %w", err)
	}
	return out, nil
}

type rawCompletion struct {
	Label         string          `json:"label"`
	Kind          int             `json:"kind"`
	Detail        string          `json:"detail"`
	Documentation json.RawMessage `json:"documentation"`
	LabelDetails  json.RawMessage `json:"labelDetails"`
	InsertText    string          `json:"insertText"`
	SortText      string          `json:"sortText"`
	TextEdit      json.RawMessage `json:"textEdit"`
}

func (r *rawCompletion) item() CompletionItem {
	it := CompletionItem{
		Label:         r.Label,
		Kind:          r.Kind,
		Detail:        r.Detail,
		Documentation: flattenMarkup(r.Documentation),
		InsertText:    r.InsertText,
		SortText:      r.SortText,
	}
	if ld := flattenLabelDetails(r.LabelDetails); ld != "" && strings.TrimSpace(it.Detail) == "" {
		it.Detail = ld
	}
	if te := completionTextEditNewText(r.TextEdit); te != "" {
		it.InsertText = te
	}
	if it.InsertText == "" {
		it.InsertText = r.Label
	}
	return it
}

func parseCompletionItems(raw json.RawMessage) ([]CompletionItem, error) {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		return []CompletionItem{}, nil
	}
	var rawItems []rawCompletion
	switch b[0] {
	case '[':
		if err := json.Unmarshal(b, &rawItems); err != nil {
			return nil, fmt.Errorf("decode completion items: %w", err)
		}
	case '{':
		var list struct {
			IsIncomplete bool            `json:"isIncomplete"`
			Items        []rawCompletion `json:"items"`
		}
		if err := json.Unmarshal(b, &list); err != nil {
			return nil, fmt.Errorf("decode completion list: %w", err)
		}
		rawItems = list.Items
	default:
		return nil, errors.New("unexpected completion result")
	}
	items := make([]CompletionItem, 0, len(rawItems))
	for i := range rawItems {
		items = append(items, rawItems[i].item())
	}
	return items, nil
}

func completionTextEditNewText(raw json.RawMessage) string {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) || b[0] != '{' {
		return ""
	}
	var te struct {
		NewText string `json:"newText"`
	}
	if err := json.Unmarshal(b, &te); err != nil {
		return ""
	}
	return te.NewText
}

func flattenLabelDetails(raw json.RawMessage) string {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		return ""
	}
	if b[0] == '"' {
		var s string
		if json.Unmarshal(b, &s) == nil {
			return s
		}
		return ""
	}
	if b[0] == '{' {
		var obj map[string]json.RawMessage
		if json.Unmarshal(b, &obj) != nil {
			return ""
		}
		var parts []string
		for _, key := range []string{"detail", "description", "value"} {
			if v, ok := obj[key]; ok {
				var s string
				if json.Unmarshal(v, &s) == nil && strings.TrimSpace(s) != "" {
					parts = append(parts, s)
				}
			}
		}
		return strings.Join(parts, " ")
	}
	return ""
}

func flattenMarkup(raw json.RawMessage) string {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		return ""
	}
	switch b[0] {
	case '"':
		var s string
		if json.Unmarshal(b, &s) == nil {
			return s
		}
		return ""
	case '[':
		var arr []json.RawMessage
		if json.Unmarshal(b, &arr) != nil {
			return ""
		}
		var parts []string
		for _, item := range arr {
			if s := flattenMarkup(item); strings.TrimSpace(s) != "" {
				parts = append(parts, s)
			}
		}
		return strings.Join(parts, "\n\n")
	case '{':
		var obj map[string]json.RawMessage
		if json.Unmarshal(b, &obj) != nil {
			return ""
		}
		if v, ok := obj["value"]; ok {
			var s string
			if json.Unmarshal(v, &s) == nil {
				return s
			}
			if len(v) > 0 && (v[0] == '{' || v[0] == '[' || v[0] == '"') {
				if s := flattenMarkup(v); s != "" {
					return s
				}
			}
		}
		return ""
	default:
		return ""
	}
}

func parseHover(raw json.RawMessage) (string, error) {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		return "", nil
	}
	if b[0] != '{' {
		return flattenMarkup(b), nil
	}
	var hr struct {
		Contents json.RawMessage `json:"contents"`
	}
	if err := json.Unmarshal(b, &hr); err != nil {
		return "", fmt.Errorf("decode hover: %w", err)
	}
	return flattenMarkup(hr.Contents), nil
}

func parseLocations(raw json.RawMessage) ([]Location, error) {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		return []Location{}, nil
	}
	locs := make([]Location, 0)
	switch b[0] {
	case '[':
		var arr []json.RawMessage
		if err := json.Unmarshal(b, &arr); err != nil {
			return nil, fmt.Errorf("decode locations: %w", err)
		}
		for _, entry := range arr {
			loc, ok, err := parseLocationEntry(entry)
			if err != nil {
				return nil, err
			}
			if ok {
				locs = append(locs, loc)
			}
		}
	case '{':
		loc, ok, err := parseLocationEntry(b)
		if err != nil {
			return nil, err
		}
		if ok {
			locs = append(locs, loc)
		}
	}
	return locs, nil
}

func parseLocationEntry(raw json.RawMessage) (Location, bool, error) {
	var entry struct {
		URI                  string `json:"uri"`
		Range                *Range `json:"range"`
		TargetURI            string `json:"targetUri"`
		TargetRange          *Range `json:"targetRange"`
		TargetSelectionRange *Range `json:"targetSelectionRange"`
	}
	if err := json.Unmarshal(raw, &entry); err != nil {
		return Location{}, false, fmt.Errorf("decode location: %w", err)
	}
	if entry.URI != "" {
		loc := Location{URI: entry.URI}
		if entry.Range != nil {
			loc.Range = *entry.Range
		}
		return loc, true, nil
	}
	if entry.TargetURI != "" {
		loc := Location{URI: entry.TargetURI}
		switch {
		case entry.TargetSelectionRange != nil:
			loc.Range = *entry.TargetSelectionRange
		case entry.TargetRange != nil:
			loc.Range = *entry.TargetRange
		}
		return loc, true, nil
	}
	return Location{}, false, nil
}

type textEdit struct {
	Range   Range  `json:"range"`
	NewText string `json:"newText"`
}

type editSpan struct {
	start   int
	end     int
	newText string
	order   int
}

func applyEdits(content string, edits []textEdit) (string, error) {
	spans := make([]editSpan, 0, len(edits))
	for i, e := range edits {
		start, err := offsetAtPosition(content, e.Range.Start)
		if err != nil {
			return "", err
		}
		end, err := offsetAtPosition(content, e.Range.End)
		if err != nil {
			return "", err
		}
		if end < start {
			return "", errors.New("invalid text edit range (end before start)")
		}
		spans = append(spans, editSpan{start: start, end: end, newText: e.NewText, order: i})
	}
	sort.SliceStable(spans, func(i, j int) bool {
		if spans[i].start != spans[j].start {
			return spans[i].start > spans[j].start
		}
		return spans[i].end > spans[j].end
	})
	for i := 0; i+1 < len(spans); i++ {
		if spans[i+1].end > spans[i].start {
			return "", errors.New("overlapping text edits")
		}
	}
	out := content
	for _, sp := range spans {
		out = out[:sp.start] + sp.newText + out[sp.end:]
	}
	return out, nil
}

// offsetAtPosition converts a 0-based LSP position (UTF-16 code units) to a
// byte offset in content. Out-of-range positions are clamped to the end of
// the line/document. A position in the middle of a surrogate pair snaps to
// the start of that rune.
func offsetAtPosition(content string, pos Position) (int, error) {
	if pos.Line < 0 || pos.Character < 0 {
		return 0, errors.New("negative position in text edit")
	}
	line := 0
	offset := 0
	for line < pos.Line {
		nl := strings.IndexByte(content[offset:], '\n')
		if nl < 0 {
			return len(content), nil
		}
		offset += nl + 1
		line++
	}
	lineEnd := len(content)
	if nl := strings.IndexByte(content[offset:], '\n'); nl >= 0 {
		lineEnd = offset + nl
	}
	contentEnd := lineEnd
	if contentEnd > offset && content[contentEnd-1] == '\r' {
		contentEnd--
	}

	units := 0
	i := offset
	for i < contentEnd && units < pos.Character {
		r, size := utf8.DecodeRuneInString(content[i:contentEnd])
		if r == utf8.RuneError && size == 1 {
			units++
		} else if r > 0xFFFF {
			units += 2
		} else {
			units++
		}
		if units > pos.Character {
			// Position lands inside a surrogate pair: snap before the rune.
			return i, nil
		}
		i += size
	}
	return i, nil
}

// stderrBuffer captures a bounded tail of the server's stderr for diagnostics.
type stderrBuffer struct {
	mu  sync.Mutex
	buf []byte
	max int
}

func (b *stderrBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.max <= 0 {
		b.max = 8192
	}
	if len(p) >= b.max {
		b.buf = append(b.buf[:0], p[len(p)-b.max:]...)
		return len(p), nil
	}
	b.buf = append(b.buf, p...)
	if len(b.buf) > b.max {
		n := len(b.buf) - b.max
		copy(b.buf, b.buf[n:])
		b.buf = b.buf[:b.max]
	}
	return len(p), nil
}

func (b *stderrBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return strings.TrimSpace(string(append([]byte(nil), b.buf...)))
}
