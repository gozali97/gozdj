package db

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type TrackRecord struct {
	ID           string  `json:"id"`
	VideoID      string  `json:"videoId"`
	Title        string  `json:"title"`
	AuthorName   string  `json:"authorName"`
	ThumbnailURL string  `json:"thumbnailUrl"`
	StartSeconds float64 `json:"startSeconds"`
	Folder       string  `json:"folder"`
	Position     int     `json:"position"`
	CreatedAt    int64   `json:"createdAt"`
}

type Store struct {
	db   *sql.DB
	path string
	mu   sync.Mutex
}

func Open() (*Store, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = os.TempDir()
	}
	appDir := filepath.Join(dir, "gozStudio")
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		return nil, fmt.Errorf("create config dir: %w", err)
	}

	dbPath := filepath.Join(appDir, "playlist.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// Enable WAL mode for concurrent reading/writing
	_, _ = db.Exec("PRAGMA journal_mode=WAL;")
	_, _ = db.Exec("PRAGMA synchronous=NORMAL;")

	schema := `
	CREATE TABLE IF NOT EXISTS playlist (
		id TEXT PRIMARY KEY,
		video_id TEXT NOT NULL,
		title TEXT NOT NULL,
		author_name TEXT,
		thumbnail_url TEXT,
		start_seconds REAL DEFAULT 0,
		position INTEGER NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS idx_position ON playlist (position);
	`
	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("init sqlite schema: %w", err)
	}
	// Databases made before folders existed lack the column; on newer ones it is already there.
	if _, err := db.Exec(`ALTER TABLE playlist ADD COLUMN folder TEXT NOT NULL DEFAULT ''`); err != nil && !strings.Contains(err.Error(), "duplicate column") {
		_ = db.Close()
		return nil, fmt.Errorf("add folder column: %w", err)
	}

	return &Store{db: db, path: dbPath}, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) Path() string {
	if s == nil {
		return ""
	}
	return s.path
}

func (s *Store) GetAll() ([]TrackRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	rows, err := s.db.Query(`SELECT id, video_id, title, author_name, thumbnail_url, start_seconds, folder, position, created_at FROM playlist ORDER BY position ASC, created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []TrackRecord
	for rows.Next() {
		var r TrackRecord
		var author, thumb sql.NullString
		if err := rows.Scan(&r.ID, &r.VideoID, &r.Title, &author, &thumb, &r.StartSeconds, &r.Folder, &r.Position, &r.CreatedAt); err != nil {
			return nil, err
		}
		r.AuthorName = author.String
		r.ThumbnailURL = thumb.String
		out = append(out, r)
	}
	if out == nil {
		out = []TrackRecord{}
	}
	return out, nil
}

// ReplaceAll atomically replaces the current playlist with the given slice in order
func (s *Store) ReplaceAll(tracks []TrackRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback()
	}()

	if _, err := tx.Exec(`DELETE FROM playlist`); err != nil {
		return err
	}

	stmt, err := tx.Prepare(`INSERT INTO playlist (id, video_id, title, author_name, thumbnail_url, start_seconds, folder, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	now := time.Now().UnixMilli()
	for i, t := range tracks {
		id := t.ID
		if id == "" {
			id = fmt.Sprintf("%s-%d-%d", t.VideoID, now, i)
		}
		createdAt := t.CreatedAt
		if createdAt == 0 {
			createdAt = now
		}
		if _, err := stmt.Exec(id, t.VideoID, t.Title, t.AuthorName, t.ThumbnailURL, t.StartSeconds, t.Folder, i, createdAt); err != nil {
			return err
		}
	}

	return tx.Commit()
}

// UpsertTrack appends or updates a single track
func (s *Store) UpsertTrack(t TrackRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UnixMilli()
	if t.CreatedAt == 0 {
		t.CreatedAt = now
	}
	query := `
	INSERT INTO playlist (id, video_id, title, author_name, thumbnail_url, start_seconds, folder, position, created_at)
	VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	ON CONFLICT(id) DO UPDATE SET
		title = excluded.title,
		author_name = excluded.author_name,
		thumbnail_url = excluded.thumbnail_url,
		start_seconds = excluded.start_seconds,
		folder = excluded.folder,
		position = excluded.position;
	`
	_, err := s.db.Exec(query, t.ID, t.VideoID, t.Title, t.AuthorName, t.ThumbnailURL, t.StartSeconds, t.Folder, t.Position, t.CreatedAt)
	return err
}

// DeleteTrack removes a track by ID
func (s *Store) DeleteTrack(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM playlist WHERE id = ?`, id)
	return err
}
