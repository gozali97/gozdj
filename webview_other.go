//go:build !windows

package main

import (
	"context"
	"errors"
)

func injectFrameScript(context.Context, string) error {
	return errors.New("frame scripts are only injected on Windows")
}
