// Package eq gives gozStudio a real equalizer and a spectrum analyser.
//
// The deck audio lives in a cross-origin YouTube frame, so the page cannot
// process it. Instead a child `pipewire` process hosts a filter-chain sink,
// the app's own streams are routed into it, and Go only sets filter gains and
// reads a copy of the output for the visualizer. Linux + PipeWire only.
package eq

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	SinkName   = "gozstudio_sink"
	outputName = "gozstudio_output"
	NumBands   = 10
	MaxGain    = 12.0
)

// BandFreqs are the centre frequencies of the ten peaking filters.
var BandFreqs = [NumBands]float64{31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000}

// filterChainConf builds the config for a standalone `pipewire -c` process hosting the EQ sink.
// With an empty target the playback side follows the system default output device.
func filterChainConf(preamp float64, gains [NumBands]float64, reverbIR, target string) string {
	var nodes, links strings.Builder
	// A high shelf at 0 Hz is a flat gain: it serves as the preamp.
	fmt.Fprintf(&nodes, "                    { type = builtin name = preamp label = bq_highshelf control = { \"Freq\" = 0.0 \"Q\" = 1.0 \"Gain\" = %.2f } }\n", preamp)
	prev := "preamp"
	for i, f := range BandFreqs {
		name := "band_" + strconv.Itoa(i)
		fmt.Fprintf(&nodes, "                    { type = builtin name = %s label = bq_peaking control = { \"Freq\" = %.1f \"Q\" = 1.41 \"Gain\" = %.2f } }\n", name, f, gains[i])
		fmt.Fprintf(&links, "                    { output = \"%s:Out\" input = \"%s:In\" }\n", prev, name)
		prev = name
	}
	fxNodes, fxLinks, out := fxGraph(prev, reverbIR)
	for _, n := range fxNodes {
		nodes.WriteString("                    " + n + "\n")
	}
	for _, l := range fxLinks {
		links.WriteString("                    " + l + "\n")
	}
	if target != "" {
		quoted, _ := json.Marshal(target)
		target = "\n                target.object = " + string(quoted)
	}
	return `context.properties = { log.level = 2 }
context.spa-libs = {
    audio.convert.* = audioconvert/libspa-audioconvert
    support.*       = support/libspa-support
}
context.modules = [
    { name = libpipewire-module-rt flags = [ ifexists nofail ] }
    { name = libpipewire-module-protocol-native }
    { name = libpipewire-module-client-node }
    { name = libpipewire-module-adapter }
    { name = libpipewire-module-filter-chain
        args = {
            node.description = "gozStudio EQ"
            media.name       = "gozStudio EQ"
            filter.graph = {
                nodes = [
` + nodes.String() + `                ]
                links = [
` + links.String() + `                ]
                # Without these the last node listed would be taken as the output.
                inputs  = [ "preamp:In" ]
                outputs = [ "` + out + `:Out" ]
            }
            audio.channels = 2
            audio.position = [ FL FR ]
            capture.props = {
                node.name   = "` + SinkName + `"
                media.class = Audio/Sink
            }
            playback.props = {
                node.name    = "` + outputName + `"
                node.passive = true` + target + `
            }
        }
    }
]
`
}

func run(name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("%s %s: %w: %s", name, strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return strings.TrimSpace(string(out)), nil
}

// sinkIndex returns the pulse index of a sink, or false if it does not exist.
func sinkIndex(name string) (uint32, bool) {
	out, _ := run("pactl", "list", "short", "sinks")
	for _, line := range strings.Split(out, "\n") {
		if f := strings.Fields(line); len(f) > 1 && f[1] == name {
			idx, err := strconv.ParseUint(f[0], 10, 32)
			return uint32(idx), err == nil
		}
	}
	return 0, false
}

type sinkInput struct {
	Index      uint32            `json:"index"`
	Sink       uint32            `json:"sink"`
	Properties map[string]string `json:"properties"`
}

func sinkInputs() ([]sinkInput, error) {
	out, err := run("pactl", "-f", "json", "list", "sink-inputs")
	if err != nil {
		return nil, err
	}
	var inputs []sinkInput
	return inputs, json.Unmarshal([]byte(out), &inputs)
}

// outputStreamIndex returns the pulse sink-input index of the EQ's playback stream.
func outputStreamIndex() (string, error) {
	inputs, err := sinkInputs()
	if err != nil {
		return "", err
	}
	for _, in := range inputs {
		if in.Properties["node.name"] == outputName {
			return strconv.FormatUint(uint64(in.Index), 10), nil
		}
	}
	return "", errors.New("equalizer output stream not found")
}

// descendsFrom reports whether pid is root or one of its descendants.
func descendsFrom(pid, root int) bool {
	for hops := 0; pid > 1 && hops < 32; hops++ {
		if pid == root {
			return true
		}
		stat, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
		if err != nil {
			return false
		}
		// The command name may hold spaces and parentheses: fields restart after the last ')'.
		fields := strings.Fields(string(stat[bytes.LastIndexByte(stat, ')')+1:]))
		if len(fields) < 2 {
			return false
		}
		pid, _ = strconv.Atoi(fields[1])
	}
	return false
}

// Engine owns the child pipewire process that hosts the EQ sink.
type Engine struct {
	// Target pins the output to one sink; empty follows the default device. Set before Start.
	Target string

	mu   sync.Mutex
	cmd  *exec.Cmd
	done chan struct{}
	sent map[string]float64 // last value sent per control, so that only changes are sent
}

// Start launches the filter-chain and waits for its sink. onExit runs if the process dies on its own.
func (e *Engine) Start(confPath string, preamp float64, gains [NumBands]float64, onExit func(error)) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if !Supported {
		return errors.New("equalizer, efek dan visualizer hanya tersedia di Linux (PipeWire); di Windows audio diputar langsung ke perangkat default")
	}
	for _, tool := range []string{"pipewire", "pw-cli", "pactl", "parec"} {
		if _, err := exec.LookPath(tool); err != nil {
			return fmt.Errorf("perintah %q tidak ditemukan; equalizer butuh PipeWire dan pipewire-pulse", tool)
		}
	}
	info, err := run("pactl", "info")
	if err != nil {
		return fmt.Errorf("tidak bisa terhubung ke audio server: %w", err)
	}
	if !strings.Contains(info, "PipeWire") {
		return errors.New("audio server bukan PipeWire; equalizer hanya mendukung PipeWire")
	}
	if _, exists := sinkIndex(SinkName); exists {
		return errors.New("gozStudio lain sudah berjalan dan memakai equalizer")
	}
	reverbIR := filepath.Join(filepath.Dir(confPath), "reverb-hall.wav")
	if err := writeReverbIR(reverbIR); err != nil {
		return err
	}
	if err := os.WriteFile(confPath, []byte(filterChainConf(preamp, gains, reverbIR, e.Target)), 0o600); err != nil {
		return err
	}

	var stderr bytes.Buffer
	cmd := exec.Command("pipewire", "-c", confPath)
	cmd.Stderr = &stderr
	// The sink must not outlive the app.
	bindToParent(cmd)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("gagal menjalankan pipewire: %w", err)
	}
	done := make(chan struct{})
	go func() {
		err := cmd.Wait()
		close(done)
		e.mu.Lock()
		crashed := e.cmd == cmd
		if crashed {
			e.cmd = nil
		}
		e.mu.Unlock()
		if crashed && onExit != nil {
			onExit(fmt.Errorf("proses equalizer berhenti: %v: %s", err, lastLine(stderr.String())))
		}
	}()

	for i := 0; ; i++ {
		if _, exists := sinkIndex(SinkName); exists {
			break
		}
		select {
		case <-done:
			return fmt.Errorf("modul filter-chain PipeWire gagal dimuat: %s", lastLine(stderr.String()))
		case <-time.After(150 * time.Millisecond):
		}
		if i > 30 {
			cmd.Process.Kill()
			return errors.New("sink equalizer tidak muncul setelah 5 detik")
		}
	}
	e.cmd, e.done, e.sent = cmd, done, map[string]float64{}
	return nil
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return lines[len(lines)-1]
}

// Running reports whether the EQ sink is up.
func (e *Engine) Running() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.cmd != nil
}

// SetGains pushes all filter gains to the running sink; PipeWire applies them without a gap.
func (e *Engine) SetGains(preamp float64, gains [NumBands]float64) error {
	controls := []Control{{"preamp:Gain", preamp}}
	for i, g := range gains {
		controls = append(controls, Control{"band_" + strconv.Itoa(i) + ":Gain", g})
	}
	return e.set(controls)
}

// SetFX pushes the effect settings to the running sink.
func (e *Engine) SetFX(state FXState) error {
	return e.set(fxControls(state))
}

// pw-cli silently ignores a parameter list that is too long, so controls go out a few at a time.
const controlsPerCall = 6

// set sends the controls whose value changed since they were last sent.
func (e *Engine) set(controls []Control) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.cmd == nil {
		return nil
	}
	var changed []Control
	for _, c := range controls {
		if last, ok := e.sent[c.Name]; !ok || last != c.Value {
			changed = append(changed, c)
		}
	}
	for len(changed) > 0 {
		batch := changed[:min(controlsPerCall, len(changed))]
		changed = changed[len(batch):]
		var b strings.Builder
		b.WriteString("{ params = [")
		for _, c := range batch {
			fmt.Fprintf(&b, " %q %.6f", c.Name, c.Value)
		}
		b.WriteString(" ] }")
		if _, err := run("pw-cli", "set-param", SinkName, "Props", b.String()); err != nil {
			return err
		}
		for _, c := range batch {
			e.sent[c.Name] = c.Value
		}
	}
	return nil
}

// RouteOwnStreams moves every audio stream of this process tree into the EQ sink.
// The webview already starts there through PULSE_SINK; this catches streams that ignore it.
func (e *Engine) RouteOwnStreams() {
	if !e.Running() {
		return
	}
	target, ok := sinkIndex(SinkName)
	if !ok {
		return
	}
	inputs, _ := sinkInputs()
	self := os.Getpid()
	for _, in := range inputs {
		// The EQ's own playback stream must never be fed back into the EQ.
		if in.Sink == target || in.Properties["node.name"] == outputName {
			continue
		}
		pid, err := strconv.Atoi(in.Properties["application.process.id"])
		if err != nil || !descendsFrom(pid, self) {
			continue
		}
		run("pactl", "move-sink-input", strconv.FormatUint(uint64(in.Index), 10), SinkName)
	}
}

// Watch keeps this app's new streams routed into the EQ until ctx ends.
func (e *Engine) Watch(ctx context.Context) {
	if !Supported {
		return
	}
	for ctx.Err() == nil {
		e.RouteOwnStreams()
		cmd := exec.CommandContext(ctx, "pactl", "subscribe")
		if stdout, err := cmd.StdoutPipe(); err == nil && cmd.Start() == nil {
			lines := bufio.NewScanner(stdout)
			for lines.Scan() {
				if strings.Contains(lines.Text(), "'new' on sink-input") {
					e.RouteOwnStreams()
				}
			}
			cmd.Wait()
		}
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
		}
	}
}

// Stop ends the child process; the sink disappears and streams fall back to the default device.
func (e *Engine) Stop() {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.cmd == nil {
		return
	}
	cmd, done := e.cmd, e.done
	e.cmd = nil
	cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		cmd.Process.Kill()
	}
}
