package eq

import "context"

// Backend runs the equalizer and effects. Engine hosts them in PipeWire (Linux);
// WebEngine hands them to a Web Audio graph inside the webview (Windows).
type Backend interface {
	// Start brings the backend up. onExit runs if it later stops on its own.
	Start(confPath string, preamp float64, gains [NumBands]float64, onExit func(error)) error
	SetGains(preamp float64, gains [NumBands]float64) error
	SetFX(state FXState) error
	// Watch does background upkeep until ctx ends.
	Watch(ctx context.Context)
	Stop()
}

var (
	_ Backend = (*Engine)(nil)
	_ Backend = (*WebEngine)(nil)
)
