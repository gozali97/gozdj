package eq

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBuiltinPresetsCannotClip(t *testing.T) {
	if len(builtins) != len(BuiltinNames) {
		t.Fatalf("BuiltinNames and builtins disagree")
	}
	for _, name := range BuiltinNames {
		p, ok := builtins[name]
		if !ok {
			t.Fatalf("builtin %q has no values", name)
		}
		for _, g := range p.Gains {
			if !ValidGain(g) || p.Preamp+g > 0 {
				t.Errorf("%s: gain %v with preamp %v can clip or is out of range", name, g, p.Preamp)
			}
		}
	}
}

func TestUserPresetLifecycle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	s := DefaultSettings()
	s.Current.Gains[2] = 5

	if err := s.SavePreset("  Mine  "); err != nil || s.Preset != "Mine" {
		t.Fatalf("savePreset: %v, preset %q", err, s.Preset)
	}
	if s.SavePreset("Flat") == nil || s.SavePreset("   ") == nil {
		t.Error("builtin and empty names must be rejected")
	}
	if err := s.RenamePreset("Mine", "Car"); err != nil || s.Preset != "Car" {
		t.Fatalf("renamePreset: %v, preset %q", err, s.Preset)
	}
	if s.RenamePreset("Rock", "X") == nil || s.DeletePreset("Rock") == nil {
		t.Error("builtin presets must not be renamed or deleted")
	}
	if err := s.Apply("Rock"); err != nil || s.Current != builtins["Rock"] {
		t.Fatalf("apply builtin: %v", err)
	}
	if err := s.Save(path); err != nil {
		t.Fatal(err)
	}

	loaded := LoadSettings(path)
	if loaded.UserPresets["Car"].Gains[2] != 5 || loaded.Preset != "Rock" {
		t.Errorf("round trip lost data: %+v", loaded)
	}
	if err := loaded.DeletePreset("Car"); err != nil || len(loaded.UserPresets) != 0 {
		t.Errorf("deletePreset: %v", err)
	}
}

func TestLoadSettingsSanitizes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	os.WriteFile(path, []byte(`{"enabled":true,"preset":"Gone","model":"nope","current":{"preamp":99,"gains":[-50]}}`), 0o600)
	s := LoadSettings(path)
	if s.Current.Preamp != MaxGain || s.Current.Gains[0] != -MaxGain || s.Model != "bars" || s.Preset != "" || s.UserPresets == nil {
		t.Errorf("not sanitized: %+v", s)
	}

	os.WriteFile(path, []byte(`{broken`), 0o600)
	if s := LoadSettings(path); s.Preset != "Flat" {
		t.Errorf("corrupt file should give defaults, got %+v", s)
	}
	if _, err := os.Stat(path + ".bad"); err != nil {
		t.Error("corrupt file should be kept as .bad")
	}
}

func TestEffectsStartOffButKeepKnobs(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	s := DefaultSettings()
	s.FX["echo"] = FXUnit{On: true, Params: map[string]float64{"time": 200, "feedback": 999}}
	if err := s.Save(path); err != nil {
		t.Fatal(err)
	}
	echo := LoadSettings(path).FX["echo"]
	if echo.On || echo.Params["time"] != 200 || echo.Params["feedback"] != 90 || echo.Params["mix"] != 50 {
		t.Errorf("echo should be off with time kept, feedback clamped and mix defaulted: %+v", echo)
	}
	if len(LoadSettings(filepath.Join(t.TempDir(), "none.json")).FX) != len(FXDefs) {
		t.Error("a fresh install should list every effect")
	}
}

func TestEffectsOffAreNeutral(t *testing.T) {
	want := map[string]float64{"fx_lp:Freq": 20000, "fx_hp:Freq": 10, "fx_tr_depth:Mult": 0, "fx_tr_depth:Add": 1,
		"fx_out:Gain 2": 0, "fx_out:Gain 3": 0, "fx_out:Gain 4": 0}
	for _, c := range fxControls(FXState{}) {
		if v, ok := want[c.Name]; ok && v != c.Value {
			t.Errorf("%s = %v with every effect off, want %v", c.Name, c.Value, v)
		}
		delete(want, c.Name)
	}
	if len(want) != 0 {
		t.Errorf("controls never set: %v", want)
	}
}
