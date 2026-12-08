package eq

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"unicode/utf8"
)

type Preset struct {
	Preamp float64           `json:"preamp"`
	Gains  [NumBands]float64 `json:"gains"`
}

var BuiltinNames = []string{"Flat", "Bass Boost", "Treble Boost", "Vocal", "Rock", "Pop", "Jazz", "Classical"}

// Preamp is minus the largest boost so a full-scale signal cannot clip.
var builtins = map[string]Preset{
	"Flat":         {},
	"Bass Boost":   {-6, [NumBands]float64{6, 5, 4, 2, 0, 0, 0, 0, 0, 0}},
	"Treble Boost": {-6, [NumBands]float64{0, 0, 0, 0, 0, 1, 2, 4, 5, 6}},
	"Vocal":        {-4, [NumBands]float64{-2, -2, -1, 1, 3, 4, 3, 1, 0, -1}},
	"Rock":         {-5, [NumBands]float64{5, 4, 2, 0, -1, -1, 1, 3, 4, 5}},
	"Pop":          {-4, [NumBands]float64{-1, 0, 2, 3, 4, 3, 1, 0, -1, -1}},
	"Jazz":         {-3, [NumBands]float64{3, 2, 1, 2, -1, -1, 0, 1, 2, 3}},
	"Classical":    {-4, [NumBands]float64{4, 3, 2, 1, 0, 0, 0, 1, 2, 3}},
}

var Models = []string{"bars", "mirror", "led", "line", "circular", "pulse"}

type Settings struct {
	Enabled     bool              `json:"enabled"`
	Preset      string            `json:"preset"` // "" means the sliders were edited by hand
	Current     Preset            `json:"current"`
	Model       string            `json:"model"`
	UserPresets map[string]Preset `json:"userPresets"`
	FX          FXState           `json:"fx"`
}

func DefaultSettings() Settings {
	return Settings{Enabled: true, Preset: "Flat", Model: "bars", UserPresets: map[string]Preset{}, FX: FXState{}.Sanitized()}
}

func ValidGain(db float64) bool { return db >= -MaxGain && db <= MaxGain }

func clampPreset(p Preset) Preset {
	p.Preamp = min(MaxGain, max(-MaxGain, p.Preamp))
	for i, g := range p.Gains {
		p.Gains[i] = min(MaxGain, max(-MaxGain, g))
	}
	return p
}

func LoadSettings(path string) Settings {
	s := DefaultSettings()
	data, err := os.ReadFile(path)
	if err != nil {
		return s
	}
	if json.Unmarshal(data, &s) != nil {
		os.Rename(path, path+".bad") // keep the unreadable file: it may hold the user's presets
		return DefaultSettings()
	}
	if s.UserPresets == nil {
		s.UserPresets = map[string]Preset{}
	}
	s.Current = clampPreset(s.Current)
	for name, p := range s.UserPresets {
		s.UserPresets[name] = clampPreset(p)
	}
	// Knob positions are remembered, but every effect starts switched off.
	s.FX = s.FX.Sanitized()
	for id, unit := range s.FX {
		unit.On = false
		s.FX[id] = unit
	}
	if !slices.Contains(Models, s.Model) {
		s.Model = "bars"
	}
	if _, ok := s.lookup(s.Preset); !ok {
		s.Preset = ""
	}
	return s
}

func (s *Settings) Save(path string) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *Settings) lookup(name string) (Preset, bool) {
	if p, ok := builtins[name]; ok {
		return p, true
	}
	p, ok := s.UserPresets[name]
	return p, ok
}

func (s *Settings) Apply(name string) error {
	p, ok := s.lookup(name)
	if !ok {
		return fmt.Errorf("preset %q tidak ada", name)
	}
	s.Current, s.Preset = p, name
	return nil
}

func userPresetName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 40 {
		return "", errors.New("nama preset harus 1 sampai 40 karakter")
	}
	if _, ok := builtins[name]; ok {
		return "", fmt.Errorf("%q adalah preset bawaan dan tidak bisa diubah", name)
	}
	return name, nil
}

func (s *Settings) SavePreset(name string) error {
	name, err := userPresetName(name)
	if err != nil {
		return err
	}
	s.UserPresets[name] = s.Current
	s.Preset = name
	return nil
}

func (s *Settings) RenamePreset(oldName, newName string) error {
	p, ok := s.UserPresets[oldName]
	if !ok {
		return fmt.Errorf("preset pengguna %q tidak ada", oldName)
	}
	newName, err := userPresetName(newName)
	if err != nil {
		return err
	}
	if _, exists := s.UserPresets[newName]; exists && newName != oldName {
		return fmt.Errorf("preset %q sudah ada", newName)
	}
	delete(s.UserPresets, oldName)
	s.UserPresets[newName] = p
	if s.Preset == oldName {
		s.Preset = newName
	}
	return nil
}

func (s *Settings) DeletePreset(name string) error {
	if _, ok := s.UserPresets[name]; !ok {
		return fmt.Errorf("preset pengguna %q tidak ada", name)
	}
	delete(s.UserPresets, name)
	if s.Preset == name {
		s.Preset = ""
	}
	return nil
}
