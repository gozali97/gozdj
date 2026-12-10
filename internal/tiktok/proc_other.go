//go:build !windows

package tiktok

import "os/exec"

const installHint = "TikTok needs yt-dlp: install it with `sudo apt install yt-dlp` or `pipx install yt-dlp`"

func hideWindow(*exec.Cmd) {}
