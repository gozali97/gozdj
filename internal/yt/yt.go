// Package yt reads public YouTube metadata without an API key.
package yt

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

var (
	ErrBadURL      = errors.New("paste a valid YouTube video or playlist URL")
	ErrNotFound    = errors.New("playlist not found or private")
	ErrUpstream    = errors.New("youtube did not answer in a usable way")
	videoIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
	playlistIDRe   = regexp.MustCompile(`^[A-Z]{2}[A-Za-z0-9_-]{10,}$`)
	videoInText    = regexp.MustCompile(`(?:v=|youtu\.be/|/shorts/|/embed/|/live/|/v/)([A-Za-z0-9_-]{11})`)
	listInText     = regexp.MustCompile(`[?&]list=([A-Za-z0-9_-]+)`)
	initialDataRe  = regexp.MustCompile(`(?s)ytInitialData"?\s*=\s*`)
	apiKeyRe       = regexp.MustCompile(`"INNERTUBE_API_KEY":"([^"]+)"`)
	clientVerRe    = regexp.MustCompile(`"INNERTUBE_CLIENT_VERSION":"([^"]+)"`)
	ogTitleRe      = regexp.MustCompile(`<meta property="og:title" content="([^"]*)"`)
	continuationRe = regexp.MustCompile(`"continuationCommand":\{"token":"([^"]+)"`)
	tokenRe        = regexp.MustCompile(`"token":"([^"]+)"`)
)

// Item is one queue entry.
type Item struct {
	VideoID      string `json:"videoId"`
	Title        string `json:"title"`
	AuthorName   string `json:"authorName"`
	ThumbnailURL string `json:"thumbnailUrl"`
}

// Playlist is the answer the frontend gets for a playlist URL.
type Playlist struct {
	PlaylistID    string `json:"playlistId"`
	PlaylistTitle string `json:"playlistTitle"`
	Items         []Item `json:"items"`
	Truncated     bool   `json:"truncated"`
}

// Meta is the answer the frontend gets for a single video.
type Meta struct {
	VideoID      string `json:"videoId"`
	Title        string `json:"title"`
	AuthorName   string `json:"authorName"`
	ThumbnailURL string `json:"thumbnailUrl"`
}

// Client talks to YouTube.
type Client struct {
	http  *http.Client
	mu    sync.Mutex
	cache map[string]cacheEntry
}

type cacheEntry struct {
	value     any
	expiresAt time.Time
}

// New builds a client with sane desktop headers.
func New() *Client {
	return &Client{
		http: &http.Client{
			Timeout: 15 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        8,
				IdleConnTimeout:     60 * time.Second,
				TLSHandshakeTimeout: 10 * time.Second,
			},
		},
		cache: map[string]cacheEntry{},
	}
}

func (c *Client) get(key string, ttl time.Duration) (any, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.cache[key]
	if !ok || time.Now().After(entry.expiresAt) {
		delete(c.cache, key)
		return nil, false
	}
	return entry.value, true
}

func (c *Client) put(key string, value any, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.cache) > 64 {
		c.cache = map[string]cacheEntry{}
	}
	c.cache[key] = cacheEntry{value: value, expiresAt: time.Now().Add(ttl)}
}

// Thumb returns the stable thumbnail URL for a video id.
func Thumb(videoID string) string {
	return "https://i.ytimg.com/vi/" + videoID + "/mqdefault.jpg"
}

// WatchURL builds the canonical watch URL.
func WatchURL(videoID string) string {
	return "https://www.youtube.com/watch?v=" + videoID
}

// ParseVideoID accepts any YouTube URL shape, a bare id, or a search-ish string.
func ParseVideoID(raw string) (string, bool) {
	text := strings.TrimSpace(raw)
	if text == "" {
		return "", false
	}
	if videoIDPattern.MatchString(text) {
		return text, true
	}
	if match := videoInText.FindStringSubmatch(text); len(match) == 2 {
		return match[1], true
	}
	if strings.Contains(text, "youtu") {
		if parsed, err := url.Parse(withScheme(text)); err == nil {
			if id := parsed.Query().Get("v"); videoIDPattern.MatchString(id) {
				return id, true
			}
			parts := strings.Split(strings.Trim(parsed.Path, "/"), "/")
			for _, part := range parts {
				if videoIDPattern.MatchString(part) {
					return part, true
				}
			}
		}
	}
	return "", false
}

// ParsePlaylistID accepts a playlist URL, a list parameter, or a bare id.
func ParsePlaylistID(raw string) (string, bool) {
	text := strings.TrimSpace(raw)
	if text == "" {
		return "", false
	}
	if playlistIDRe.MatchString(text) && !strings.Contains(text, "http") && !strings.Contains(text, "/") && !strings.Contains(text, "=") {
		return text, true
	}
	if match := listInText.FindStringSubmatch(text); len(match) == 2 {
		return match[1], true
	}
	if parsed, err := url.Parse(withScheme(text)); err == nil {
		if id := parsed.Query().Get("list"); playlistIDRe.MatchString(id) {
			return id, true
		}
	}
	return "", false
}

func withScheme(raw string) string {
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		return raw
	}
	return "https://" + raw
}

func (c *Client) newRequest(method, target string, body io.Reader) (*http.Request, error) {
	req, err := http.NewRequest(method, target, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Cookie", "SOCS=CAI; CONSENT=YES+1")
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "https://www.youtube.com")
		req.Header.Set("X-Youtube-Client-Name", "1")
		req.Header.Set("X-Youtube-Client-Version", "2.20250101.00.00")
	}
	return req, nil
}

// OEmbed returns title, author and thumbnail for a video.
func (c *Client) OEmbed(rawURL string) (*Meta, error) {
	videoID, ok := ParseVideoID(rawURL)
	if !ok {
		return nil, ErrBadURL
	}
	cacheKey := "oembed:" + videoID
	if cached, ok := c.get(cacheKey, 30*time.Minute); ok {
		meta := cached.(*Meta)
		return meta, nil
	}

	meta := &Meta{VideoID: videoID, Title: "YouTube video", ThumbnailURL: Thumb(videoID)}
	target := "https://www.youtube.com/oembed?format=json&url=" + url.QueryEscape(WatchURL(videoID))
	req, err := c.newRequest(http.MethodGet, target, nil)
	if err != nil {
		return meta, nil
	}
	resp, err := c.http.Do(req)
	if err == nil {
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			var payload struct {
				Title        string `json:"title"`
				AuthorName   string `json:"author_name"`
				ThumbnailURL string `json:"thumbnail_url"`
			}
			if json.NewDecoder(resp.Body).Decode(&payload) == nil {
				if title := strings.TrimSpace(payload.Title); title != "" {
					meta.Title = title
				}
				meta.AuthorName = strings.TrimSpace(payload.AuthorName)
				if thumb := strings.TrimSpace(payload.ThumbnailURL); thumb != "" {
					meta.ThumbnailURL = thumb
				}
			}
		}
	}

	c.put(cacheKey, meta, 30*time.Minute)
	return meta, nil
}

// PlaylistItems walks the playlist page and its continuations.
func (c *Client) PlaylistItems(rawURL string) (*Playlist, error) {
	playlistID, ok := ParsePlaylistID(rawURL)
	if !ok {
		return nil, ErrBadURL
	}
	cacheKey := "playlist:" + playlistID
	if cached, ok := c.get(cacheKey, 5*time.Minute); ok {
		clone := *(cached.(*Playlist))
		return &clone, nil
	}

	target := "https://www.youtube.com/playlist?list=" + url.QueryEscape(playlistID) + "&hl=en&gl=US"
	req, err := c.newRequest(http.MethodGet, target, nil)
	if err != nil {
		return nil, ErrUpstream
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, ErrUpstream
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, ErrUpstream
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, ErrUpstream
	}
	page := string(body)

	result := &Playlist{PlaylistID: playlistID, Items: []Item{}}
	if match := ogTitleRe.FindStringSubmatch(page); len(match) == 2 {
		title := html.UnescapeString(match[1])
		title = strings.TrimSuffix(title, " - YouTube")
		result.PlaylistTitle = title
	}

	apiKey := ""
	clientVersion := ""
	if match := apiKeyRe.FindStringSubmatch(page); len(match) == 2 {
		apiKey = match[1]
	}
	if match := clientVerRe.FindStringSubmatch(page); len(match) == 2 {
		clientVersion = match[1]
	}

	items, tokens := scanPage(page)
	result.Items = appendUnique(result.Items, items)
	seen := map[string]bool{}
	for _, item := range result.Items {
		seen[item.VideoID] = true
	}

	for page := 0; page < 4 && len(tokens) > 0; page++ {
		next, nextTokens := c.continuePage(apiKey, clientVersion, tokens[0])
		result.Items = appendUnique(result.Items, next)
		if len(result.Items) >= 200 {
			result.Truncated = true
			break
		}
		tokens = nextTokens
	}
	if len(result.Items) == 0 {
		return nil, ErrNotFound
	}

	c.put(cacheKey, result, 5*time.Minute)
	clone := *result
	return &clone, nil
}

func (c *Client) continuePage(apiKey, clientVersion, token string) ([]Item, []string) {
	if token == "" {
		return nil, nil
	}
	if clientVersion == "" {
		clientVersion = "2.20250101.00.00"
	}
	endpoint := "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false"
	if apiKey != "" {
		endpoint += "&key=" + url.QueryEscape(apiKey)
	}
	payload := map[string]any{
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB",
				"clientVersion": clientVersion,
				"hl":            "en",
				"gl":            "US",
			},
		},
		"continuation": token,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, nil
	}
	req, err := c.newRequest(http.MethodPost, endpoint, strings.NewReader(string(raw)))
	if err != nil {
		return nil, nil
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, nil
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, nil
	}
	return scanPage(string(body))
}

func appendUnique(dst []Item, items []Item) []Item {
	seen := make(map[string]bool, len(dst))
	for _, item := range dst {
		seen[item.VideoID] = true
	}
	for _, item := range items {
		if item.VideoID == "" || seen[item.VideoID] {
			continue
		}
		seen[item.VideoID] = true
		dst = append(dst, item)
	}
	return dst
}

type scanSink struct {
	items  []Item
	tokens []string
}

// scanPage walks one JSON document in order and collects queue entries.
func scanPage(document string) ([]Item, []string) {
	start := locateInitialData(document)
	sink := &scanSink{}
	if start >= 0 {
		decoder := json.NewDecoder(strings.NewReader(document[start:]))
		_ = consumeValue(decoder, sink)
	}
	if len(sink.items) == 0 {
		// Fallback for older layouts where ytInitialData is not present.
		for _, match := range regexp.MustCompile(`"videoId":"([A-Za-z0-9_-]{11})"`).FindAllStringSubmatch(document, 60) {
			sink.items = append(sink.items, Item{VideoID: match[1], Title: "YouTube video", ThumbnailURL: Thumb(match[1])})
		}
	}
	return sink.items, sink.tokens
}

func locateInitialData(document string) int {
	loc := initialDataRe.FindStringIndex(document)
	if loc == nil {
		loc = regexp.MustCompile(`(?s)ytInitialData"?\s*[:=]\s*`).FindStringIndex(document)
		if loc == nil {
			return -1
		}
	}
	rest := document[loc[1]:]
	offset := strings.Index(rest, "{")
	if offset < 0 {
		return -1
	}
	return loc[1] + offset
}

func consumeValue(decoder *json.Decoder, sink *scanSink) error {
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	delim, isDelim := token.(json.Delim)
	if !isDelim {
		return nil
	}
	switch delim {
	case '{':
		for decoder.More() {
			keyToken, keyErr := decoder.Token()
			if keyErr != nil {
				return keyErr
			}
			key, _ := keyToken.(string)
			switch key {
			case "lockupViewModel", "playlistVideoRenderer", "gridVideoRenderer":
				var raw json.RawMessage
				if err := decoder.Decode(&raw); err != nil {
					return err
				}
				if item, ok := decodeItem(raw, key); ok {
					sink.items = append(sink.items, item)
				}
			case "continuationItemViewModel", "continuationItemRenderer":
				var raw json.RawMessage
				if err := decoder.Decode(&raw); err != nil {
					return err
				}
				if match := continuationRe.FindSubmatch(raw); len(match) == 2 {
					sink.tokens = append(sink.tokens, string(match[1]))
				} else if match := tokenRe.FindSubmatch(raw); len(match) == 2 {
					sink.tokens = append(sink.tokens, string(match[1]))
				}
			default:
				if err := consumeValue(decoder, sink); err != nil {
					return err
				}
			}
		}
		_, err = decoder.Token()
		return err
	case '[':
		for decoder.More() {
			if err := consumeValue(decoder, sink); err != nil {
				return err
			}
		}
		_, err = decoder.Token()
		return err
	}
	return nil
}

type lockupViewModel struct {
	ContentID string `json:"contentId"`
	Metadata  struct {
		LockupMetadataViewModel struct {
			Title struct {
				Content string `json:"content"`
			} `json:"title"`
			Metadata struct {
				ContentMetadataViewModel struct {
					MetadataRows []struct {
						MetadataParts []struct {
							Text struct {
								Content string `json:"content"`
							} `json:"text"`
						} `json:"metadataParts"`
					} `json:"metadataRows"`
				} `json:"contentMetadataViewModel"`
			} `json:"metadata"`
		} `json:"lockupMetadataViewModel"`
	} `json:"metadata"`
}

type legacyRenderer struct {
	VideoID string `json:"videoId"`
	Title   struct {
		SimpleText string `json:"simpleText"`
		Runs       []struct {
			Text string `json:"text"`
		} `json:"runs"`
	} `json:"title"`
	ShortBylineText struct {
		Runs []struct {
			Text string `json:"text"`
		} `json:"runs"`
	} `json:"shortBylineText"`
	LongBylineText struct {
		Runs []struct {
			Text string `json:"text"`
		} `json:"runs"`
	} `json:"longBylineText"`
}

func decodeItem(raw json.RawMessage, kind string) (Item, bool) {
	if kind == "lockupViewModel" {
		var payload lockupViewModel
		if err := json.Unmarshal(raw, &payload); err != nil {
			return Item{}, false
		}
		if payload.ContentID == "" {
			return Item{}, false
		}
		item := Item{
			VideoID:      payload.ContentID,
			Title:        strings.TrimSpace(payload.Metadata.LockupMetadataViewModel.Title.Content),
			ThumbnailURL: Thumb(payload.ContentID),
		}
		rows := payload.Metadata.LockupMetadataViewModel.Metadata.ContentMetadataViewModel.MetadataRows
		if len(rows) > 0 && len(rows[0].MetadataParts) > 0 {
			item.AuthorName = strings.TrimSpace(rows[0].MetadataParts[0].Text.Content)
		}
		if item.Title == "" {
			item.Title = "YouTube video"
		}
		return item, true
	}

	var payload legacyRenderer
	if err := json.Unmarshal(raw, &payload); err != nil {
		return Item{}, false
	}
	if payload.VideoID == "" {
		return Item{}, false
	}
	item := Item{VideoID: payload.VideoID, ThumbnailURL: Thumb(payload.VideoID)}
	switch {
	case strings.TrimSpace(payload.Title.SimpleText) != "":
		item.Title = strings.TrimSpace(payload.Title.SimpleText)
	case len(payload.Title.Runs) > 0:
		item.Title = strings.TrimSpace(payload.Title.Runs[0].Text)
	}
	if item.Title == "" {
		item.Title = "YouTube video"
	}
	if len(payload.ShortBylineText.Runs) > 0 {
		item.AuthorName = strings.TrimSpace(payload.ShortBylineText.Runs[0].Text)
	} else if len(payload.LongBylineText.Runs) > 0 {
		item.AuthorName = strings.TrimSpace(payload.LongBylineText.Runs[0].Text)
	}
	return item, true
}

// Describe is a small helper used by logs and tests.
func Describe(item Item) string {
	return fmt.Sprintf("%s (%s)", item.Title, item.VideoID)
}