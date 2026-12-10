// Command bridgeprobe serves the deck page on a loopback origin for 90s.
// Used to eyeball that the YouTube player really mounts outside Wails.
package main

import (
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"djx/internal/bridge"
)

func main() {
	server, err := bridge.Start(nil)
	if err != nil {
		fmt.Println("start:", err)
		os.Exit(1)
	}
	fmt.Println(server.DeckURL("A"))
	fmt.Println(server.DeckURL("B"))

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
}
