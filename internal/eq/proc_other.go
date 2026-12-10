//go:build !linux

package eq

import "os/exec"

// Supported reports whether the PipeWire equalizer can run on this OS.
const Supported = false

func bindToParent(*exec.Cmd) {}
