package eq

import (
	"context"
	"encoding/binary"
	"io"
	"math"
	"math/cmplx"
	"os/exec"
	"time"
)

const (
	sampleRate = 48000
	fftSize    = 4096
	hopSize    = sampleRate / 30 // one frame per hop: 30 fps
	numBars    = 96
	minFreq    = 20.0
	maxFreq    = 20000.0
	floorDB    = -80.0
	topDB      = -10.0
)

// fft is an in-place iterative radix-2 transform; len(x) must be a power of two.
func fft(x []complex128) {
	n := len(x)
	for i, j := 1, 0; i < n; i++ {
		bit := n >> 1
		for ; j&bit != 0; bit >>= 1 {
			j ^= bit
		}
		j ^= bit
		if i < j {
			x[i], x[j] = x[j], x[i]
		}
	}
	for size := 2; size <= n; size <<= 1 {
		step := cmplx.Rect(1, -2*math.Pi/float64(size))
		for start := 0; start < n; start += size {
			w := complex(1, 0)
			for k := 0; k < size/2; k++ {
				a, b := x[start+k], x[start+k+size/2]*w
				x[start+k], x[start+k+size/2] = a+b, a-b
				w *= step
			}
		}
	}
}

// spectrumBars turns fftSize samples into numBars levels in 0..1 on a log frequency axis.
func spectrumBars(samples []float64) []float64 {
	x := make([]complex128, fftSize)
	for i, s := range samples {
		hann := 0.5 - 0.5*math.Cos(2*math.Pi*float64(i)/fftSize)
		x[i] = complex(s*hann, 0)
	}
	fft(x)
	mag := func(k int) float64 { return cmplx.Abs(x[k]) * 4 / fftSize } // 1.0 for a full-scale sine

	const binHz = float64(sampleRate) / fftSize
	bars := make([]float64, numBars)
	for i := range bars {
		lo := minFreq * math.Pow(maxFreq/minFreq, float64(i)/numBars) / binHz
		hi := minFreq * math.Pow(maxFreq/minFreq, float64(i+1)/numBars) / binHz
		first, last := int(math.Ceil(lo)), int(math.Ceil(hi))-1
		var m float64
		if first > last {
			// Bar is narrower than one bin (low frequencies): interpolate at its centre.
			c := (lo + hi) / 2
			k := int(c)
			m = mag(k)*(1-(c-float64(k))) + mag(k+1)*(c-float64(k))
		} else {
			for k := first; k <= last; k++ {
				m = max(m, mag(k))
			}
		}
		db := 20 * math.Log10(m+1e-12)
		bars[i] = min(1, max(0, (db-floorDB)/(topDB-floorDB)))
	}
	return bars
}

// RunSpectrum records the EQ output and calls emit with bar levels at 30 fps until ctx ends.
// While paused() is true (window minimised) nothing is recorded.
func RunSpectrum(ctx context.Context, paused func() bool, emit func([]float64)) {
	if !Supported {
		return
	}
	for ctx.Err() == nil {
		if idx, err := outputStreamIndex(); err == nil && !paused() {
			cmd := exec.CommandContext(ctx, "parec", "--monitor-stream="+idx,
				"--format=float32le", "--rate=48000", "--channels=1", "--raw", "--latency-msec=20")
			if stdout, err := cmd.StdoutPipe(); err == nil && cmd.Start() == nil {
				readSpectrum(stdout, paused, emit)
				cmd.Process.Kill()
				cmd.Wait()
			}
		}
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
		}
	}
}

func readSpectrum(r io.Reader, paused func() bool, emit func([]float64)) {
	window := make([]float64, fftSize)
	raw := make([]byte, hopSize*4)
	for frame := 0; ; frame++ {
		if _, err := io.ReadFull(r, raw); err != nil {
			return
		}
		copy(window, window[hopSize:])
		for i := 0; i < hopSize; i++ {
			window[fftSize-hopSize+i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(raw[i*4:])))
		}
		emit(spectrumBars(window))
		if frame%30 == 29 && paused() {
			return
		}
	}
}
