package eq

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFilterChainConf(t *testing.T) {
	conf := filterChainConf(-3, [NumBands]float64{0: 6, 9: -4.5}, "/tmp/ir.wav", "")
	for _, want := range []string{
		`name = preamp label = bq_highshelf control = { "Freq" = 0.0 "Q" = 1.0 "Gain" = -3.00 }`,
		`name = band_0 label = bq_peaking control = { "Freq" = 31.0 "Q" = 1.41 "Gain" = 6.00 }`,
		`name = band_9 label = bq_peaking control = { "Freq" = 16000.0 "Q" = 1.41 "Gain" = -4.50 }`,
		`{ output = "band_8:Out" input = "band_9:In" }`,
		`node.name   = "gozstudio_sink"`,
		`outputs = [ "fx_out:Out" ]`,
	} {
		if !strings.Contains(conf, want) {
			t.Errorf("config is missing %q", want)
		}
	}
	if strings.Contains(conf, "target.object") {
		t.Error("the output must follow the default device, not a fixed target")
	}
}

func TestDescendsFrom(t *testing.T) {
	if !Supported {
		t.Skip("reads /proc, Linux only")
	}
	self := os.Getpid()
	if !descendsFrom(self, self) || !descendsFrom(self, os.Getppid()) {
		t.Error("a process descends from itself and from its parent")
	}
	if descendsFrom(os.Getppid(), self) || descendsFrom(1, self) {
		t.Error("the parent and init are not descendants")
	}
}

// Needs a running PipeWire session: GOZ_LIVE=1 go test ./internal/eq -run Live
func TestEngineLive(t *testing.T) {
	if os.Getenv("GOZ_LIVE") == "" {
		t.Skip("set GOZ_LIVE=1 to test against the real audio server")
	}
	var e Engine
	if err := e.Start(filepath.Join(t.TempDir(), "eq.conf"), 0, [NumBands]float64{}, nil); err != nil {
		t.Fatal(err)
	}
	defer e.Stop()
	if _, ok := sinkIndex(SinkName); !ok {
		t.Fatal("sink did not appear")
	}
	if err := e.SetGains(-6, [NumBands]float64{6, 5, 4}); err != nil {
		t.Fatalf("SetGains: %v", err)
	}
	if def, _ := run("pactl", "get-default-sink"); def == SinkName {
		t.Error("the EQ sink must not become the system default")
	}
	e.RouteOwnStreams()
	e.Stop()
	if _, ok := sinkIndex(SinkName); ok {
		t.Error("sink is still there after Stop")
	}
}
