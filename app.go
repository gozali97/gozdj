package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"

	"djx/internal/bridge"
	"djx/internal/yt"
)

// Track is one queue row. Field names mirror the frontend model.
type Track struct {
	ID           string `json:"id"`
	VideoID      string `json:"videoId"`
	Title        string `json:"title"`
	AuthorName   string `json:"authorName"`
	ThumbnailURL string `json:"thumbnailUrl"`
	StartSeconds float64 `json:"startSeconds"`
}

// App is the bound backend object.
type App struct {
	ctx    context.Context
	yt     *yt.Client
	bridge *bridge.Server
	mu     sync.Mutex
	queue  []Track
	loaded bool
}

// NewApp builds the backend.
func NewApp() *App {
	return &App{yt: yt.New(), queue: []Track{}}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

// VideoMeta resolves title, channel and thumbnail for one video.
func (a *App) VideoMeta(rawURL string) (*yt.Meta, error) {
	if len(rawURL) > 2048 {
		return nil, errors.New("url too long")
	}
	return a.yt.OEmbed(rawURL)
}

// PlaylistItems resolves every playable entry of a public playlist.
func (a *App) PlaylistItems(rawURL string) (*yt.Playlist, error) {
	if len(rawURL) > 2048 {
		return nil, errors.New("url too long")
	}
	return a.yt.PlaylistItems(rawURL)
}

func (a *App) queuePath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	full := filepath.Join(dir, "gozStudio")
	if err := os.MkdirAll(full, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(full, "queue.json"), nil
}

// LoadQueue returns the queue saved on disk, if any.
func (a *App) LoadQueue() ([]Track, error) {
	a.mu.Lock()
	if a.loaded {
		out := append([]Track{}, a.queue...)
		a.mu.Unlock()
		return out, nil
	}
	a.mu.Unlock()

	path, err := a.queuePath()
	if err != nil {
		return []Track{}, nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return []Track{}, nil
	}
	var stored []Track
	if err := json.Unmarshal(raw, &stored); err != nil {
		return []Track{}, nil
	}
	if stored == nil {
		stored = []Track{}
	}

	a.mu.Lock()
	a.queue = stored
	a.loaded = true
	out := append([]Track{}, a.queue...)
	a.mu.Unlock()
	return out, nil
}

// SaveQueue writes the queue to disk. Returns the file it used.
func (a *App) SaveQueue(items []Track) (string, error) {
	if len(items) > 5000 {
		return "", errors.New("queue too long")
	}
	path, err := a.queuePath()
	if err != nil {
		return "", err
	}
	if items == nil {
		items = []Track{}
	}
	raw, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(path, raw, 0o644); err != nil {
		return "", err
	}

	a.mu.Lock()
	a.queue = append([]Track{}, items...)
	a.loaded = true
	a.mu.Unlock()
	return path, nil
}

// QueueFile is shown in the About panel so the user knows where data lives.
func (a *App) QueueFile() string {
	path, err := a.queuePath()
	if err != nil {
		return ""
	}
	return path
}