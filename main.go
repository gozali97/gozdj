package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app := NewApp()
	if err := app.startBridge(); err != nil {
		log.Fatalf("djx: deck bridge: %v", err)
	}
	defer app.stopBridge(app.ctx)

	err := wails.Run(&options.App{
		Title:            "DJX — YouTube Deck Mixer",
		Width:            1280,
		Height:           880,
		MinWidth:         960,
		MinHeight:        600,
		AssetServer:      &assetserver.Options{Assets: assets},
		BackgroundColour: &options.RGBA{R: 10, G: 10, B: 10, A: 1},
		OnStartup:        app.startup,
		OnShutdown:       app.stopBridge,
		Linux: &linux.Options{
			ProgramName:      "djx",
			WebviewGpuPolicy: linux.WebviewGpuPolicyAlways,
		},
		Bind: []interface{}{app},
	})
	if err != nil {
		log.Fatalf("djx: %v", err)
	}
}