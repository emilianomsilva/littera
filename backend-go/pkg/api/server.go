package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"

	"littera-go/pkg/apperr"
	"littera-go/pkg/core"
	"littera-go/pkg/fsapi"
	"littera-go/pkg/pandoc"
	"littera-go/pkg/project"
	"littera-go/pkg/pty"
	"littera-go/pkg/store"
	"littera-go/pkg/watch"
)

type Server struct {
	Core      *core.Service
	Store     *store.Store
	Pty       *pty.Manager
	Watch     *watch.Hub
	Events    chan watch.Event
	sseMu     sync.Mutex
	sseSubs   map[chan watch.Event]struct{}
	sseClosed bool
}

func NewServer(st *store.Store) *Server {
	c := core.NewService(st)
	s := &Server{
		Core:    c,
		Store:   st,
		Pty:     c.Pty,
		Watch:   c.Watcher,
		Events:  c.EventCh,
		sseSubs: map[chan watch.Event]struct{}{},
	}
	go s.fanoutEvents()
	return s
}

func (s *Server) fanoutEvents() {
	for ev := range s.Events {
		s.sseMu.Lock()
		for ch := range s.sseSubs {
			select {
			case ch <- ev:
			default:
			}
		}
		s.sseMu.Unlock()
	}
	// Events closed (shutdown): end all open SSE streams.
	s.sseMu.Lock()
	for ch := range s.sseSubs {
		close(ch)
		delete(s.sseSubs, ch)
	}
	s.sseClosed = true
	s.sseMu.Unlock()
}

func (s *Server) subscribeEvents() (chan watch.Event, bool) {
	ch := make(chan watch.Event, 64)
	s.sseMu.Lock()
	defer s.sseMu.Unlock()
	if s.sseClosed {
		return nil, false
	}
	s.sseSubs[ch] = struct{}{}
	return ch, true
}

func (s *Server) unsubscribeEvents(ch chan watch.Event) {
	s.sseMu.Lock()
	defer s.sseMu.Unlock()
	if _, ok := s.sseSubs[ch]; ok {
		delete(s.sseSubs, ch)
		close(ch)
	}
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func decodeJSON(r *http.Request, v interface{}) error {
	defer r.Body.Close()
	return json.NewDecoder(r.Body).Decode(v)
}

func windowOf(r *http.Request) string {
	if w := r.Header.Get("X-Window"); w != "" {
		return w
	}
	if w := r.URL.Query().Get("window"); w != "" {
		return w
	}
	return "main"
}

func isLocalhostOrigin(origin string) bool {
	if origin == "" {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	h := u.Hostname()
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func (s *Server) Routes(mux *http.ServeMux, token string) {
	auth := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if origin := r.Header.Get("Origin"); isLocalhostOrigin(origin) {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Window")
				w.Header().Set("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(204)
				return
			}
			if token != "" {
				got := r.Header.Get("Authorization")
				q := r.URL.Query().Get("token")
				if got != "Bearer "+token && q != token {
					apperr.Write(w, http.StatusUnauthorized, "unauthorized", "bad token")
					return
				}
			}
			next(w, r)
		}
	}
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, map[string]string{"status": "ok"}) })
	mux.HandleFunc("/version", auth(func(w http.ResponseWriter, r *http.Request) { writeJSON(w, map[string]string{"version": "0.1.1"}) }))

	mux.HandleFunc("/v1/bootstrap", auth(s.handleBootstrap))
	mux.HandleFunc("/v1/recovery/acknowledge", auth(s.handleAcknowledgeRecovery))
	mux.HandleFunc("/v1/auth/authorize", auth(s.handleAuthorize))
	mux.HandleFunc("/v1/workspaces/open", auth(s.handleWorkspaceOpen))
	mux.HandleFunc("/v1/workspaces/close", auth(s.handleWorkspaceClose))
	mux.HandleFunc("/v1/workspaces/list", auth(s.handleWorkspaceList))
	mux.HandleFunc("/v1/fs/read", auth(s.handleFsRead))
	mux.HandleFunc("/v1/fs/write", auth(s.handleFsWrite))
	mux.HandleFunc("/v1/fs/create", auth(s.handleFsCreate))
	mux.HandleFunc("/v1/fs/delete", auth(s.handleFsDelete))
	mux.HandleFunc("/v1/fs/rename", auth(s.handleFsRename))
	mux.HandleFunc("/v1/fs/info", auth(s.handleFsInfo))
	mux.HandleFunc("/v1/fs/exists", auth(s.handleFsExists))
	mux.HandleFunc("/v1/documents/open", auth(s.handleDocOpen))
	mux.HandleFunc("/v1/documents/sync", auth(s.handleDocSync))
	mux.HandleFunc("/v1/documents/save", auth(s.handleDocSave))
	mux.HandleFunc("/v1/documents/read", auth(s.handleDocRead))
	mux.HandleFunc("/v1/documents/accept-reload", auth(s.handleDocAcceptReload))
	mux.HandleFunc("/v1/documents/forget", auth(s.handleDocForget))
	mux.HandleFunc("/v1/window/state", auth(s.handleWindowState))
	mux.HandleFunc("/v1/search", auth(s.handleSearch))
	mux.HandleFunc("/v1/search/cancel", auth(s.handleSearchCancel))
	mux.HandleFunc("/v1/files/list", auth(s.handleFilesList))
	mux.HandleFunc("/v1/tags/list", auth(s.handleTagsList))
	mux.HandleFunc("/v1/tags/rename", auth(s.handleRenameTag))
	mux.HandleFunc("/v1/graph", auth(s.handleGraph))
	mux.HandleFunc("/v1/citations/format", auth(s.handleCitationsFormat))
	mux.HandleFunc("/v1/bib/files", auth(s.handleBibFiles))
	mux.HandleFunc("/v1/bib/keys", auth(s.handleBibKeys))
	mux.HandleFunc("/v1/projects/read", auth(s.handleProjectRead))
	mux.HandleFunc("/v1/projects/save", auth(s.handleProjectSave))
	mux.HandleFunc("/v1/projects/combine", auth(s.handleProjectCombine))
	mux.HandleFunc("/v1/projects/locate", auth(s.handleProjectLocate))
	mux.HandleFunc("/v1/proofing/status", auth(s.handleProofStatus))
	mux.HandleFunc("/v1/proofing/spell", auth(s.handleSpellCheck))
	mux.HandleFunc("/v1/proofing/languagetool", auth(s.handleLanguageToolCheck))
	mux.HandleFunc("/v1/proofing/readability", auth(s.handleReadability))
	mux.HandleFunc("/v1/lint/markdown", auth(s.handleLintMarkdown))
	mux.HandleFunc("/v1/lint/typst", auth(s.handleLintTypst))
	mux.HandleFunc("/v1/targets/get", auth(s.handleTargetGet))
	mux.HandleFunc("/v1/targets/set", auth(s.handleTargetSet))
	mux.HandleFunc("/v1/wikilinks/preview", auth(s.handleWikiPreview))
	mux.HandleFunc("/v1/wikilinks/apply", auth(s.handleWikiApply))
	mux.HandleFunc("/v1/replace", auth(s.handleReplace))
	mux.HandleFunc("/v1/watch", auth(s.handleWatch))
	mux.HandleFunc("/v1/unwatch", auth(s.handleUnwatch))
	mux.HandleFunc("/v1/events", auth(s.handleEvents))
	mux.HandleFunc("/v1/markdown/render", auth(s.handleMarkdownRender))
	mux.HandleFunc("/v1/typst/svg", auth(s.handleTypstSVG))
	mux.HandleFunc("/v1/typst/pdf", auth(s.handleTypstPDF))
	mux.HandleFunc("/v1/typst/status", auth(s.handleTypstStatus))
	mux.HandleFunc("/v1/typst/export-pdf", auth(s.handleTypstExportPDF))
	mux.HandleFunc("/v1/typst/export-pages", auth(s.handleTypstExportPages))
	mux.HandleFunc("/v1/typst/lsp/status", auth(s.handleTypstLspStatus))
	mux.HandleFunc("/v1/typst/lsp/complete", auth(s.handleTypstLspComplete))
	mux.HandleFunc("/v1/typst/lsp/hover", auth(s.handleTypstLspHover))
	mux.HandleFunc("/v1/typst/lsp/definition", auth(s.handleTypstLspDefinition))
	mux.HandleFunc("/v1/typst/lsp/format", auth(s.handleTypstLspFormat))
	mux.HandleFunc("/v1/pandoc/status", auth(s.handlePandocStatus))
	mux.HandleFunc("/v1/pandoc/convert", auth(s.handlePandocConvert))
	mux.HandleFunc("/v1/pandoc/convert-advanced", auth(s.handlePandocConvertAdvanced))
	mux.HandleFunc("/v1/pandoc/engines", auth(s.handlePandocEngines))
	mux.HandleFunc("/v1/pandoc/import", auth(s.handlePandocImport))
	mux.HandleFunc("/v1/images/save", auth(s.handleImageSave))
	mux.HandleFunc("/v1/images/read", auth(s.handleImageRead))
	mux.HandleFunc("/v1/export/html", auth(s.handleExportHTML))
	mux.HandleFunc("/v1/pty", auth(s.handlePtyCreate))
	mux.HandleFunc("/v1/pty/", auth(s.handlePtySub))
	mux.HandleFunc("/v1/exec", auth(s.handleExecStub))
	mux.HandleFunc("/v1/toolchain/status", auth(s.handleToolStatus))
	mux.HandleFunc("/v1/toolchain/download", auth(s.handleToolDownload))
	mux.HandleFunc("/v1/toolchain/ensure", auth(s.handleToolEnsure))
	mux.HandleFunc("/v1/os/open-files", auth(s.handleOpenFiles))
	mux.HandleFunc("/v1/os/pending-files", auth(s.handlePendingFiles))
	mux.HandleFunc("/v1/mermaid/fix", auth(s.handleMermaidFix))
	mux.HandleFunc("/v1/documents/migrate", auth(s.handleDocMigrate))
	mux.HandleFunc("/v1/transfer/create", auth(s.handleTransferCreate))
	mux.HandleFunc("/v1/transfer/receive", auth(s.handleTransferReceive))
	mux.HandleFunc("/v1/transfer/ack", auth(s.handleTransferAck))
	mux.HandleFunc("/v1/quit/request", auth(s.handleQuitRequest))
	mux.HandleFunc("/v1/quit/ready", auth(s.handleQuitReady))
	mux.HandleFunc("/v1/quit/cancel", auth(s.handleQuitCancel))
	mux.HandleFunc("/v1/window/close", auth(s.handleWindowClose))
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.Bootstrap(windowOf(r)))
}

func (s *Server) handleAcknowledgeRecovery(w http.ResponseWriter, r *http.Request) {
	if err := s.Core.AcknowledgeRecovery(); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleAuthorize(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	cp, err := s.Store.AuthorizeFile(req.Path)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"path": cp})
}

func (s *Server) handleWorkspaceOpen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	entries, err := s.Core.WorkspaceOpen(req.Path, windowOf(r))
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, entries)
}

func (s *Server) handleWorkspaceClose(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	_ = s.Core.WorkspaceClose(req.Path, windowOf(r))
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleWorkspaceList(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		var req struct {
			Path string `json:"path"`
		}
		_ = decodeJSON(r, &req)
		path = req.Path
	}
	entries, err := fsapi.ListWorkspace(s.Store, path)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, entries)
}

func (s *Server) handleFsRead(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		var req struct {
			Path string `json:"path"`
		}
		if err := decodeJSON(r, &req); err == nil {
			path = req.Path
		}
	}
	t, err := fsapi.ReadFile(s.Store, path)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"content": t})
}

func (s *Server) handleFsWrite(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path     string  `json:"path"`
		Content  string  `json:"content"`
		Expected *string `json:"expected"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	out, err := fsapi.WriteFile(s.Store, req.Path, req.Content, req.Expected)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	s.Core.InvalidateAnalysis()
	writeJSON(w, out)
}

func (s *Server) handleFsCreate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path  string `json:"path"`
		IsDir bool   `json:"isDir"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	if err := fsapi.CreateFile(s.Store, req.Path, req.IsDir); err != nil {
		apperr.FromErr(w, err)
		return
	}
	s.Core.InvalidateAnalysis()
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleFsDelete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	s.Store.Mu.Lock()
	docs := append([]store.Document{}, s.Store.Session.Documents...)
	s.Store.Mu.Unlock()
	if err := fsapi.DeleteEntry(s.Store, req.Path, docs); err != nil {
		apperr.FromErr(w, err)
		return
	}
	s.Core.InvalidateAnalysis()
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleFsRename(w http.ResponseWriter, r *http.Request) {
	var req struct {
		OldPath string `json:"oldPath"`
		NewPath string `json:"newPath"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_path", err.Error())
		return
	}
	if err := s.Core.FsRename(req.OldPath, req.NewPath); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleFsInfo(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		var req struct {
			Path string `json:"path"`
		}
		_ = decodeJSON(r, &req)
		path = req.Path
	}
	e, err := fsapi.GetFileInfo(s.Store, path)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, e)
}

func (s *Server) handleFsExists(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" && r.Body != nil {
		var req struct {
			Path string `json:"path"`
		}
		_ = decodeJSON(r, &req)
		path = req.Path
	}
	writeJSON(w, map[string]bool{"exists": s.Core.FsExists(path)})
}

func (s *Server) handleDocOpen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path   string `json:"path"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	doc, err := s.Core.DocOpen(req.Path, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, doc)
}

func (s *Server) handleDocSync(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Documents []store.Document `json:"documents"`
		Window    string           `json:"window"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	if err := s.Core.DocSync(req.Documents, win); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleDocSave(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Document    store.Document `json:"document"`
		Destination *string        `json:"destination"`
		Force       bool           `json:"force"`
		Window      string         `json:"window"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	saved, err := s.Core.DocSave(req.Document, req.Destination, req.Force, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, saved)
}

func (s *Server) handleDocRead(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID     string `json:"id"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	if req.ID == "" {
		req.ID = r.URL.Query().Get("id")
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	d, err := s.Core.DocRead(req.ID, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, d)
}

func (s *Server) handleDocAcceptReload(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID     string `json:"id"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	if req.ID == "" {
		req.ID = r.URL.Query().Get("id")
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	d, err := s.Core.DocAcceptReload(req.ID, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, d)
}

func (s *Server) handleDocForget(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID     string `json:"id"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	if req.ID == "" {
		req.ID = r.URL.Query().Get("id")
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	if err := s.Core.DocForget(req.ID, win); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleWindowState(w http.ResponseWriter, r *http.Request) {
	var req core.WindowStateArgs
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if req.Window == "" {
		req.Window = windowOf(r)
	}
	if err := s.Core.WindowState(req); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	var req core.SearchArgs
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if req.Window == "" {
		req.Window = windowOf(r)
	}
	res, err := s.Core.Search(req)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleSearchCancel(w http.ResponseWriter, r *http.Request) {
	win := windowOf(r)
	var req struct {
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	if req.Window != "" {
		win = req.Window
	}
	s.Core.SearchCancel(win)
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleFilesList(w http.ResponseWriter, r *http.Request) {
	rootQ := r.URL.Query().Get("root")
	if rootQ == "" {
		var req struct {
			Root string `json:"root"`
		}
		_ = decodeJSON(r, &req)
		rootQ = req.Root
	}
	res, err := s.Core.FilesList(rootQ)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleTagsList(w http.ResponseWriter, r *http.Request) {
	rootQ := r.URL.Query().Get("root")
	if rootQ == "" {
		var req struct {
			Root string `json:"root"`
		}
		_ = decodeJSON(r, &req)
		rootQ = req.Root
	}
	res, err := s.Core.TagsList(rootQ)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleRenameTag(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root   string `json:"root"`
		OldTag string `json:"oldTag"`
		NewTag string `json:"newTag"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.RenameTag(req.Root, req.OldTag, req.NewTag)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleGraph(w http.ResponseWriter, r *http.Request) {
	rootQ := r.URL.Query().Get("root")
	if rootQ == "" {
		var req struct {
			Root string `json:"root"`
		}
		_ = decodeJSON(r, &req)
		rootQ = req.Root
	}
	res, err := s.Core.Graph(rootQ)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleWikiPreview(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root    string `json:"root"`
		OldPath string `json:"oldPath"`
		NewPath string `json:"newPath"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.WikiPreview(req.Root, req.OldPath, req.NewPath)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleWikiApply(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root      string   `json:"root"`
		OldPath   string   `json:"oldPath"`
		NewPath   string   `json:"newPath"`
		SkipPaths []string `json:"skipPaths"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.WikiApply(req.Root, req.OldPath, req.NewPath, req.SkipPaths)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleReplace(w http.ResponseWriter, r *http.Request) {
	var req core.ReplaceArgs
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.Replace(req)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleWatch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path   string `json:"path"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	if req.Path == "" {
		req.Path = r.URL.Query().Get("path")
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	got, err := s.Core.Watch(req.Path, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"path": got})
}

func (s *Server) handleUnwatch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path   string `json:"path"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	s.Core.Unwatch(req.Path, win)
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	win := r.URL.Query().Get("window")
	if win == "" {
		win = windowOf(r)
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	fl, ok := w.(http.Flusher)
	if !ok {
		return
	}
	ch, ok := s.subscribeEvents()
	if !ok {
		return
	}
	defer s.unsubscribeEvents(ch)
	// Commit headers immediately so clients' fetch() resolves before the first event.
	fmt.Fprint(w, ": connected\n\n")
	fl.Flush()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev, ok := <-ch:
			if !ok {
				return
			}
			if ev.Window != "" && ev.Window != win {
				continue
			}
			if ev.Kind == "pty" {
				fmt.Fprintf(w, "event: pty-change\ndata: %s\n\n", escapeJSON(map[string]uint64{"id": ev.PtyID, "generation": ev.Generation}))
			} else if strings.HasPrefix(ev.Path, "open-files:") {
				p := strings.TrimPrefix(ev.Path, "open-files:")
				fmt.Fprintf(w, "event: open-files\ndata: %s\n\n", escapeJSON([]string{p}))
			} else {
				fmt.Fprintf(w, "event: disk-change\ndata: %s\n\n", escapeJSON(ev.Path))
			}
			fl.Flush()
		}
	}
}

func escapeJSON(v interface{}) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func (s *Server) handleMarkdownRender(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Content string `json:"content"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	html, err := s.Core.MarkdownRender(req.Content)
	if err != nil {
		apperr.Write(w, 400, "too_large", err.Error())
		return
	}
	writeJSON(w, map[string]string{"html": html})
}

func (s *Server) handleTypstSVG(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.TypstSvg(req.Path, req.Content)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleTypstPDF(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	pdf, err := s.Core.TypstPdf(req.Path, req.Content)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	_, _ = w.Write(pdf)
}

func (s *Server) handleTypstStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.TypstStatus())
}

func (s *Server) handleTypstExportPDF(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
		Dest    string `json:"dest"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	dest, err := s.Core.TypstExportPdf(req.Path, req.Content, req.Dest)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"path": dest})
}

func (s *Server) handleTypstExportPages(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
		Dest    string `json:"dest"`
		Format  string `json:"format"`
		PPI     int    `json:"ppi"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	pathsOut, err := s.Core.TypstExportPages(req.Path, req.Content, req.Dest, req.Format, req.PPI)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string][]string{"paths": pathsOut})
}

func (s *Server) handleTypstLspStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.TypstLspStatus())
}

func (s *Server) handleTypstLspComplete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path      string `json:"path"`
		Content   string `json:"content"`
		Line      int    `json:"line"`
		Character int    `json:"character"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	items, err := s.Core.TypstLspComplete(req.Path, req.Content, req.Line, req.Character)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]interface{}{"items": items})
}

func (s *Server) handleTypstLspHover(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path      string `json:"path"`
		Content   string `json:"content"`
		Line      int    `json:"line"`
		Character int    `json:"character"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	text, err := s.Core.TypstLspHover(req.Path, req.Content, req.Line, req.Character)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"contents": text})
}

func (s *Server) handleTypstLspDefinition(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path      string `json:"path"`
		Content   string `json:"content"`
		Line      int    `json:"line"`
		Character int    `json:"character"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	locs, err := s.Core.TypstLspDefinition(req.Path, req.Content, req.Line, req.Character)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]interface{}{"locations": locs})
}

func (s *Server) handleTypstLspFormat(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	text, err := s.Core.TypstLspFormat(req.Path, req.Content)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"text": text})
}

func (s *Server) handlePandocStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.PandocStatus())
}

func (s *Server) handlePandocConvert(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Markdown   string `json:"markdown"`
		To         string `json:"to"`
		OutputPath string `json:"outputPath"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if err := s.Core.PandocConvert(req.Markdown, req.To, req.OutputPath); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handlePandocConvertAdvanced(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Markdown   string                `json:"markdown"`
		To         string                `json:"to"`
		OutputPath string                `json:"outputPath"`
		Options    pandoc.ConvertOptions `json:"options"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if err := s.Core.PandocConvertAdvanced(req.Markdown, req.To, req.OutputPath, req.Options); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handlePandocEngines(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.PandocEngines())
}

func (s *Server) handleCitationsFormat(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root  string   `json:"root"`
		Keys  []string `json:"keys"`
		Style string   `json:"style"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.CitationsFormat(req.Root, req.Keys, req.Style)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleBibFiles(w http.ResponseWriter, r *http.Request) {
	rootQ := r.URL.Query().Get("root")
	if rootQ == "" {
		var req struct {
			Root string `json:"root"`
		}
		_ = decodeJSON(r, &req)
		rootQ = req.Root
	}
	files, err := s.Core.BibFiles(rootQ)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]interface{}{"files": files})
}

func (s *Server) handleProjectRead(w http.ResponseWriter, r *http.Request) {
	rootQ := r.URL.Query().Get("root")
	if rootQ == "" {
		var req struct {
			Root string `json:"root"`
		}
		_ = decodeJSON(r, &req)
		rootQ = req.Root
	}
	d, err := s.Core.ProjectRead(rootQ)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	if d == nil {
		writeJSON(w, map[string]interface{}{"project": nil})
		return
	}
	writeJSON(w, map[string]interface{}{"project": d})
}

func (s *Server) handleProjectSave(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root       string             `json:"root"`
		Descriptor project.Descriptor `json:"descriptor"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if err := s.Core.ProjectSave(req.Root, req.Descriptor); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleProjectCombine(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root string `json:"root"`
	}
	_ = decodeJSON(r, &req)
	root := rootQof(req.Root, r)
	if root == "" {
		apperr.Write(w, 400, "invalid_query", "root is required")
		return
	}
	res, err := s.Core.ProjectCombine(root)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleProjectLocate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	_ = decodeJSON(r, &req)
	if req.Path == "" {
		req.Path = r.URL.Query().Get("path")
	}
	if req.Path == "" {
		apperr.Write(w, 400, "invalid_query", "path is required")
		return
	}
	res, err := s.Core.ProjectLocate(req.Path)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func rootQof(body string, r *http.Request) string {
	if body != "" {
		return body
	}
	return r.URL.Query().Get("root")
}

func (s *Server) handleBibKeys(w http.ResponseWriter, r *http.Request) {
	rootQ := r.URL.Query().Get("root")
	if rootQ == "" {
		var req struct {
			Root string `json:"root"`
		}
		_ = decodeJSON(r, &req)
		rootQ = req.Root
	}
	keys, err := s.Core.BibKeys(rootQ)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]interface{}{"keys": keys})
}

func (s *Server) handleProofStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.ProofStatus())
}

func (s *Server) handleSpellCheck(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
		Lang string `json:"lang"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	writeJSON(w, map[string]interface{}{"issues": s.Core.SpellCheck(req.Text, req.Lang)})
}

func (s *Server) handleLanguageToolCheck(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
		Lang string `json:"lang"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	writeJSON(w, map[string]interface{}{"issues": s.Core.LanguageToolCheck(req.Text, req.Lang)})
}

func (s *Server) handleReadability(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	writeJSON(w, s.Core.Readability(req.Text))
}

func (s *Server) handleLintMarkdown(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root string `json:"root"`
		Text string `json:"text"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	writeJSON(w, map[string]interface{}{"issues": s.Core.LintMarkdown(req.Root, req.Text)})
}

func (s *Server) handleLintTypst(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	writeJSON(w, map[string]interface{}{"issues": s.Core.LintTypst(req.Text)})
}

func (s *Server) handleTargetGet(w http.ResponseWriter, r *http.Request) {
	pathQ := r.URL.Query().Get("path")
	if pathQ == "" {
		var req struct {
			Path string `json:"path"`
		}
		_ = decodeJSON(r, &req)
		pathQ = req.Path
	}
	writeJSON(w, map[string]interface{}{"words": s.Core.FileTargetGet(pathQ)})
}

func (s *Server) handleTargetSet(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path  string `json:"path"`
		Words int    `json:"words"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if err := s.Core.FileTargetSet(req.Path, req.Words); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handlePandocImport(w http.ResponseWriter, r *http.Request) {
	var req struct {
		InputPath string `json:"inputPath"`
		From      string `json:"from"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	res, err := s.Core.PandocImport(req.InputPath, req.From)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleImageSave(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Dir    string `json:"dir"`
		Name   string `json:"name"`
		Base64 string `json:"base64"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	target, err := s.Core.ImagesSave(req.Dir, req.Name, req.Base64)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"path": target})
}

func (s *Server) handleImageRead(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	source := r.URL.Query().Get("source")
	if id == "" || source == "" {
		var req struct {
			ID     string `json:"id"`
			Source string `json:"source"`
		}
		_ = decodeJSON(r, &req)
		if id == "" {
			id = req.ID
		}
		if source == "" {
			source = req.Source
		}
	}
	res, err := s.Core.ImagesRead(id, source)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleExportHTML(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
		HTML string `json:"html"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	if err := s.Core.ExportHtml(req.Path, req.HTML); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handlePtyCreate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Cwd  *string `json:"cwd"`
		Cols int     `json:"cols"`
		Rows int     `json:"rows"`
	}
	if err := decodeJSON(r, &req); err != nil {
		apperr.Write(w, 400, "invalid_query", err.Error())
		return
	}
	id, err := s.Core.PtyCreate(req.Cwd, req.Cols, req.Rows)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]uint64{"id": id})
}

func (s *Server) handlePtySub(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/v1/pty/")
	parts := strings.SplitN(rest, "/", 2)
	if len(parts) == 0 {
		apperr.Write(w, 404, "missing", "pty id required")
		return
	}
	id, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil {
		apperr.Write(w, 400, "invalid_query", "bad pty id")
		return
	}
	action := ""
	if len(parts) == 2 {
		action = parts[1]
	}
	switch action {
	case "write":
		var req struct {
			Data string `json:"data"`
		}
		_ = decodeJSON(r, &req)
		if err := s.Pty.Write(id, req.Data); err != nil {
			apperr.Write(w, 404, "missing", err.Error())
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
	case "key":
		var req struct {
			Key   string `json:"key"`
			Ctrl  bool   `json:"ctrl"`
			Alt   bool   `json:"alt"`
			Shift bool   `json:"shift"`
		}
		_ = decodeJSON(r, &req)
		ok, err := s.Pty.Key(id, req.Key, req.Ctrl, req.Alt, req.Shift)
		if err != nil {
			apperr.Write(w, 400, "invalid_query", err.Error())
			return
		}
		writeJSON(w, map[string]bool{"ok": ok})
	case "resize":
		var req struct {
			Cols int `json:"cols"`
			Rows int `json:"rows"`
		}
		_ = decodeJSON(r, &req)
		if err := s.Pty.Resize(id, req.Cols, req.Rows); err != nil {
			apperr.Write(w, 404, "missing", err.Error())
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
	case "snapshot":
		knownStr := r.URL.Query().Get("known")
		var req struct {
			Known uint64 `json:"known"`
		}
		_ = decodeJSON(r, &req)
		if knownStr != "" {
			if v, err := strconv.ParseUint(knownStr, 10, 64); err == nil {
				req.Known = v
			}
		}
		snap, err := s.Core.PtySnapshot(id, req.Known)
		if err != nil {
			apperr.Write(w, 404, "missing", err.Error())
			return
		}
		writeJSON(w, snap)
	case "scroll":
		var req struct {
			Lines int `json:"lines"`
		}
		_ = decodeJSON(r, &req)
		if req.Lines == 0 && r.URL.Query().Get("lines") != "" {
			if v, err := strconv.Atoi(r.URL.Query().Get("lines")); err == nil {
				req.Lines = v
			}
		}
		if err := s.Pty.Scroll(id, req.Lines); err != nil {
			apperr.Write(w, 404, "missing", err.Error())
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
	case "close", "":
		if r.Method == http.MethodDelete || action == "close" {
			s.Pty.Close(id)
			writeJSON(w, map[string]bool{"ok": true})
			return
		}
		apperr.Write(w, 404, "missing", "unknown pty action")
	default:
		apperr.Write(w, 404, "missing", "unknown pty action")
	}
}

func (s *Server) handleExecStub(w http.ResponseWriter, r *http.Request) {
	apperr.Write(w, http.StatusNotImplemented, "use_pty", "One-shot exec disabled; use the interactive PTY terminal")
}

func (s *Server) handleToolStatus(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	if name == "" {
		var req struct {
			Name string `json:"name"`
		}
		_ = decodeJSON(r, &req)
		name = req.Name
	}
	writeJSON(w, s.Core.ToolchainStatus(name))
}

func (s *Server) handleToolDownload(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	_ = decodeJSON(r, &req)
	if req.Name == "" {
		req.Name = r.URL.Query().Get("name")
	}
	st, err := s.Core.ToolchainDownload(req.Name)
	if err != nil {
		apperr.Write(w, 500, "internal", err.Error())
		return
	}
	writeJSON(w, st)
}

func (s *Server) handleToolEnsure(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.ToolchainEnsure())
}

func (s *Server) handleOpenFiles(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Paths []string `json:"paths"`
	}
	_ = decodeJSON(r, &req)
	s.Core.OsOpenFiles(req.Paths)
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handlePendingFiles(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Core.OsPendingFiles())
}

func (s *Server) handleMermaidFix(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	_ = decodeJSON(r, &req)
	writeJSON(w, s.Core.MermaidFix(req.Code))
}

func (s *Server) handleDocMigrate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Documents []store.Document `json:"documents"`
		Window    string           `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	migrated, err := s.Core.DocMigrate(req.Documents, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"migrated": migrated})
}

func (s *Server) handleTransferCreate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Document store.Document `json:"document"`
		Target   string         `json:"target"`
		Window   string         `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	res, err := s.Core.TransferCreate(req.Document, req.Target, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, res)
}

func (s *Server) handleTransferReceive(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token  string `json:"token"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	if req.Token == "" {
		req.Token = r.URL.Query().Get("token")
	}
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	d, err := s.Core.TransferReceive(req.Token, win)
	if err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, d)
}

func (s *Server) handleTransferAck(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token  string `json:"token"`
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	if err := s.Core.TransferAck(req.Token, win); err != nil {
		apperr.FromErr(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleQuitRequest(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, map[string]interface{}{"pending": s.Core.QuitRequest()})
}

func (s *Server) handleQuitReady(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	writeJSON(w, map[string]bool{"ready": s.Core.QuitReady(win)})
}

func (s *Server) handleQuitCancel(w http.ResponseWriter, r *http.Request) {
	s.Core.QuitCancel()
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleWindowClose(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Window string `json:"window"`
	}
	_ = decodeJSON(r, &req)
	win := req.Window
	if win == "" {
		win = windowOf(r)
	}
	_ = s.Core.WindowClose(win)
	writeJSON(w, map[string]bool{"ok": true})
}
