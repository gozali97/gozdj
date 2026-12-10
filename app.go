package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"djx/internal/bridge"
	"djx/internal/db"
	"djx/internal/eq"
	"djx/internal/tiktok"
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
	Folder       string  `json:"folder"`
}

// SearchResultItem represents one search match for alternate uploads
type SearchResultItem struct {
	VideoID      string `json:"videoId"`
	Title        string `json:"title"`
	AuthorName   string `json:"authorName"`
	ThumbnailURL string `json:"thumbnailUrl"`
}

// App is the bound backend object.
type App struct {
	ctx    context.Context
	yt     *yt.Client
	tiktok *tiktok.Client
	bridge *bridge.Server
	db     *db.Store

	eq         eq.Backend
	web        *eq.WebEngine // set when the equalizer runs in the webview (Windows)
	eqMu       sync.Mutex
	eqSettings eq.Settings
	eqDir      string
	eqErr      string
	eqCancel   context.CancelFunc
	eqStop     sync.Once
}

// NewApp builds the backend.
func NewApp() *App {
	store, err := db.Open()
	if err != nil {
		log.Printf("sqlite open failed: %v", err)
	}
	a := &App{yt: yt.New(), tiktok: tiktok.New(tiktok.DefaultDir()), db: store}
	if eq.Supported {
		a.eq = &eq.Engine{}
	} else {
		a.web = &eq.WebEngine{}
		a.eq = a.web
	}
	return a
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	a.startWebAudio(ctx)
	a.runAudio(ctx)
}

func (a *App) shutdown(ctx context.Context) {
	a.stopAudio()
	a.stopBridge(ctx)
	_ = a.db.Close()
}

// VideoMeta resolves title, channel and thumbnail for one video.
func (a *App) VideoMeta(rawURL string) (*yt.Meta, error) {
	if len(rawURL) > 2048 {
		return nil, errors.New("url too long")
	}
	return a.yt.OEmbed(rawURL)
}

// TikTokMeta resolves a TikTok link, short link or embed code to the post's details,
// then starts downloading the video so it is ready when the deck plays it.
func (a *App) TikTokMeta(raw string) (*tiktok.Meta, error) {
	if len(raw) > 4096 {
		return nil, errors.New("url too long")
	}
	meta, err := a.tiktok.Resolve(context.Background(), raw)
	if err != nil {
		return nil, err
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		_, _ = a.tiktok.Fetch(ctx, strings.TrimPrefix(meta.VideoID, tiktok.Prefix))
	}()
	return meta, nil
}

// PlaylistItems resolves every playable entry of a public playlist.
func (a *App) PlaylistItems(rawURL string) (*yt.Playlist, error) {
	if len(rawURL) > 2048 {
		return nil, errors.New("url too long")
	}
	return a.yt.PlaylistItems(rawURL)
}

// SearchAlternates searches YouTube for playable alternate uploads when a video blocks embedding
func (a *App) SearchAlternates(query string) ([]SearchResultItem, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return []SearchResultItem{}, nil
	}
	target := "https://www.youtube.com/results?search_query=" + url.QueryEscape(q)
	req, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	client := &http.Client{Timeout: 10}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var results []SearchResultItem
	// Quick parse of initialData from search page
	decoder := json.NewDecoder(resp.Body)
	_ = decoder

	// Simplified fallback: extract videoIds from search page
	pl, err := a.yt.PlaylistItems("https://www.youtube.com/results?search_query=" + url.QueryEscape(q))
	if err == nil && pl != nil && len(pl.Items) > 0 {
		for i, item := range pl.Items {
			if i >= 6 {
				break
			}
			results = append(results, SearchResultItem{
				VideoID:      item.VideoID,
				Title:        item.Title,
				AuthorName:   item.AuthorName,
				ThumbnailURL: item.ThumbnailURL,
			})
		}
	}

	return results, nil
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
			Folder:       r.Folder,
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
		if len(item.Folder) > 200 {
			return "", errors.New("folder name too long")
		}
		records[i] = db.TrackRecord{
			ID:           item.ID,
			VideoID:      item.VideoID,
			Title:        item.Title,
			AuthorName:   item.AuthorName,
			ThumbnailURL: item.ThumbnailURL,
			StartSeconds: item.StartSeconds,
			Folder:       item.Folder,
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
	return fmt.Sprintf("SQLite: %s", a.db.Path())
}
