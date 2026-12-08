package eq

import (
	"encoding/binary"
	"fmt"
	"math"
	"math/rand"
	"os"
	"strings"
)

// The effects run in the same PipeWire filter-chain as the equalizer, after it:
//
//	EQ -> filter (LP, HP) -> trans gate -+-> dry ---------------------> out
//	                                     +-> echo (4 taps, darkened) -> out
//	                                     +-> reverb (convolver) ------> out
//	                                     +-> flanger (8 comb taps) ---> out
//
// The graph has no feedback paths (filter-chain forbids loops) and delay times
// cannot be modulated at audio rate, so echo repeats are separate taps and the
// flanger crossfades between fixed comb delays as an LFO passes each tap's position.

// FXParam describes one knob of an effect.
type FXParam struct {
	Name    string  `json:"name"`
	Label   string  `json:"label"`
	Min     float64 `json:"min"`
	Max     float64 `json:"max"`
	Step    float64 `json:"step"`
	Default float64 `json:"default"`
}

// FXDef describes one effect for the UI.
type FXDef struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Params      []FXParam `json:"params"`
}

// FXDefs lists the effects in display order.
var FXDefs = []FXDef{
	{"filter", "Filter", "Sweep left for a low-pass (muffles the highs), right for a high-pass (removes the bass)", []FXParam{
		{"sweep", "LPF ◄ sweep ► HPF", -1, 1, 0.01, 0},
		{"resonance", "Resonance", 0.7, 8, 0.1, 2},
	}},
	{"echo", "Echo", "Repeats that fade out and get darker, like a dub tape echo", []FXParam{
		{"time", "Time (ms)", 60, 750, 5, 375},
		{"feedback", "Feedback (%)", 0, 90, 1, 55},
		{"mix", "Mix (%)", 0, 100, 1, 50},
	}},
	{"reverb", "Reverb", "Large hall tail, for breakdowns and transitions", []FXParam{
		{"mix", "Mix (%)", 0, 100, 1, 40},
	}},
	{"flanger", "Flanger", "Jet-style sweeping comb filter", []FXParam{
		{"speed", "Speed (Hz)", 0.05, 2, 0.05, 0.25},
		{"depth", "Depth (%)", 0, 100, 1, 80},
	}},
	{"trans", "Trans", "Rhythmic gate that chops the sound on and off", []FXParam{
		{"rate", "Rate (Hz)", 1, 16, 0.5, 4},
		{"depth", "Depth (%)", 0, 100, 1, 100},
	}},
}

// FXUnit is the state of one effect.
type FXUnit struct {
	On     bool               `json:"on"`
	Params map[string]float64 `json:"params"`
}

// FXState holds every effect by id.
type FXState map[string]FXUnit

// Sanitized returns a complete state: every effect and parameter present and in range.
func (s FXState) Sanitized() FXState {
	out := FXState{}
	for _, def := range FXDefs {
		unit := FXUnit{On: s[def.ID].On, Params: map[string]float64{}}
		for _, p := range def.Params {
			v, ok := s[def.ID].Params[p.Name]
			if !ok || math.IsNaN(v) {
				v = p.Default
			}
			unit.Params[p.Name] = min(p.Max, max(p.Min, v))
		}
		out[def.ID] = unit
	}
	return out
}

// Control is one filter-chain control value, named "node:Port".
type Control struct {
	Name  string
	Value float64
}

const (
	echoTaps    = 4
	flangerTaps = 8
)

// flangerDelay spaces the comb taps geometrically from 0.25 ms to 4 ms.
func flangerDelay(k int) float64 {
	return 0.00025 * math.Pow(16, float64(k)/(flangerTaps-1))
}

// fxControls turns the effect state into filter-chain control values. An effect that is off gets neutral values.
func fxControls(state FXState) []Control {
	s := state.Sanitized()
	var c []Control
	set := func(name string, v float64) { c = append(c, Control{name, v}) }

	// Filter: one knob, low-pass to the left and high-pass to the right.
	lp, hp, lpQ, hpQ := 20000.0, 10.0, 0.707, 0.707
	if f := s["filter"]; f.On {
		sweep, q := f.Params["sweep"], f.Params["resonance"]
		if sweep < -0.02 {
			lp, lpQ = 20000*math.Pow(100.0/20000, -sweep), q
		} else if sweep > 0.02 {
			hp, hpQ = 20*math.Pow(8000.0/20, sweep), q
		}
	}
	set("fx_lp:Freq", lp)
	set("fx_lp:Q", lpQ)
	set("fx_hp:Freq", hp)
	set("fx_hp:Q", hpQ)

	// Trans: the gate is 1 - depth + depth * clamp(3*sin + 0.5).
	depth := 0.0
	if t := s["trans"]; t.On {
		depth = t.Params["depth"] / 100
	}
	set("fx_tr_lfo:Freq", s["trans"].Params["rate"])
	set("fx_tr_depth:Mult", depth)
	set("fx_tr_depth:Add", 1-depth)

	// Echo: tap k is delayed k*time and scaled by feedback^(k-1).
	e := s["echo"]
	wet := 0.0
	if e.On {
		wet = e.Params["mix"] / 100
	}
	for k := 1; k <= echoTaps; k++ {
		set(fmt.Sprintf("fx_echo_%d:Delay (s)", k), e.Params["time"]/1000)
		set(fmt.Sprintf("fx_echo_mix:Gain %d", k), math.Pow(e.Params["feedback"]/100, float64(k-1)))
	}
	set("fx_out:Gain 2", wet)

	wet = 0
	if r := s["reverb"]; r.On {
		wet = r.Params["mix"] / 100
	}
	set("fx_out:Gain 3", wet)

	wet = 0
	if f := s["flanger"]; f.On {
		wet = f.Params["depth"] / 100
	}
	set("fx_fl_lfo:Freq", s["flanger"].Params["speed"])
	set("fx_out:Gain 4", wet)
	return c
}

// fxGraph returns the filter-chain nodes and links of the effect section, fed by node `in`, and its output node.
func fxGraph(in, reverbIR string) (nodes, links []string, out string) {
	node := func(format string, a ...any) { nodes = append(nodes, fmt.Sprintf(format, a...)) }
	link := func(from, to string) { links = append(links, fmt.Sprintf(`{ output = "%s" input = "%s" }`, from, to)) }

	node(`{ type = builtin name = fx_lp label = bq_lowpass control = { "Freq" = 20000.0 "Q" = 0.707 } }`)
	node(`{ type = builtin name = fx_hp label = bq_highpass control = { "Freq" = 10.0 "Q" = 0.707 } }`)
	link(in+":Out", "fx_lp:In")
	link("fx_lp:Out", "fx_hp:In")

	node(`{ type = builtin name = fx_tr_lfo label = sine control = { "Freq" = 4.0 "Ampl" = 1.0 } }`)
	node(`{ type = builtin name = fx_tr_shape label = linear control = { "Mult" = 3.0 "Add" = 0.5 } }`)
	node(`{ type = builtin name = fx_tr_clamp label = clamp control = { "Min" = 0.0 "Max" = 1.0 } }`)
	node(`{ type = builtin name = fx_tr_depth label = linear control = { "Mult" = 0.0 "Add" = 1.0 } }`)
	node(`{ type = builtin name = fx_tr label = mult }`)
	link("fx_tr_lfo:Out", "fx_tr_shape:In")
	link("fx_tr_shape:Out", "fx_tr_clamp:In")
	link("fx_tr_clamp:Out", "fx_tr_depth:In")
	link("fx_hp:Out", "fx_tr:In 1")
	link("fx_tr_depth:Out", "fx_tr:In 2")
	const main = "fx_tr:Out"

	node(`{ type = builtin name = fx_out label = mixer control = { "Gain 1" = 1.0 "Gain 2" = 0.0 "Gain 3" = 0.0 "Gain 4" = 0.0 } }`)
	link(main, "fx_out:In 1")

	node(`{ type = builtin name = fx_echo_mix label = mixer }`)
	node(`{ type = builtin name = fx_echo_tone label = bq_lowpass control = { "Freq" = 3500.0 "Q" = 0.707 } }`)
	prev := main
	for k := 1; k <= echoTaps; k++ {
		node(`{ type = builtin name = fx_echo_%d label = delay config = { "max-delay" = 1.0 } control = { "Delay (s)" = 0.375 } }`, k)
		link(prev, fmt.Sprintf("fx_echo_%d:In", k))
		prev = fmt.Sprintf("fx_echo_%d:Out", k)
		link(prev, fmt.Sprintf("fx_echo_mix:In %d", k))
	}
	link("fx_echo_mix:Out", "fx_echo_tone:In")
	link("fx_echo_tone:Out", "fx_out:In 2")

	node(`{ type = builtin name = fx_reverb label = convolver config = { filename = %q } }`, reverbIR)
	link(main, "fx_reverb:In")
	link("fx_reverb:Out", "fx_out:In 3")

	// One LFO drives all taps. The sine block's Phase control does not shift the phase in PipeWire 1.0,
	// so instead each tap opens while the LFO value passes its own position: the window is
	// clamp(1 - ((lfo - pos) / width)^2)^2. The comb sweeps up and back down with the LFO.
	node(`{ type = builtin name = fx_fl_in label = copy }`)
	node(`{ type = builtin name = fx_fl_lfo label = sine control = { "Freq" = 0.25 "Ampl" = 1.0 } }`)
	link(main, "fx_fl_in:In")
	const width = 2.0 / (flangerTaps - 1)
	var gains strings.Builder
	for k := 0; k < flangerTaps; k++ {
		pos := -1 + width*float64(k)
		node(`{ type = builtin name = fx_fl_%d label = delay config = { "max-delay" = 0.01 } control = { "Delay (s)" = %.6f } }`, k, flangerDelay(k))
		node(`{ type = builtin name = fx_fl_off_%d label = linear control = { "Mult" = 1.0 "Add" = %.5f } }`, k, -pos)
		node(`{ type = builtin name = fx_fl_sq_%d label = mult }`, k)
		node(`{ type = builtin name = fx_fl_inv_%d label = linear control = { "Mult" = %.5f "Add" = 1.0 } }`, k, -1/(width*width))
		node(`{ type = builtin name = fx_fl_gate_%d label = clamp control = { "Min" = 0.0 "Max" = 1.0 } }`, k)
		node(`{ type = builtin name = fx_fl_win_%d label = mult }`, k)
		link("fx_fl_lfo:Out", fmt.Sprintf("fx_fl_off_%d:In", k))
		link(fmt.Sprintf("fx_fl_off_%d:Out", k), fmt.Sprintf("fx_fl_sq_%d:In 1", k))
		link(fmt.Sprintf("fx_fl_off_%d:Out", k), fmt.Sprintf("fx_fl_sq_%d:In 2", k))
		link(fmt.Sprintf("fx_fl_sq_%d:Out", k), fmt.Sprintf("fx_fl_inv_%d:In", k))
		link(fmt.Sprintf("fx_fl_inv_%d:Out", k), fmt.Sprintf("fx_fl_gate_%d:In", k))
		link("fx_fl_in:Out", fmt.Sprintf("fx_fl_%d:In", k))
		link(fmt.Sprintf("fx_fl_%d:Out", k), fmt.Sprintf("fx_fl_win_%d:In 1", k))
		link(fmt.Sprintf("fx_fl_gate_%d:Out", k), fmt.Sprintf("fx_fl_win_%d:In 2", k))
		link(fmt.Sprintf("fx_fl_gate_%d:Out", k), fmt.Sprintf("fx_fl_win_%d:In 3", k))
		link(fmt.Sprintf("fx_fl_win_%d:Out", k), fmt.Sprintf("fx_fl_mix:In %d", k+1))
		fmt.Fprintf(&gains, ` "Gain %d" = 1.0`, k+1)
	}
	node(`{ type = builtin name = fx_fl_mix label = mixer control = {%s } }`, gains.String())
	link("fx_fl_mix:Out", "fx_out:In 4")

	return nodes, links, "fx_out"
}

// writeReverbIR writes the hall impulse response as a mono 32-bit float WAV:
// 25 ms of pre-delay, then noise that decays by 60 dB over about 2.4 s and loses its highs on the way.
func writeReverbIR(path string) error {
	const rate, seconds, preDelay = 48000, 2.4, 0.025
	n := int(rate * seconds)
	samples := make([]float32, n)
	rng := rand.New(rand.NewSource(7)) // fixed seed: the hall sounds the same on every start
	var low, energy float64
	for i := int(preDelay * rate); i < n; i++ {
		t := float64(i) / rate
		// The one-pole low-pass closes as the tail decays, as air absorbs the highs in a real hall.
		a := 0.15 + 0.75*math.Exp(-t*2.5)
		low += a * (rng.Float64()*2 - 1 - low)
		v := low * math.Pow(10, -3*t/seconds)
		samples[i] = float32(v)
		energy += v * v
	}
	// Unit energy keeps the wet signal about as loud as the dry one.
	scale := float32(1 / math.Sqrt(energy))
	for i := range samples {
		samples[i] *= scale
	}
	return writeWAV(path, rate, samples)
}

// writeWAV writes mono 32-bit float samples.
func writeWAV(path string, rate int, samples []float32) error {
	n := len(samples)
	data := make([]byte, 0, 44+4*n)
	le := binary.LittleEndian
	data = append(data, "RIFF"...)
	data = le.AppendUint32(data, uint32(36+4*n))
	data = append(data, "WAVEfmt "...)
	data = le.AppendUint32(data, 16)
	data = le.AppendUint16(data, 3) // IEEE float
	data = le.AppendUint16(data, 1)
	data = le.AppendUint32(data, uint32(rate))
	data = le.AppendUint32(data, uint32(rate*4))
	data = le.AppendUint16(data, 4)
	data = le.AppendUint16(data, 32)
	data = append(data, "data"...)
	data = le.AppendUint32(data, uint32(4*n))
	for _, s := range samples {
		data = le.AppendUint32(data, math.Float32bits(s))
	}
	return os.WriteFile(path, data, 0o600)
}
