package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sort"

	"djx/internal/eq"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// EQState is everything the UI needs to draw the visualizer and equalizer panel.
type EQState struct {
	Error   string    `json:"error"`
	Enabled bool      `json:"enabled"`
	Preset  string    `json:"preset"`
	Preamp  float64   `json:"preamp"`
	Gains   []float64 `json:"gains"`
	Freqs   []float64 `json:"freqs"`
	Builtin []string  `json:"builtin"`
	User    []string  `json:"user"`
	Model   string    `json:"model"`
	Models  []string  `json:"models"`
}

// startAudio brings up the equalizer sink. It must run before the webview starts,
// so that the web process inherits PULSE_SINK and plays into the equalizer.
// A failure is not fatal: the app then plays straight to the default device.
func (a *App) startAudio() {
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	a.eqSettings = eq.DefaultSettings()

	base, err := os.UserConfigDir()
	if err == nil {
		a.eqDir = filepath.Join(base, "gozStudio")
		err = os.MkdirAll(a.eqDir, 0o755)
	}
	if err != nil {
		a.eqErr = "folder konfigurasi tidak bisa dibuat: " + err.Error()
		return
	}
	a.eqSettings = eq.LoadSettings(a.eqStatePath())

	preamp, gains := a.eqEffective()
	err = a.eq.Start(filepath.Join(a.eqDir, "eq.conf"), preamp, gains, func(err error) {
		a.eqMu.Lock()
		a.eqErr = err.Error()
		a.eqMu.Unlock()
		if a.ctx != nil {
			runtime.EventsEmit(a.ctx, "eq:changed")
		}
	})
	if err != nil {
		a.eqErr = err.Error()
		return
	}
	if err := a.eq.SetFX(a.eqSettings.FX); err != nil {
		a.eqErr = err.Error()
	}
	if eq.Supported {
		os.Setenv("PULSE_SINK", eq.SinkName)
	}
}

// startWebAudio puts the Web Audio equalizer into the webview, where there is no PipeWire.
func (a *App) startWebAudio(ctx context.Context) {
	if a.web == nil {
		return
	}
	a.web.Emit = func(p eq.Params) { runtime.EventsEmit(ctx, "dsp:params", p) }
	if err := injectFrameScript(ctx, eq.WebScript); err != nil {
		a.eqMu.Lock()
		a.eqErr = "equalizer tidak bisa dipasang ke webview: " + err.Error()
		a.eqMu.Unlock()
		runtime.EventsEmit(ctx, "eq:changed")
	}
}

// DSPParams gives the in-webview equalizer its current settings when a page loads.
func (a *App) DSPParams() eq.Params {
	if a.web == nil {
		return eq.Params{}
	}
	return a.web.Params()
}

// runAudio starts the background workers that need the Wails context.
func (a *App) runAudio(ctx context.Context) {
	bg, cancel := context.WithCancel(ctx)
	a.eqCancel = cancel
	go a.eq.Watch(bg)
	go eq.RunSpectrum(bg,
		func() bool { return runtime.WindowIsMinimised(ctx) },
		func(bars []float64) { runtime.EventsEmit(ctx, "spectrum", bars) })
}

func (a *App) stopAudio() {
	a.eqStop.Do(func() {
		if a.eqCancel != nil {
			a.eqCancel()
		}
		a.eqMu.Lock()
		if a.eqDir != "" {
			a.eqSettings.Save(a.eqStatePath())
		}
		a.eqMu.Unlock()
		a.eq.Stop()
	})
}

func (a *App) eqStatePath() string { return filepath.Join(a.eqDir, "eq.json") }

// eqEffective is what the filters should apply: the current curve, or flat when bypassed.
func (a *App) eqEffective() (float64, [eq.NumBands]float64) {
	if !a.eqSettings.Enabled {
		return 0, [eq.NumBands]float64{}
	}
	return a.eqSettings.Current.Preamp, a.eqSettings.Current.Gains
}

func (a *App) eqState() EQState {
	user := make([]string, 0, len(a.eqSettings.UserPresets))
	for name := range a.eqSettings.UserPresets {
		user = append(user, name)
	}
	sort.Strings(user)
	return EQState{
		Error:   a.eqErr,
		Enabled: a.eqSettings.Enabled,
		Preset:  a.eqSettings.Preset,
		Preamp:  a.eqSettings.Current.Preamp,
		Gains:   a.eqSettings.Current.Gains[:],
		Freqs:   eq.BandFreqs[:],
		Builtin: eq.BuiltinNames,
		User:    user,
		Model:   a.eqSettings.Model,
		Models:  eq.Models,
	}
}

// eqChange applies a settings mutation, persists it and updates the filters.
func (a *App) eqChange(mutate func(*eq.Settings) error) (EQState, error) {
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	if err := mutate(&a.eqSettings); err != nil {
		return a.eqState(), err
	}
	var saveErr error
	if a.eqDir != "" {
		saveErr = a.eqSettings.Save(a.eqStatePath())
	}
	err := errors.Join(saveErr, a.eq.SetGains(a.eqEffective()))
	return a.eqState(), err
}

// GetEQState returns the equalizer and visualizer settings.
func (a *App) GetEQState() EQState {
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	return a.eqState()
}

// SetBandGain and SetPreamp run on every slider move, so they are only persisted at exit.
func (a *App) SetBandGain(band int, db float64) error {
	if band < 0 || band >= eq.NumBands || !eq.ValidGain(db) {
		return errors.New("band atau gain di luar rentang")
	}
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	a.eqSettings.Current.Gains[band] = db
	a.eqSettings.Preset = ""
	return a.eq.SetGains(a.eqEffective())
}

func (a *App) SetPreamp(db float64) error {
	if !eq.ValidGain(db) {
		return errors.New("preamp di luar rentang")
	}
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	a.eqSettings.Current.Preamp = db
	a.eqSettings.Preset = ""
	return a.eq.SetGains(a.eqEffective())
}

func (a *App) SetEQEnabled(on bool) (EQState, error) {
	return a.eqChange(func(s *eq.Settings) error { s.Enabled = on; return nil })
}

func (a *App) SetVisualizerModel(model string) (EQState, error) {
	return a.eqChange(func(s *eq.Settings) error {
		if !slices.Contains(eq.Models, model) {
			return errors.New("model visualizer tidak dikenal")
		}
		s.Model = model
		return nil
	})
}

func (a *App) ApplyPreset(name string) (EQState, error) {
	return a.eqChange(func(s *eq.Settings) error { return s.Apply(name) })
}

func (a *App) SavePreset(name string) (EQState, error) {
	return a.eqChange(func(s *eq.Settings) error { return s.SavePreset(name) })
}

func (a *App) RenamePreset(oldName, newName string) (EQState, error) {
	return a.eqChange(func(s *eq.Settings) error { return s.RenamePreset(oldName, newName) })
}

func (a *App) DeletePreset(name string) (EQState, error) {
	return a.eqChange(func(s *eq.Settings) error { return s.DeletePreset(name) })
}

// FXView is what the effects unit needs: the effect list and the state of each one.
type FXView struct {
	Error string     `json:"error"`
	Defs  []eq.FXDef `json:"defs"`
	Units eq.FXState `json:"units"`
}

func (a *App) fxView() FXView {
	return FXView{Error: a.eqErr, Defs: eq.FXDefs, Units: a.eqSettings.FX}
}

// GetFXState returns the effects and their settings.
func (a *App) GetFXState() FXView {
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	return a.fxView()
}

// SetFX switches one effect on or off and sets its knobs. It runs on every knob move, so it is only persisted at exit.
func (a *App) SetFX(id string, on bool, params map[string]float64) (FXView, error) {
	a.eqMu.Lock()
	defer a.eqMu.Unlock()
	if _, ok := a.eqSettings.FX[id]; !ok {
		return a.fxView(), errors.New("efek tidak dikenal: " + id)
	}
	a.eqSettings.FX[id] = eq.FXUnit{On: on, Params: params}
	a.eqSettings.FX = a.eqSettings.FX.Sanitized()
	return a.fxView(), a.eq.SetFX(a.eqSettings.FX)
}
