package main

import (
	"context"
	"errors"

	"djx/internal/bridge"
)

// startBridge brings up the loopback deck origin used by both player frames.
func (a *App) startBridge() error {
	server, err := bridge.Start(a.tiktok.Handler())
	if err != nil {
		return err
	}
	a.bridge = server
	return nil
}

// DeckURLs hands the frontend the two loopback page URLs.
func (a *App) DeckURLs() map[string]string {
	return map[string]string{
		"A": a.bridge.DeckURL("A"),
		"B": a.bridge.DeckURL("B"),
	}
}

// stopBridge closes the loopback listener on shutdown.
func (a *App) stopBridge(ctx context.Context) {
	if a.bridge == nil {
		return
	}
	_ = a.bridge.Stop(ctx)
}

// ErrBridge is returned when the loopback origin is missing.
var ErrBridge = errors.New("deck bridge is not running")