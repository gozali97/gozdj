# README

## About

This is the official Wails React-TS template.

You can configure the project by editing `wails.json`. More information about the project settings can be found
here: https://wails.io/docs/reference/project-config

## Live Development

To run in live development mode, run `wails dev` in the project directory. This will run a Vite development
server that will provide very fast hot reload of your frontend changes. If you want to develop in a browser
and have access to your Go methods, there is also a dev server that runs on http://localhost:34115. Connect
to this in your browser, and you can call your Go code from devtools.

## Building

To build a redistributable, production mode package, use `wails build`.

## Windows

Run `.\build-windows.ps1` (PowerShell). It produces:

- `build\bin\gozStudio.exe` — the app itself (portable)
- `build\bin\gozStudio-amd64-installer.exe` — installer with Start Menu / desktop shortcuts and an uninstaller

Notes for Windows:

- Playlist and settings are stored in `%APPDATA%\gozStudio`.
- The equalizer, effects rack and spectrum visualizer run on Linux through PipeWire. On Windows they run as a Web Audio graph inside the player frames: `internal/eq/web.js` is injected into every WebView2 frame (including the cross-origin YouTube embed) and routes the `<video>` through the same chain. The injection reaches WebView2 through Wails internals, so it is pinned to Wails v2.12; check the equalizer after upgrading Wails.
- TikTok links need `yt-dlp`: `winget install yt-dlp.yt-dlp`, or put `yt-dlp.exe` next to `gozStudio.exe`.
