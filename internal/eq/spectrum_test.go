package eq

import (
	"math"
	"math/cmplx"
	"testing"
)

func sine(freq, amp float64) []float64 {
	s := make([]float64, fftSize)
	for i := range s {
		s[i] = amp * math.Sin(2*math.Pi*freq*float64(i)/sampleRate)
	}
	return s
}

func TestFFTFindsBin(t *testing.T) {
	const bin = 100
	x := make([]complex128, fftSize)
	for i, s := range sine(bin*float64(sampleRate)/fftSize, 1) {
		x[i] = complex(s, 0)
	}
	fft(x)
	for k := 0; k < fftSize/2; k++ {
		want := 0.0
		if k == bin {
			want = fftSize / 2
		}
		if got := cmplx.Abs(x[k]); math.Abs(got-want) > 1e-6 {
			t.Fatalf("bin %d: got %v, want %v", k, got, want)
		}
	}
}

func TestSpectrumBars(t *testing.T) {
	barOf := func(f float64) int {
		return int(numBars * math.Log(f/minFreq) / math.Log(maxFreq/minFreq))
	}
	for _, freq := range []float64{50, 1000, 10000} {
		bars := spectrumBars(sine(freq, 0.05)) // quiet enough that no bar is clamped to 1
		peak := 0
		for i, v := range bars {
			if v > bars[peak] {
				peak = i
			}
		}
		if d := peak - barOf(freq); d < -1 || d > 1 {
			t.Errorf("%v Hz: peak at bar %d, want %d", freq, peak, barOf(freq))
		}
		if bars[peak] <= 0.5 || bars[peak] >= 1 {
			t.Errorf("%v Hz: -26 dB sine should land mid-scale, got %v", freq, bars[peak])
		}
		if loud := spectrumBars(sine(freq, 1)); loud[barOf(freq)] != 1 {
			t.Errorf("%v Hz: full-scale sine should reach 1, got %v", freq, loud[barOf(freq)])
		}
	}
	for i, v := range spectrumBars(make([]float64, fftSize)) {
		if v != 0 {
			t.Fatalf("silence: bar %d = %v", i, v)
		}
	}
}
