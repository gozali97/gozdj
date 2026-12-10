package eq

import (
	"context"
	_ "embed"
	"sync"
)

// WebScript is injected into every document of the webview. In each player frame
// (the YouTube embed and the deck page that plays TikTok files) it routes the
// <video> through a Web Audio graph that mirrors the PipeWire filter-chain, and
// sends spectrum bars up to the app page. In the app page it relays Params down
// to the player frames and turns their bars into "gozdsp:spectrum" DOM events.
//
//go:embed web.js
var WebScript string

// Params is everything the in-page audio graph needs. It is always sent whole.
type Params struct {
	Preamp float64   `json:"preamp"`
	Gains  []float64 `json:"gains"`
	FX     FXState   `json:"fx"`
}

// WebEngine keeps the current Params and announces every change through Emit.
// The audio itself is processed by WebScript, so there is no process to manage.
type WebEngine struct {
	// Emit receives each new Params. It may be nil until the UI is up.
	Emit func(Params)

	mu     sync.Mutex
	params Params
}

func (w *WebEngine) Start(_ string, preamp float64, gains [NumBands]float64, _ func(error)) error {
	return w.SetGains(preamp, gains)
}

func (w *WebEngine) SetGains(preamp float64, gains [NumBands]float64) error {
	w.update(func(p *Params) {
		p.Preamp = preamp
		p.Gains = append([]float64(nil), gains[:]...)
	})
	return nil
}

func (w *WebEngine) SetFX(state FXState) error {
	w.update(func(p *Params) { p.FX = state.Sanitized() })
	return nil
}

func (w *WebEngine) Watch(context.Context) {}

func (w *WebEngine) Stop() {}

// Params returns a copy of the current settings.
func (w *WebEngine) Params() Params {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.snapshot()
}

func (w *WebEngine) snapshot() Params {
	gains := w.params.Gains
	if gains == nil {
		gains = make([]float64, NumBands)
	}
	return Params{
		Preamp: w.params.Preamp,
		Gains:  append([]float64(nil), gains...),
		FX:     w.params.FX.Sanitized(),
	}
}

func (w *WebEngine) update(change func(*Params)) {
	w.mu.Lock()
	change(&w.params)
	p, emit := w.snapshot(), w.Emit
	w.mu.Unlock()
	if emit != nil {
		emit(p)
	}
}
