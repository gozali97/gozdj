package bridge

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestBridgeServesDeckPages(t *testing.T) {
	server, err := Start(nil)
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = server.Stop(ctx)
	}()

	if !strings.HasPrefix(server.BaseURL(), "http://127.0.0.1:") {
		t.Fatalf("unexpected base url %q", server.BaseURL())
	}

	client := &http.Client{Timeout: 3 * time.Second}
	for _, slot := range []string{"A", "B"} {
		target := server.DeckURL(slot)
		resp, err := client.Get(target)
		if err != nil {
			t.Fatalf("get %s: %v", target, err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("%s: status %d", target, resp.StatusCode)
		}
		if !strings.Contains(string(body), "iframe_api") {
			t.Fatalf("%s: deck page missing player api", target)
		}
		if got := resp.Header.Get("Referrer-Policy"); got == "" {
			t.Fatalf("%s: missing referrer policy", target)
		}
	}

	resp, err := client.Get(server.BaseURL() + "/deck/C")
	if err != nil {
		t.Fatalf("get bad slot: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("bad slot returned %d", resp.StatusCode)
	}

	resp, err = client.Get(server.BaseURL() + "/healthz")
	if err != nil {
		t.Fatalf("healthz: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("healthz status %d", resp.StatusCode)
	}
}

func TestDeckURLDefaultsToA(t *testing.T) {
	server := &Server{base: "http://127.0.0.1:1"}
	if got := server.DeckURL("z"); got != "http://127.0.0.1:1/deck/A" {
		t.Fatalf("got %q", got)
	}
	if got := server.DeckURL("b"); got != "http://127.0.0.1:1/deck/B" {
		t.Fatalf("got %q", got)
	}
}
