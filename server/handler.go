package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const maxBodyBytes = 1 << 10

// Same shape as the ids in web/translation-exercises/index.json, including the
// optional "-N" suffix that scripts/shared_data/publish_shared_data.py accepts.
var idPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d+)?$`)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

func newHandler(s *store, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/translation-progress", func(w http.ResponseWriter, _ *http.Request) {
		done, err := s.list()
		if err != nil {
			logger.Error("list", "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "internal error")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"done": done})
	})
	mux.HandleFunc("PUT /api/translation-progress/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := validID(w, r)
		if !ok {
			return
		}
		at, err := s.markDone(id, time.Now())
		if err != nil {
			logger.Error("mark", "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "internal error")
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"id": id, "doneAt": at})
	})
	mux.HandleFunc("DELETE /api/translation-progress/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := validID(w, r)
		if !ok {
			return
		}
		if err := s.unmark(id); err != nil {
			logger.Error("unmark", "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "internal error")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	registerPracticeResults(mux, s, logger, "/api/practice-results", readResultsTable)
	registerPracticeResults(mux, s, logger, "/api/practice-writing-results", writeResultsTable)
	// Catch-all: JSON 404 for unknown paths and methods.
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "not found")
	})
	return recoverMiddleware(logger, logMiddleware(logger, limitBody(mux)))
}

func registerPracticeResults(mux *http.ServeMux, s *store, logger *slog.Logger, path string, table practiceTable) {
	mux.HandleFunc("GET "+path, func(w http.ResponseWriter, _ *http.Request) {
		results, err := s.practiceResults(table)
		if err != nil {
			logger.Error("list practice results", "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "internal error")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"results": results})
	})
	mux.HandleFunc("PUT "+path, func(w http.ResponseWriter, r *http.Request) {
		var result struct {
			Hanzi   string `json:"hanzi"`
			Correct *bool  `json:"correct"`
		}
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&result); err != nil || decoder.Decode(new(json.RawMessage)) != io.EOF ||
			result.Hanzi == "" || result.Hanzi != strings.TrimSpace(result.Hanzi) || result.Correct == nil {
			writeError(w, http.StatusBadRequest, "invalid_result", "expected a card and a correct/incorrect result")
			return
		}
		if err := s.savePracticeResult(table, result.Hanzi, *result.Correct); err != nil {
			logger.Error("save practice result", "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "internal error")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

func validID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !idPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "invalid_id", "id must look like 2026-12-08_15-46-29")
		return "", false
	}
	return id, true
}

func limitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (s *statusWriter) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

func logMiddleware(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		logger.Info("request", "method", r.Method, "path", r.URL.Path, "status", sw.status,
			"duration_ms", time.Since(start).Milliseconds())
	})
}

func recoverMiddleware(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				logger.Error("panic", "value", v, "path", r.URL.Path)
				writeError(w, http.StatusInternalServerError, "internal", "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}
