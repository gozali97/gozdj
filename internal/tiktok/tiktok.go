// Package tiktok turns TikTok links into local MP4 files the deck can play.
//
// TikTok's embedded player refuses to run inside WebKitGTK (its item API answers
// 429 to it), so the deck plays a downloaded copy instead. yt-dlp does the
// TikTok-specific work: it resolves short links, reads the metadata and fetches
// an H.264 stream, which WebKitGTK's GStreamer backend can decode.
package tiktok

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Prefix marks a TikTok post in a track's videoId, which otherwise holds a YouTube id.
const Prefix = "tiktok:"

// MaxCacheBytes caps the downloaded videos kept on disk; the oldest go first.
const MaxCacheBytes = 2 << 30

// formatSelector prefers the clean H.264 stream, then the watermarked one.
// TikTok's bytevc1/bytevc2 streams are HEVC/VVC, which WebKitGTK may not decode.
const formatSelector = "b[vcodec^=h264][format_id!^=download]/b[vcodec^=h264]/b[vcodec^=avc1]"

var (
	idRE = regexp.MustCompile(`^\d{15,22}$`)
	// Full links, embed codes and player URLs carry the numeric post id.
	idInTextRE = regexp.MustCompile(`tiktok\.com/(?:@[\w.\-]*/video/|v/|embed/(?:v2/)?|player/v1/)(\d{15,22})`)
	// Short links only name the post through a redirect.
	shortRE = regexp.MustCompile(`(?:^|//|\s)((?:vm|vt)\.tiktok\.com/[\w\-]+|(?:www\.|m\.)?tiktok\.com/t/[\w\-]+)`)
	anyRE   = regexp.MustCompile(`(?i)tiktok\.com`)
)

// ErrNotTikTok is returned for text that names no TikTok post.
var ErrNotTikTok = errors.New("not a TikTok video link")

// ParseID returns the numeric post id in a link or an embed code; ok is false for
// short links, which need Resolve.
func ParseID(raw string) (id string, ok bool) {
	text := strings.TrimSpace(raw)
	if strings.HasPrefix(text, Prefix) {
		text = strings.TrimPrefix(text, Prefix)
	}
	if idRE.MatchString(text) {
		return text, true
	}
	if m := idInTextRE.FindStringSubmatch(text); m != nil {
		return m[1], true
	}
	return "", false
}

// IsLink reports whether the text looks like any TikTok link, short ones included.
func IsLink(raw string) bool {
	_, ok := ParseID(raw)
	return ok || shortRE.MatchString(raw) || anyRE.MatchString(raw)
}

// PageURL is a canonical link yt-dlp accepts without knowing the author.
func PageURL(id string) string {
	return "https://www.tiktok.com/@/video/" + id
}

// Meta describes one post.
type Meta struct {
	// VideoID is Prefix + the numeric id, the form stored in the playlist.
	VideoID      string  `json:"videoId"`
	Title        string  `json:"title"`
	AuthorName   string  `json:"authorName"`
	ThumbnailURL string  `json:"thumbnailUrl"`
	Duration     float64 `json:"duration"`
}

// Client runs yt-dlp and owns the download cache.
type Client struct {
	Dir  string
	Tool string

	mu      sync.Mutex
	meta    map[string]*Meta
	pending map[string]*download
	http    *http.Client
}

type download struct {
	done chan struct{}
	path string
	err  error
}

// New uses dir for downloads; it is created on first use.
func New(dir string) *Client {
	return &Client{
		Dir:     dir,
		Tool:    "yt-dlp",
		meta:    map[string]*Meta{},
		pending: map[string]*download{},
		http:    &http.Client{Timeout: 15 * time.Second},
	}
}

// DefaultDir is ~/.cache/gozStudio/tiktok.
func DefaultDir() string {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	return filepath.Join(base, "gozStudio", "tiktok")
}

func (c *Client) tool() (string, error) {
	if path, err := exec.LookPath(c.Tool); err == nil {
		return path, nil
	}
	// A copy shipped next to the app binary also counts.
	if exe, err := os.Executable(); err == nil {
		if path, err := exec.LookPath(filepath.Join(filepath.Dir(exe), c.Tool)); err == nil {
			return path, nil
		}
	}
	return "", errors.New(installHint)
}

// run executes yt-dlp and returns stdout; stderr's last line becomes the error.
func (c *Client) run(ctx context.Context, args ...string) ([]byte, error) {
	tool, err := c.tool()
	if err != nil {
		return nil, err
	}
	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, tool, append([]string{"--no-warnings", "--no-playlist", "--no-progress"}, args...)...)
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return nil, errors.New("TikTok took too long to answer")
		}
		return nil, errors.New(cleanError(stderr.String(), err))
	}
	return stdout.Bytes(), nil
}

func cleanError(stderr string, fallback error) string {
	lines := strings.Split(strings.TrimSpace(stderr), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if line == "" {
			continue
		}
		line = strings.TrimPrefix(line, "ERROR: ")
		if len(line) > 240 {
			line = line[:240] + "…"
		}
		return "TikTok: " + line
	}
	return "TikTok: " + fallback.Error()
}

type info struct {
	ID         string  `json:"id"`
	Title      string  `json:"title"`
	Track      string  `json:"track"`
	Artist     string  `json:"artist"`
	Uploader   string  `json:"uploader"`
	Creator    string  `json:"creator"`
	Duration   float64 `json:"duration"`
	Thumbnail  string  `json:"thumbnail"`
	Thumbnails []struct {
		ID  string `json:"id"`
		URL string `json:"url"`
	} `json:"thumbnails"`
	Formats []struct {
		VCodec string `json:"vcodec"`
	} `json:"formats"`
}

// Resolve reads a post's metadata; raw may be any TikTok link or embed code.
func (c *Client) Resolve(ctx context.Context, raw string) (*Meta, error) {
	target, err := linkFor(raw)
	if err != nil {
		return nil, err
	}
	if id, ok := ParseID(raw); ok {
		c.mu.Lock()
		cached := c.meta[id]
		c.mu.Unlock()
		if cached != nil {
			out := *cached
			return &out, nil
		}
	}

	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	out, err := c.run(ctx, "-J", target)
	if err != nil {
		return nil, err
	}
	var data info
	if err := json.Unmarshal(out, &data); err != nil {
		return nil, fmt.Errorf("TikTok: unreadable answer from yt-dlp: %w", err)
	}
	if !idRE.MatchString(data.ID) {
		return nil, errors.New("TikTok: this link is not a single video")
	}
	if len(data.Formats) == 0 {
		return nil, errors.New("TikTok: this post has no video to play (photo posts are not supported)")
	}

	meta := &Meta{
		VideoID:    Prefix + data.ID,
		Title:      titleOf(data),
		AuthorName: firstNonEmpty(data.Creator, data.Uploader),
		Duration:   data.Duration,
	}
	meta.ThumbnailURL = c.thumbnailData(ctx, data)

	c.mu.Lock()
	c.meta[data.ID] = meta
	c.mu.Unlock()
	result := *meta
	return &result, nil
}

// titleOf prefers the song name: TikTok captions are often only hashtags.
func titleOf(data info) string {
	caption := strings.TrimSpace(data.Title)
	if data.Track != "" && !strings.HasPrefix(strings.ToLower(data.Track), "original sound") {
		if caption == "" || strings.HasPrefix(caption, "#") {
			return data.Track
		}
	}
	if caption == "" {
		return "TikTok video"
	}
	if len([]rune(caption)) > 140 {
		caption = string([]rune(caption)[:140]) + "…"
	}
	return caption
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

// thumbnailData embeds the cover as a data URL: TikTok's image links expire within days,
// and the playlist keeps its thumbnails for good.
func (c *Client) thumbnailData(ctx context.Context, data info) string {
	candidates := []string{}
	for _, want := range []string{"cover", "origin_cover"} {
		for _, t := range data.Thumbnails {
			if t.ID == want && t.URL != "" {
				candidates = append(candidates, t.URL)
			}
		}
	}
	if data.Thumbnail != "" {
		candidates = append(candidates, data.Thumbnail)
	}
	for _, link := range candidates {
		if encoded, err := c.fetchImage(ctx, link); err == nil {
			return encoded
		}
	}
	return ""
}

func (c *Client) fetchImage(ctx context.Context, link string) (string, error) {
	parsed, err := url.Parse(link)
	if err != nil || parsed.Scheme != "https" {
		return "", errors.New("bad thumbnail link")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	resp, err := c.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("thumbnail: %s", resp.Status)
	}
	const limit = 400 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return "", err
	}
	if len(body) > limit {
		return "", errors.New("thumbnail too large")
	}
	kind := http.DetectContentType(body)
	if !strings.HasPrefix(kind, "image/") {
		return "", errors.New("thumbnail is not an image")
	}
	return "data:" + kind + ";base64," + base64.StdEncoding.EncodeToString(body), nil
}

func linkFor(raw string) (string, error) {
	if id, ok := ParseID(raw); ok {
		return PageURL(id), nil
	}
	if m := shortRE.FindStringSubmatch(raw); m != nil {
		return "https://" + m[1], nil
	}
	return "", ErrNotTikTok
}

// Path is where a post's video is kept.
func (c *Client) Path(id string) string {
	return filepath.Join(c.Dir, id+".mp4")
}

// Fetch downloads a post's video once and returns its path; concurrent calls for
// one id share a single download.
func (c *Client) Fetch(ctx context.Context, id string) (string, error) {
	if !idRE.MatchString(id) {
		return "", errors.New("TikTok: bad video id")
	}
	path := c.Path(id)
	if st, err := os.Stat(path); err == nil && st.Size() > 0 {
		now := time.Now()
		_ = os.Chtimes(path, now, now) // keeps it out of the next cleanup
		return path, nil
	}

	c.mu.Lock()
	job := c.pending[id]
	if job == nil {
		job = &download{done: make(chan struct{})}
		c.pending[id] = job
		go func() {
			job.path, job.err = c.download(id)
			c.mu.Lock()
			delete(c.pending, id)
			c.mu.Unlock()
			close(job.done)
		}()
	}
	c.mu.Unlock()

	select {
	case <-job.done:
		return job.path, job.err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func (c *Client) download(id string) (string, error) {
	if err := os.MkdirAll(c.Dir, 0o755); err != nil {
		return "", err
	}
	// Not tied to a caller: a cancelled request must not leave half a file behind.
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()

	tmp := filepath.Join(c.Dir, id+".part.mp4")
	_ = os.Remove(tmp)
	if _, err := c.run(ctx, "-f", formatSelector, "--no-part", "--max-filesize", "500M", "-o", tmp, PageURL(id)); err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	st, err := os.Stat(tmp)
	if err != nil || st.Size() == 0 {
		_ = os.Remove(tmp)
		return "", errors.New("TikTok: download produced no file (the video may be too large or private)")
	}
	path := c.Path(id)
	if err := os.Rename(tmp, path); err != nil {
		return "", err
	}
	c.prune(path)
	return path, nil
}

// prune deletes the least recently used videos once the cache passes MaxCacheBytes.
func (c *Client) prune(keep string) {
	entries, err := os.ReadDir(c.Dir)
	if err != nil {
		return
	}
	type file struct {
		path string
		size int64
		used time.Time
	}
	var files []file
	var total int64
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".mp4") || strings.HasSuffix(e.Name(), ".part.mp4") {
			continue
		}
		st, err := e.Info()
		if err != nil {
			continue
		}
		files = append(files, file{filepath.Join(c.Dir, e.Name()), st.Size(), st.ModTime()})
		total += st.Size()
	}
	sort.Slice(files, func(i, j int) bool { return files[i].used.Before(files[j].used) })
	for _, f := range files {
		if total <= MaxCacheBytes {
			return
		}
		if f.path == keep {
			continue
		}
		if os.Remove(f.path) == nil {
			total -= f.size
		}
	}
}
