package main

import (
	"database/sql"
	"time"

	_ "modernc.org/sqlite"
)

type store struct{ db *sql.DB }

type practiceTable string

const (
	readResultsTable  practiceTable = "practice_results"
	writeResultsTable practiceTable = "practice_writing_results"
)

func openStore(path string) (*store, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, err
	}
	// A single connection serializes writes and avoids SQLITE_BUSY.
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`
CREATE TABLE IF NOT EXISTS translation_done (
	exercise_id TEXT PRIMARY KEY,
	done_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS practice_results (
	hanzi TEXT PRIMARY KEY,
	correct INTEGER NOT NULL CHECK (correct IN (0, 1))
);
CREATE TABLE IF NOT EXISTS practice_writing_results (
	hanzi TEXT PRIMARY KEY,
	correct INTEGER NOT NULL CHECK (correct IN (0, 1))
);`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &store{db: db}, nil
}

func (s *store) Close() error { return s.db.Close() }

// list returns exercise id -> ISO-8601 UTC done time.
func (s *store) list() (map[string]string, error) {
	rows, err := s.db.Query(`SELECT exercise_id, done_at FROM translation_done`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	done := map[string]string{}
	for rows.Next() {
		var id string
		var at int64
		if err := rows.Scan(&id, &at); err != nil {
			return nil, err
		}
		done[id] = time.Unix(at, 0).UTC().Format(time.RFC3339)
	}
	return done, rows.Err()
}

// markDone is idempotent and keeps the first done time. It returns that time.
func (s *store) markDone(id string, now time.Time) (string, error) {
	var at int64
	err := s.db.QueryRow(`
INSERT INTO translation_done (exercise_id, done_at) VALUES (?, ?)
ON CONFLICT(exercise_id) DO UPDATE SET exercise_id = exercise_id
RETURNING done_at`, id, now.Unix()).Scan(&at)
	if err != nil {
		return "", err
	}
	return time.Unix(at, 0).UTC().Format(time.RFC3339), nil
}

func (s *store) unmark(id string) error {
	_, err := s.db.Exec(`DELETE FROM translation_done WHERE exercise_id = ?`, id)
	return err
}

func (s *store) practiceResults(table practiceTable) (map[string]bool, error) {
	rows, err := s.db.Query(`SELECT hanzi, correct FROM ` + string(table))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	results := map[string]bool{}
	for rows.Next() {
		var hanzi string
		var correct bool
		if err := rows.Scan(&hanzi, &correct); err != nil {
			return nil, err
		}
		results[hanzi] = correct
	}
	return results, rows.Err()
}

func (s *store) savePracticeResult(table practiceTable, hanzi string, correct bool) error {
	_, err := s.db.Exec(`
INSERT INTO `+string(table)+` (hanzi, correct) VALUES (?, ?)
ON CONFLICT(hanzi) DO UPDATE SET correct = excluded.correct`, hanzi, correct)
	return err
}
