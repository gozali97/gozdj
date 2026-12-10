package db

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

func TestFolderColumnIsAddedToOldDatabase(t *testing.T) {
	dir := t.TempDir()
	// Every variable os.UserConfigDir reads, so the test never touches the real playlist.
	for _, name := range []string{"XDG_CONFIG_HOME", "HOME", "AppData"} {
		t.Setenv(name, dir)
	}
	probe, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	appDir := filepath.Join(probe, "gozStudio")
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		t.Fatal(err)
	}

	old, err := sql.Open("sqlite", filepath.Join(appDir, "playlist.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(`
		CREATE TABLE playlist (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, title TEXT NOT NULL, author_name TEXT,
			thumbnail_url TEXT, start_seconds REAL DEFAULT 0, position INTEGER NOT NULL, created_at INTEGER NOT NULL);
		INSERT INTO playlist VALUES ('a', 'v1', 'kept', '', '', 0, 0, 1);`); err != nil {
		t.Fatal(err)
	}
	old.Close()

	// The second pass opens a database that already has the column.
	for pass := 0; pass < 2; pass++ {
		store, err := Open()
		if err != nil {
			t.Fatalf("pass %d: %v", pass, err)
		}
		rows, err := store.GetAll()
		if err != nil {
			t.Fatalf("pass %d: %v", pass, err)
		}
		want := []string{"", "House"}[pass]
		if len(rows) != 1 || rows[0].Title != "kept" || rows[0].Folder != want {
			t.Fatalf("pass %d: got %+v, want one row in folder %q", pass, rows, want)
		}
		rows[0].Folder = "House"
		if err := store.ReplaceAll(rows); err != nil {
			t.Fatalf("pass %d: %v", pass, err)
		}
		store.Close()
	}
}
