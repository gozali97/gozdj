package tiktok

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
)

// Handler serves the deck page's media requests, mounted at /media/tiktok/:
//
//	GET <id>/prepare  downloads the video if needed; answers {"ok":true} or {"ok":false,"error":"..."}
//	GET <id>.mp4      the downloaded file, with range support for seeking
func (c *Client) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		name := r.URL.Path[strings.LastIndex(r.URL.Path, "/tiktok/")+len("/tiktok/"):]

		if id, ok := strings.CutSuffix(name, "/prepare"); ok {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			answer := map[string]any{"ok": true}
			if !idRE.MatchString(id) {
				answer = map[string]any{"ok": false, "error": "bad TikTok video id"}
			} else if _, err := c.Fetch(r.Context(), id); err != nil {
				answer = map[string]any{"ok": false, "error": err.Error()}
			}
			_ = json.NewEncoder(w).Encode(answer)
			return
		}

		id, ok := strings.CutSuffix(name, ".mp4")
		if !ok || !idRE.MatchString(id) {
			http.NotFound(w, r)
			return
		}
		path := c.Path(id)
		if _, err := os.Stat(path); err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, path)
	})
}
