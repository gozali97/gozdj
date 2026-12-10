// Package bridge serves the YouTube deck page on a real loopback origin.
//
// The embedded player refuses to run inside a custom scheme page, so each deck
// is mounted on http://127.0.0.1:<port>/deck/<slot> and spoken to over
// postMessage. One listener, one static route, nothing else.
package bridge

import (
	_ "embed"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

//go:embed bridge.html
var deckPage []byte

// Server owns the loopback listener.
type Server struct {
	listener net.Listener
	server   *http.Server
	once     sync.Once
	base     string
}

// Start binds to a free loopback port and returns the server.
// media, when not nil, answers everything under /media/ on the same origin as the deck page.
func Start(media http.Handler) (*Server, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("loopback listen: %w", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/deck/", serveDeck)
	if media != nil {
		mux.Handle("/media/", media)
	}
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})

	server := &http.Server{
		Handler:           withHeaders(mux),
		ReadHeaderTimeout: 5 * time.Second,
	}

	out := &Server{
		listener: listener,
		server:   server,
		base:     "http://" + listener.Addr().String(),
	}

	go func() {
		_ = server.Serve(listener)
	}()

	out.once.Do(func() {})
	return out, nil
}

// BaseURL is the loopback origin, e.g. http://127.0.0.1:41234.
func (s *Server) BaseURL() string {
	if s == nil {
		return ""
	}
	return s.base
}

// DeckURL builds the page URL for a deck slot.
func (s *Server) DeckURL(slot string) string {
	if s == nil {
		return ""
	}
	clean := "A"
	if strings.EqualFold(strings.TrimSpace(slot), "B") {
		clean = "B"
	}
	return s.base + "/deck/" + clean
}

// Stop closes the listener.
func (s *Server) Stop(ctx context.Context) error {
	if s == nil || s.server == nil {
		return nil
	}
	return s.server.Shutdown(ctx)
}

// ErrNoServer is returned when the bridge failed to start.
var ErrNoServer = errors.New("deck bridge is not running")

func serveDeck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	slot := strings.TrimPrefix(r.URL.Path, "/deck/")
	slot = strings.TrimSuffix(slot, "/")
	if slot != "A" && slot != "B" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	_, _ = w.Write(deckPage)
}

func withHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// The player needs a real referrer so YouTube does not reject the frame.
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Permissions-Policy", "autoplay=*, encrypted-media=*")
		next.ServeHTTP(w, r)
	})
}