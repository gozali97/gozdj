package yt

import "testing"

func TestParseVideoID(t *testing.T) {
	cases := map[string]string{
		"dQw4w9WgXcQ":                                       "dQw4w9WgXcQ",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ":       "dQw4w9WgXcQ",
		"https://youtu.be/dQw4w9WgXcQ?si=abc":               "dQw4w9WgXcQ",
		"https://www.youtube.com/shorts/dQw4w9WgXcQ":        "dQw4w9WgXcQ",
		"https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0":   "dQw4w9WgXcQ",
		"https://www.youtube.com/live/dQw4w9WgXcQ":          "dQw4w9WgXcQ",
		"www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123456": "dQw4w9WgXcQ",
	}
	for input, want := range cases {
		got, ok := ParseVideoID(input)
		if !ok || got != want {
			t.Fatalf("ParseVideoID(%q) = %q, %v; want %q", input, got, ok, want)
		}
	}
	for _, bad := range []string{"", "hello", "https://example.com/watch?v=x"} {
		if got, ok := ParseVideoID(bad); ok {
			t.Fatalf("ParseVideoID(%q) unexpectedly ok: %q", bad, got)
		}
	}
}

func TestParsePlaylistID(t *testing.T) {
	cases := map[string]string{
		"PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI":                                     "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
		"https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI": "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123456789":          "PLabc123456789",
		"https://music.youtube.com/playlist?list=OLAK5uy_abc":                      "OLAK5uy_abc",
	}
	for input, want := range cases {
		got, ok := ParsePlaylistID(input)
		if !ok || got != want {
			t.Fatalf("ParsePlaylistID(%q) = %q, %v; want %q", input, got, ok, want)
		}
	}
	if got, ok := ParsePlaylistID("dQw4w9WgXcQ"); ok {
		t.Fatalf("video id should not parse as playlist: %q", got)
	}
}

func TestScanPageFindsLockupsAndToken(t *testing.T) {
	document := `{"contents":{"itemSectionRenderer":{"contents":[
		{"lockupViewModel":{"contentId":"fOT0BUpITw8","metadata":{"lockupMetadataViewModel":{
			"title":{"content":"Track One"},
			"metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"Channel One"}}]}]}}
		}}}},
		{"playlistVideoRenderer":{"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Track Two"}]},"shortBylineText":{"runs":[{"text":"Channel Two"}]}}},
		{"continuationItemViewModel":{"continuationCommand":{"innertubeCommand":{"continuationCommand":{"token":"TOKEN123"}}}}}
	]}}}`
	items, tokens := scanPage(`var ytInitialData = ` + document + `;</script>`)
	if len(items) != 2 {
		t.Fatalf("want 2 items, got %d: %+v", len(items), items)
	}
	if items[0].VideoID != "fOT0BUpITw8" || items[0].Title != "Track One" || items[0].AuthorName != "Channel One" {
		t.Fatalf("bad first item: %+v", items[0])
	}
	if items[1].VideoID != "dQw4w9WgXcQ" || items[1].Title != "Track Two" || items[1].AuthorName != "Channel Two" {
		t.Fatalf("bad second item: %+v", items[1])
	}
	if len(tokens) != 1 || tokens[0] != "TOKEN123" {
		t.Fatalf("bad tokens: %+v", tokens)
	}
}

func TestAppendUniqueDedupes(t *testing.T) {
	base := []Item{{VideoID: "a"}, {VideoID: "b"}}
	got := appendUnique(base, []Item{{VideoID: "b"}, {VideoID: "c"}, {VideoID: "a"}})
	if len(got) != 3 || got[2].VideoID != "c" {
		t.Fatalf("bad dedupe: %+v", got)
	}
}