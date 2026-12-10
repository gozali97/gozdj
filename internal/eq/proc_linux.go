//go:build linux

package eq

import (
	"os/exec"
	"syscall"
)

// Supported reports whether the PipeWire equalizer can run on this OS.
const Supported = true

// bindToParent makes the child receive SIGTERM when the app dies, so the sink never outlives it.
func bindToParent(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM}
}
