package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"littera-go/pkg/store"
)

func setupTestServer(t *testing.T) (*Server, http.Handler, string) {
	t.Helper()
	dir := t.TempDir()
	st := store.Load(filepath.Join(dir, "session.json"))
	srv := NewServer(st)
	mux := http.NewServeMux()
	srv.Routes(mux, "secret-token")
	return srv, mux, dir
}

func doReq(t *testing.T, h http.Handler, method, path, token, origin string, body interface{}) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestAuthAndCORS(t *testing.T) {
	_, h, _ := setupTestServer(t)
	if rec := doReq(t, h, "GET", "/v1/bootstrap", "", "", nil); rec.Code != 401 {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}
	rec := doReq(t, h, "GET", "/v1/bootstrap", "secret-token", "https://evil.example", nil)
	if rec.Code != 200 {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("unexpected CORS allow origin for external site: %q", got)
	}
	rec2 := doReq(t, h, "GET", "/v1/bootstrap", "secret-token", "http://127.0.0.1:5173", nil)
	if got := rec2.Header().Get("Access-Control-Allow-Origin"); got != "http://127.0.0.1:5173" {
		t.Fatalf("expected localhost CORS origin, got %q", got)
	}
}

func TestImageReadBlocksSiblingPrefixEscape(t *testing.T) {
	_, h, dir := setupTestServer(t)
	ws := filepath.Join(dir, "notes")
	secret := filepath.Join(dir, "notes-secret")
	_ = os.MkdirAll(ws, 0755)
	_ = os.MkdirAll(secret, 0755)
	docPath := filepath.Join(ws, "a.md")
	_ = os.WriteFile(docPath, []byte("hi"), 0644)
	_ = os.WriteFile(filepath.Join(secret, "x.png"), []byte("png"), 0644)

	if rec := doReq(t, h, "POST", "/v1/workspaces/open", "secret-token", "", map[string]string{"path": ws}); rec.Code != 200 {
		t.Fatalf("open ws: %d %s", rec.Code, rec.Body.String())
	}
	rec := doReq(t, h, "POST", "/v1/documents/open", "secret-token", "", map[string]string{"path": docPath})
	if rec.Code != 200 {
		t.Fatalf("open doc: %d", rec.Code)
	}
	var doc store.Document
	_ = json.Unmarshal(rec.Body.Bytes(), &doc)

	imgRec := doReq(t, h, "GET", "/v1/images/read?id="+doc.ID+"&source=../notes-secret/x.png", "secret-token", "", nil)
	if imgRec.Code != 403 {
		t.Fatalf("expected 403 sibling traversal block, got %d %s", imgRec.Code, imgRec.Body.String())
	}
}

func TestGetProjectLocateQueryParam(t *testing.T) {
	_, h, dir := setupTestServer(t)
	ws := filepath.Join(dir, "proj")
	_ = os.MkdirAll(ws, 0755)
	docPath := filepath.Join(ws, "a.md")
	_ = os.WriteFile(docPath, []byte("# Hi"), 0644)
	if rec := doReq(t, h, "POST", "/v1/workspaces/open", "secret-token", "", map[string]string{"path": ws}); rec.Code != 200 {
		t.Fatalf("open ws: %d", rec.Code)
	}
	rec := doReq(t, h, "GET", "/v1/projects/locate?path="+docPath, "secret-token", "", nil)
	if rec.Code != 200 {
		t.Fatalf("expected 200 from GET /v1/projects/locate, got %d %s", rec.Code, rec.Body.String())
	}
}
