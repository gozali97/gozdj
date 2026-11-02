package main

import (
	"context"
	"errors"
	"log"
	"sync"

	"djx/internal/bridge"
	"djx/internal/db"
	"djx/internal/yt"
)

// Track is one queue row. Field names mirror the frontend model.
type Track struct {
	ID           string  `json:"id"`
	VideoID      string  `json:"videoId"`
	Title        string  `json:"title"`
	AuthorName   string  `json:"authorName"`
	ThumbnailURL string  `json:"thumbnailUrl"`
	StartSeconds float64 `json:"startSeconds"`
}

// App is the bound backend object.
type App struct {
	ctx    context.Context
	yt     *yt.Client
	bridge *bridge.Server
	db     *db.Store
	mu     sync.Mutex
}

// NewApp builds the backend.
func NewApp() *App {
	store, err := db.Open()
	if err != nil {
		log.Printf("sqlite open failed: %v", err)
	}
	return &App{yt: yt.New(), db: store}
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

// LoadQueue returns the playlist stored in SQLite database.
func (a *App) LoadQueue() ([]Track, error) {
	if a.db == nil {
		return []Track{}, nil
	}
	records, err := a.db.GetAll()
	if err != nil {
		return nil, err
	}
	out := make([]Track, len(records))
	for i, r := range records {
		out[i] = Track{
			ID:           r.ID,
			VideoID:      r.VideoID,
			Title:        r.Title,
			AuthorName:   r.AuthorName,
			ThumbnailURL: r.ThumbnailURL,
			StartSeconds: r.StartSeconds,
		}
	}
	return out, nil
}

// SaveQueue writes the whole playlist atomically to SQLite database.
func (a *App) SaveQueue(items []Track) (string, error) {
	if a.db == nil {
		return "", errors.New("database not available")
	}
	if len(items) > 5000 {
		return "", errors.New("queue too long")
	}

	records := make([]db.TrackRecord, len(items))
	for i, item := range items {
		records[i] = db.TrackRecord{
			ID:           item.ID,
			VideoID:      item.VideoID,
			Title:        item.Title,
			AuthorName:   item.AuthorName,
			ThumbnailURL: item.ThumbnailURL,
			StartSeconds: item.StartSeconds,
			Position:     i,
		}
	}

	if err := a.db.ReplaceAll(records); err != nil {
		return "", err
	}
	return a.db.Path(), nil
}

// QueueFile is shown in the About panel so the user knows where data lives.
func (a *App) QueueFile() string {
	if a.db == nil {
		return ""
	}
	return a.db.Path()
}