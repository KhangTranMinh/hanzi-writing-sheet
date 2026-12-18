package main

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func testServer(t *testing.T) (http.Handler, *store) {
	t.Helper()
	s, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return newHandler(s, slog.New(slog.NewJSONHandler(io.Discard, nil))), s
}

func do(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestRoutes(t *testing.T) {
	const id = "2026-12-08_15-46-29"
	tests := []struct {
		name, method, path, body string
		status                   int
		contains                 string
	}{
		{"health", "GET", "/api/health", "", 200, `{"status":"ok"}`},
		{"list empty", "GET", "/api/translation-progress", "", 200, `{"done":{}}`},
		{"put", "PUT", "/api/translation-progress/" + id, "", 200, `"id":"` + id + `"`},
		{"put again idempotent", "PUT", "/api/translation-progress/" + id, "", 200, `"id":"` + id + `"`},
		{"put suffix id", "PUT", "/api/translation-progress/2026-12-08_15-46-29-2", "", 200, `-2"`},
		{"list after put", "GET", "/api/translation-progress", "", 200, `"` + id + `":"`},
		{"delete", "DELETE", "/api/translation-progress/" + id, "", 204, ""},
		{"delete again idempotent", "DELETE", "/api/translation-progress/" + id, "", 204, ""},
		{"bad id put", "PUT", "/api/translation-progress/abc", "", 400, `"code":"invalid_id"`},
		{"bad id delete", "DELETE", "/api/translation-progress/2026-12-08", "", 400, `"code":"invalid_id"`},
		{"unknown route", "GET", "/api/nope", "", 404, `"code":"not_found"`},
		{"root", "GET", "/", "", 404, `"code":"not_found"`},
		{"wrong method", "POST", "/api/health", "", 404, `"code":"not_found"`},
		{"big body ignored safely", "PUT", "/api/translation-progress/" + id, strings.Repeat("x", 4096), 200, `"id"`},
	}
	h, _ := testServer(t)
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := do(h, tc.method, tc.path, tc.body)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.status, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), tc.contains) {
				t.Fatalf("body %q does not contain %q", rec.Body.String(), tc.contains)
			}
			if tc.status != 204 && !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
				t.Fatalf("content type = %q", rec.Header().Get("Content-Type"))
			}
		})
	}
}

func TestPracticeResults(t *testing.T) {
	h, _ := testServer(t)
	const path = "/api/practice-results"
	const writingPath = "/api/practice-writing-results"
	checkResults := func(path, want string) {
		t.Helper()
		got := do(h, "GET", path, "")
		if got.Code != 200 || strings.TrimSpace(got.Body.String()) != want {
			t.Fatalf("GET results = %d %s, want %s", got.Code, got.Body.String(), want)
		}
	}
	checkResults(path, `{"results":{}}`)
	for _, body := range []string{
		`{"hanzi":"你好","correct":true}`,
		`{"hanzi":"谢谢","correct":true}`,
		`{"hanzi":"你好","correct":false}`,
	} {
		if got := do(h, "PUT", path, body); got.Code != 204 {
			t.Fatalf("PUT %s = %d %s", body, got.Code, got.Body.String())
		}
	}
	for _, body := range []string{
		`{"hanzi":"你好"}`,
		`{"hanzi":"你好","correct":null}`,
		`{"hanzi":"你好 ","correct":true}`,
		`{"hanzi":"","correct":true}`,
		`{"hanzi":"你好","correct":true} {}`,
		`{"hanzi":"` + strings.Repeat("字", maxBodyBytes) + `","correct":true}`,
	} {
		if got := do(h, "PUT", path, body); got.Code != 400 {
			t.Fatalf("invalid PUT = %d %s", got.Code, got.Body.String())
		}
	}
	checkResults(writingPath, `{"results":{}}`)
	if got := do(h, "PUT", writingPath, `{"hanzi":"你好","correct":true}`); got.Code != 204 {
		t.Fatalf("PUT writing result = %d %s", got.Code, got.Body.String())
	}
	checkResults(writingPath, `{"results":{"你好":true}}`)
	checkResults(path, `{"results":{"你好":false,"谢谢":true}}`)
}

func TestStoreKeepsFirstDoneTime(t *testing.T) {
	_, s := testServer(t)
	first, err := s.markDone("2026-01-02_03-04-05", time.Unix(1000, 0))
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.markDone("2026-01-02_03-04-05", time.Unix(9999, 0))
	if err != nil {
		t.Fatal(err)
	}
	if first != second || first != "1970-01-01T00:16:40Z" {
		t.Fatalf("first=%q second=%q", first, second)
	}
	done, err := s.list()
	if err != nil || len(done) != 1 || done["2026-01-02_03-04-05"] != first {
		t.Fatalf("list = %v, %v", done, err)
	}
	if err := s.unmark("2026-01-02_03-04-05"); err != nil {
		t.Fatal(err)
	}
	if done, _ = s.list(); len(done) != 0 {
		t.Fatalf("list after unmark = %v", done)
	}
}

func TestStorePersists(t *testing.T) {
	path := filepath.Join(t.TempDir(), "p.db")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.markDone("2026-01-02_03-04-05", time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := s.savePracticeResult(readResultsTable, "你好", false); err != nil {
		t.Fatal(err)
	}
	if err := s.savePracticeResult(writeResultsTable, "你好", true); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if done, _ := s.list(); len(done) != 1 {
		t.Fatalf("list = %v", done)
	}
	results, err := s.practiceResults(readResultsTable)
	if correct, exists := results["你好"]; err != nil || len(results) != 1 || !exists || correct {
		t.Fatalf("practice results = %v, err = %v", results, err)
	}
	results, err = s.practiceResults(writeResultsTable)
	if err != nil || len(results) != 1 || !results["你好"] {
		t.Fatalf("writing results = %v, err = %v", results, err)
	}
}

func TestOpenStoreError(t *testing.T) {
	if _, err := openStore(filepath.Join(t.TempDir(), "missing", "x.db")); err == nil {
		t.Fatal("expected error for unwritable path")
	}
}

func TestClosedStoreReturns500(t *testing.T) {
	h, s := testServer(t)
	s.Close()
	for _, c := range []struct{ method, path, body string }{
		{"GET", "/api/translation-progress", ""},
		{"PUT", "/api/translation-progress/2026-12-08_15-46-29", ""},
		{"DELETE", "/api/translation-progress/2026-12-08_15-46-29", ""},
		{"GET", "/api/practice-results", ""},
		{"PUT", "/api/practice-results", `{"hanzi":"你好","correct":true}`},
	} {
		rec := do(h, c.method, c.path, c.body)
		if rec.Code != 500 || !strings.Contains(rec.Body.String(), `"code":"internal"`) {
			t.Fatalf("%s %s = %d %s", c.method, c.path, rec.Code, rec.Body.String())
		}
	}
}

func TestRecoverMiddleware(t *testing.T) {
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))
	h := recoverMiddleware(logger, http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("boom") }))
	rec := do(h, "GET", "/", "")
	if rec.Code != 500 || !strings.Contains(rec.Body.String(), `"code":"internal"`) {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
}

func TestRunRequiresConfig(t *testing.T) {
	t.Setenv("ADDR", "")
	t.Setenv("DB_PATH", "")
	if err := run(); err == nil || !strings.Contains(err.Error(), "ADDR") {
		t.Fatalf("err = %v", err)
	}
	t.Setenv("ADDR", "127.0.0.1:0")
	t.Setenv("DB_PATH", filepath.Join(t.TempDir(), "no", "dir.db"))
	if err := run(); err == nil || !strings.Contains(err.Error(), "database") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunGracefulShutdown(t *testing.T) {
	t.Setenv("ADDR", "127.0.0.1:0")
	t.Setenv("DB_PATH", filepath.Join(t.TempDir(), "run.db"))
	errc := make(chan error, 1)
	go func() { errc <- run() }()
	time.Sleep(300 * time.Millisecond)
	if err := syscall.Kill(syscall.Getpid(), syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-errc:
		if err != nil {
			t.Fatalf("run returned %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("run did not stop after SIGTERM")
	}
}

func TestRunListenError(t *testing.T) {
	t.Setenv("ADDR", "256.0.0.1:1")
	t.Setenv("DB_PATH", filepath.Join(t.TempDir(), "run.db"))
	if err := run(); err == nil {
		t.Fatal("expected listen error")
	}
}
