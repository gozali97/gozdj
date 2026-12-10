package eq

import (
	"strings"
	"testing"
)

func TestWebEngineEmitsCopies(t *testing.T) {
	var got []Params
	w := &WebEngine{Emit: func(p Params) { got = append(got, p) }}
	var gains [NumBands]float64
	gains[3] = 6
	if err := w.Start("", -2, gains, nil); err != nil {
		t.Fatal(err)
	}
	fx := FXState{}.Sanitized()
	fx["echo"] = FXUnit{On: true, Params: map[string]float64{"time": 9999}}
	if err := w.SetFX(fx); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("want 2 emits, got %d", len(got))
	}
	last := got[1]
	if last.Preamp != -2 || len(last.Gains) != NumBands || last.Gains[3] != 6 {
		t.Errorf("gains not carried: %+v", last)
	}
	if e := last.FX["echo"]; !e.On || e.Params["time"] != 750 || e.Params["mix"] != 50 {
		t.Errorf("fx not sanitized: %+v", e)
	}
	// Changing what was emitted must not reach the engine.
	last.Gains[3] = 0
	last.FX["echo"].Params["time"] = 1
	if p := w.Params(); p.Gains[3] != 6 || p.FX["echo"].Params["time"] != 750 {
		t.Errorf("engine state shared with emitted copy: %+v", p)
	}
}

func TestWebEngineZeroValue(t *testing.T) {
	p := (&WebEngine{}).Params()
	if len(p.Gains) != NumBands || len(p.FX) != len(FXDefs) {
		t.Errorf("zero engine should still give a complete flat setting: %+v", p)
	}
}

func TestWebScriptEmbedded(t *testing.T) {
	for _, want := range []string{"__gozdsp", "createMediaElementSource", "gozdsp:spectrum", "dsp:params"} {
		if !strings.Contains(WebScript, want) {
			t.Errorf("web.js lacks %q", want)
		}
	}
}
