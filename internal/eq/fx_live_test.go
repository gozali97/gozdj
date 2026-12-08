package eq

import (
	"bytes"
	"encoding/binary"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const liveRate = 48000

func tone(freq, amp, seconds float64) []float32 {
	out := make([]float32, int(seconds*liveRate))
	for i := range out {
		out[i] = float32(amp * math.Sin(2*math.Pi*freq*float64(i)/liveRate))
	}
	return out
}

// through plays a mono signal into the EQ sink and returns what came out of it, trimmed to start at the first sound.
func through(t *testing.T, monitor string, signal []float32, tail float64) []float32 {
	t.Helper()
	var recorded bytes.Buffer
	rec := exec.Command("parec", "--device="+monitor, "--format=float32le", "--rate=48000", "--channels=1", "--raw", "--latency-msec=20")
	rec.Stdout = &recorded
	if err := rec.Start(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	wav := filepath.Join(t.TempDir(), "signal.wav")
	if err := writeWAV(wav, liveRate, signal); err != nil {
		t.Fatal(err)
	}
	if err := exec.Command("paplay", "--device="+SinkName, "--latency-msec=20", wav).Run(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Duration(tail*float64(time.Second)) + 300*time.Millisecond)
	rec.Process.Kill()
	rec.Wait()
	b := recorded.Bytes()
	out := make([]float32, len(b)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	for i, s := range out {
		if math.Abs(float64(s)) > 0.002 {
			return out[i:]
		}
	}
	return nil
}

// level is the RMS in dBFS of the slice from..to seconds; it reads as -120 past the end.
func level(x []float32, from, to float64) float64 {
	a, b := int(from*liveRate), min(int(to*liveRate), len(x))
	if a >= b {
		return -120
	}
	var sum float64
	for _, s := range x[a:b] {
		sum += float64(s) * float64(s)
	}
	return 20 * math.Log10(math.Sqrt(sum/float64(b-a))+1e-6)
}

// Needs a running PipeWire session: GOZ_LIVE=1 go test ./internal/eq -run LiveFX -v
// Everything plays into a silent null sink, so nothing is heard.
func TestLiveFX(t *testing.T) {
	if os.Getenv("GOZ_LIVE") == "" {
		t.Skip("set GOZ_LIVE=1 to test against the real audio server")
	}
	module, err := run("pactl", "load-module", "module-null-sink", "sink_name=goz_fx_test")
	if err != nil {
		t.Fatal(err)
	}
	defer run("pactl", "unload-module", strings.TrimSpace(module))

	e := Engine{Target: "goz_fx_test"}
	if err := e.Start(filepath.Join(t.TempDir(), "eq.conf"), 0, [NumBands]float64{}, nil); err != nil {
		t.Fatal(err)
	}
	defer e.Stop()
	const monitor = "goz_fx_test.monitor"

	apply := func(id string, params map[string]float64) {
		t.Helper()
		state := FXState{}
		if id != "" {
			state[id] = FXUnit{On: true, Params: params}
		}
		if err := e.SetFX(state); err != nil {
			t.Fatal(err)
		}
		time.Sleep(200 * time.Millisecond)
	}
	burst := append(tone(500, 0.25, 0.1), make([]float32, liveRate/100)...)
	const full = -15.05 // RMS of a 0.25 sine

	t.Run("bypass", func(t *testing.T) {
		apply("", nil)
		out := through(t, monitor, tone(1000, 0.25, 1), 0.2)
		if got := level(out, 0.2, 0.8); math.Abs(got-full) > 1 {
			t.Errorf("effects off should pass the signal unchanged: %.1f dB, want %.1f", got, full)
		}
		if got := level(through(t, monitor, burst, 1), 0.3, 1); got > -70 {
			t.Errorf("effects off should leave no tail: %.1f dB", got)
		}
	})

	t.Run("filter", func(t *testing.T) {
		apply("filter", map[string]float64{"sweep": -1, "resonance": 0.7})
		if got := level(through(t, monitor, tone(4000, 0.25, 1), 0.2), 0.2, 0.8); got > full-40 {
			t.Errorf("low-pass at 100 Hz should remove 4 kHz: %.1f dB", got)
		}
		if got := level(through(t, monitor, tone(60, 0.25, 1), 0.2), 0.2, 0.8); math.Abs(got-full) > 3 {
			t.Errorf("low-pass at 100 Hz should keep 60 Hz: %.1f dB", got)
		}
		apply("filter", map[string]float64{"sweep": 1, "resonance": 0.7})
		if got := level(through(t, monitor, tone(200, 0.25, 1), 0.2), 0.2, 0.8); got > full-40 {
			t.Errorf("high-pass at 8 kHz should remove 200 Hz: %.1f dB", got)
		}
	})

	t.Run("echo", func(t *testing.T) {
		apply("echo", map[string]float64{"time": 250, "feedback": 50, "mix": 100})
		out := through(t, monitor, burst, 1.5)
		first, second, gap := level(out, 0.26, 0.34), level(out, 0.51, 0.59), level(out, 0.13, 0.22)
		t.Logf("dry %.1f, repeat 1 %.1f, repeat 2 %.1f, between %.1f dB", level(out, 0.01, 0.09), first, second, gap)
		if math.Abs(first-full) > 3 || math.Abs(first-second-6) > 2 || gap > -50 {
			t.Error("echo should repeat the burst every 250 ms, 6 dB quieter each time")
		}
	})

	t.Run("reverb", func(t *testing.T) {
		apply("reverb", map[string]float64{"mix": 100})
		out := through(t, monitor, burst, 3)
		early, late, end := level(out, 0.2, 0.5), level(out, 1.0, 1.4), level(out, 2.7, 3.0)
		t.Logf("tail at 0.2-0.5 s %.1f, 1.0-1.4 s %.1f, 2.7-3.0 s %.1f dB", early, late, end)
		if early < -50 || late > early-10 || late < -85 || end > -80 {
			t.Error("reverb should leave a tail that decays and ends")
		}
	})

	t.Run("trans", func(t *testing.T) {
		apply("trans", map[string]float64{"rate": 4, "depth": 100})
		out := through(t, monitor, tone(1000, 0.25, 1.5), 0.2)
		lo, hi := 0.0, -120.0
		for s := 0.2; s < 1.2; s += 0.01 {
			l := level(out, s, s+0.01)
			lo, hi = min(lo, l), max(hi, l)
		}
		t.Logf("gate: loudest %.1f, quietest %.1f dB", hi, lo)
		if math.Abs(hi-full) > 1 || lo > -60 {
			t.Error("trans should chop between full level and silence")
		}
	})

	t.Run("flanger", func(t *testing.T) {
		apply("flanger", map[string]float64{"speed": 1, "depth": 100})
		out := through(t, monitor, tone(1000, 0.25, 3), 0.2)
		lo, hi := 0.0, -120.0
		for s := 0.3; s < 2.7; s += 0.02 {
			l := level(out, s, s+0.02)
			lo, hi = min(lo, l), max(hi, l)
		}
		t.Logf("comb sweep on a 1 kHz tone: %.1f to %.1f dB", lo, hi)
		if hi-lo < 6 || hi > full+7 {
			t.Error("flanger should sweep comb notches across the tone")
		}
	})
}
