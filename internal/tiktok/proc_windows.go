//go:build windows

package tiktok

import (
	"os/exec"
	"syscall"
)

const installHint = "TikTok needs yt-dlp: install it with `winget install yt-dlp.yt-dlp`, or put yt-dlp.exe next to gozStudio.exe"

// hideWindow stops yt-dlp from flashing a console window over the GUI.
func hideWindow(cmd *exec.Cmd) {
	const createNoWindow = 0x08000000
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
