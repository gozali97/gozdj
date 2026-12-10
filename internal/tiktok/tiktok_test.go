package tiktok

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestParseID(t *testing.T) {
	cases := []struct {
		in, id string
		ok     bool
	}{
		{"https://www.tiktok.com/@ar.musicc/video/7711726896962211093?is_from_webapp=1&sender_device=pc&web_id=7717235466471556609", "7711726896962211093", true},
		{"www.tiktok.com/@some_user.name-1/video/7700258564085959944", "7700258564085959944", true},
		{`<iframe height="578" width="325" src="https://www.tiktok.com/player/v1/7700258564085959944?embed_from=webapp_share&music_info=1&description=1&autoplay=1&muted=1" frameborder="0" title="CINTA MODAL CHAT" allowfullscreen loading="lazy"></iframe>`, "7700258564085959944", true},
		{"https://www.tiktok.com/embed/v2/7700258564085959944", "7700258564085959944", true},
		{"https://m.tiktok.com/v/7700258564085959944.html", "7700258564085959944", true},
		{"tiktok:7700258564085959944", "7700258564085959944", true},
		{"7700258564085959944", "7700258564085959944", true},
		{"https://vm.tiktok.com/ZMabc123/", "", false},
		{"https://www.youtube.com/watch?v=dQw4w9WgXcQ", "", false},
		{"https://www.tiktok.com/@ar.musicc", "", false},
	}
	for _, c := range cases {
		id, ok := ParseID(c.in)
		if id != c.id || ok != c.ok {
			t.Errorf("ParseID(%.60q) = %q, %v; want %q, %v", c.in, id, ok, c.id, c.ok)
		}
	}
}

func TestLinkFor(t *testing.T) {
	cases := map[string]string{
		"https://vm.tiktok.com/ZMabc123/":                     "https://vm.tiktok.com/ZMabc123",
		"lihat ini vt.tiktok.com/ZSxyz/ keren":                "https://vt.tiktok.com/ZSxyz",
		"https://www.tiktok.com/t/ZT8abc/":                    "https://www.tiktok.com/t/ZT8abc",
		"https://www.tiktok.com/@a/video/7700258564085959944": "https://www.tiktok.com/@/video/7700258564085959944",
	}
	for in, want := range cases {
		got, err := linkFor(in)
		if err != nil || got != want {
			t.Errorf("linkFor(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := linkFor("https://www.tiktok.com/@ar.musicc"); err != ErrNotTikTok {
		t.Errorf("profile link: err = %v, want ErrNotTikTok", err)
	}
	if !IsLink("https://vm.tiktok.com/ZMabc123/") || IsLink("https://youtu.be/dQw4w9WgXcQ") {
		t.Error("IsLink misclassifies links")
	}
}

func TestTitleOf(t *testing.T) {
	if got := titleOf(info{Title: "#jedagjedug #fyp", Track: "DJ Gomez"}); got != "DJ Gomez" {
		t.Errorf("hashtag caption: got %q", got)
	}
	if got := titleOf(info{Title: "Cinta Modal Chat", Track: "original sound - x"}); got != "Cinta Modal Chat" {
		t.Errorf("caption: got %q", got)
	}
	if got := titleOf(info{}); got != "TikTok video" {
		t.Errorf("empty: got %q", got)
	}
}

// fakeTool writes a script standing in for yt-dlp: -J prints metadata, -o writes a file.
func fakeTool(t *testing.T) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake yt-dlp is a shell script")
	}
	script := `#!/bin/sh
out=""
while [ $# -gt 0 ]; do
  case "$1" in
    -J) echo '{"id":"7700258564085959944","title":"#fyp","track":"Cinta Modal Chat","creator":"DJ Awesome","duration":61,"formats":[{"vcodec":"h264"}]}'; exit 0;;
    -o) out="$2"; shift;;
  esac
  shift
done
printf 'fake mp4 bytes' > "$out"
`
	path := filepath.Join(t.TempDir(), "yt-dlp")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestResolveAndServe(t *testing.T) {
	c := New(t.TempDir())
	c.Tool = fakeTool(t)

	meta, err := c.Resolve(context.Background(), "https://www.tiktok.com/player/v1/7700258564085959944?autoplay=1")
	if err != nil {
		t.Fatal(err)
	}
	if meta.VideoID != "tiktok:7700258564085959944" || meta.Title != "Cinta Modal Chat" || meta.AuthorName != "DJ Awesome" || meta.Duration != 61 {
		t.Fatalf("meta = %+v", meta)
	}

	srv := httptest.NewServer(http.StripPrefix("", c.Handler()))
	defer srv.Close()

	if resp, err := http.Get(srv.URL + "/media/tiktok/7700258564085959944.mp4"); err != nil || resp.StatusCode != http.StatusNotFound {
		t.Fatalf("before prepare: status %v, err %v; want 404", resp.StatusCode, err)
	}

	resp, err := http.Get(srv.URL + "/media/tiktok/7700258564085959944/prepare")
	if err != nil {
		t.Fatal(err)
	}
	var answer struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&answer)
	resp.Body.Close()
	if !answer.OK {
		t.Fatalf("prepare failed: %s", answer.Error)
	}

	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/media/tiktok/7700258564085959944.mp4", nil)
	req.Header.Set("Range", "bytes=5-7")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 16)
	n, _ := resp.Body.Read(buf)
	resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent || string(buf[:n]) != "mp4" || resp.Header.Get("Content-Type") != "video/mp4" {
		t.Fatalf("range read: %d %q %s", resp.StatusCode, buf[:n], resp.Header.Get("Content-Type"))
	}

	for _, bad := range []string{"/media/tiktok/../../etc/passwd", "/media/tiktok/abc.mp4", "/media/tiktok/x/prepare"} {
		resp, err := http.Get(srv.URL + bad)
		if err != nil {
			t.Fatal(err)
		}
		body := make([]byte, 200)
		n, _ := resp.Body.Read(body)
		resp.Body.Close()
		if resp.StatusCode == http.StatusOK && !strings.Contains(string(body[:n]), `"ok":false`) {
			t.Errorf("%s served: %d %s", bad, resp.StatusCode, body[:n])
		}
	}
}

func TestMissingTool(t *testing.T) {
	c := New(t.TempDir())
	c.Tool = "definitely-not-installed-yt-dlp"
	if _, err := c.Resolve(context.Background(), "https://www.tiktok.com/@a/video/7700258564085959944"); err == nil || !strings.Contains(err.Error(), "yt-dlp") {
		t.Fatalf("err = %v, want a yt-dlp install hint", err)
	}
}

// GOZ_LIVE=1 go test ./internal/tiktok -run Live -v talks to TikTok for real.
func TestLiveDownload(t *testing.T) {
	if os.Getenv("GOZ_LIVE") == "" {
		t.Skip("set GOZ_LIVE=1 to reach TikTok")
	}
	c := New(t.TempDir())
	meta, err := c.Resolve(context.Background(), "https://www.tiktok.com/@ar.musicc/video/7711726896962211093?is_from_webapp=1")
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("title=%q author=%q duration=%v thumb=%d bytes", meta.Title, meta.AuthorName, meta.Duration, len(meta.ThumbnailURL))
	if !strings.HasPrefix(meta.ThumbnailURL, "data:image/") {
		t.Errorf("thumbnail not embedded: %.40q", meta.ThumbnailURL)
	}
	path, err := c.Fetch(context.Background(), "7711726896962211093")
	if err != nil {
		t.Fatal(err)
	}
	st, err := os.Stat(path)
	if err != nil || st.Size() < 100<<10 {
		t.Fatalf("download: %v, %v", st, err)
	}
	t.Logf("downloaded %d bytes to %s", st.Size(), path)
}
