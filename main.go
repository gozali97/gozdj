package main

import (
	_ "embed"
	"embed"
	"log"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

func main() {
	app := NewApp()
	if err := app.startBridge(); err != nil {
		log.Fatalf("gozStudio: deck bridge: %v", err)
	}
	app.startAudio()
	defer app.stopAudio()
	defer app.stopBridge(app.ctx)

	err := wails.Run(&options.App{
		Title:            "gozStudio — YouTube Deck Mixer",
		Width:            1280,
		Height:           880,
		MinWidth:         960,
		MinHeight:        600,
		AssetServer:      &assetserver.Options{Assets: assets},
		BackgroundColour: &options.RGBA{R: 7, G: 16, B: 29, A: 1}, // Deep Ocean Blue (#07101d)
		OnStartup:        app.startup,
		OnShutdown:       app.shutdown,
		Linux: &linux.Options{
			ProgramName:      "gozStudio",
			WebviewGpuPolicy: linux.WebviewGpuPolicyAlways,
			Icon:             appIcon,
		},
		Bind: []interface{}{app},
	})
	if err != nil {
		log.Fatalf("gozStudio: %v", err)
	}
}