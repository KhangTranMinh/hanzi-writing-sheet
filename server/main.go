// Command hanzi-api stores which translation exercises are marked as done.
// It has no authentication: it must listen on 127.0.0.1 behind a reverse
// proxy (Caddy) that protects the whole site.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "hanzi-api:", err)
		os.Exit(1)
	}
}

func run() error {
	addr, dbPath := os.Getenv("ADDR"), os.Getenv("DB_PATH")
	if addr == "" || dbPath == "" {
		return errors.New("ADDR (e.g. 127.0.0.1:8091) and DB_PATH (e.g. /var/lib/hanzi/hanzi.db) must be set")
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	store, err := openStore(dbPath)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer store.Close()

	srv := &http.Server{
		Addr:              addr,
		Handler:           newHandler(store, logger),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	logger.Info("listening", "addr", addr, "version", version)

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}
