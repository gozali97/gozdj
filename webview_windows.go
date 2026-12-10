//go:build windows

package main

import (
	"context"
	"errors"
	"reflect"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
)

// injectFrameScript runs script in the current page and in every document the webview creates
// from now on, child frames included. The script must tolerate running twice in one document.
// Wails v2 keeps its WebView2 handle unexported, so it is reached by reflection; this is pinned to Wails v2.12.
func injectFrameScript(ctx context.Context, script string) error {
	fe := reflect.ValueOf(ctx.Value("frontend"))
	chromium, window, ok := findWebview(fe, 3)
	if !ok {
		return errors.New("webview handle not found")
	}
	done := make(chan struct{})
	invoke := window.MethodByName("Invoke")
	if !invoke.IsValid() {
		return errors.New("webview window has no Invoke")
	}
	invoke.Call([]reflect.Value{reflect.ValueOf(func() {
		chromium.Init(script)
		// The app page already exists by now; Init only covers documents created after it.
		chromium.Eval(script)
		close(done)
	})})
	<-done
	return nil
}

// findWebview looks for the chromium and mainWindow fields, following wrapper frontends a few levels down.
func findWebview(v reflect.Value, depth int) (*edge.Chromium, reflect.Value, bool) {
	for v.Kind() == reflect.Interface || v.Kind() == reflect.Pointer {
		if v.IsNil() {
			return nil, reflect.Value{}, false
		}
		v = v.Elem()
	}
	if v.Kind() != reflect.Struct || depth < 0 {
		return nil, reflect.Value{}, false
	}
	open := func(f reflect.Value) reflect.Value {
		return reflect.NewAt(f.Type(), unsafe.Pointer(f.UnsafeAddr())).Elem()
	}
	if !v.CanAddr() {
		return nil, reflect.Value{}, false
	}
	c, w := v.FieldByName("chromium"), v.FieldByName("mainWindow")
	if c.IsValid() && w.IsValid() {
		if chromium, ok := open(c).Interface().(*edge.Chromium); ok && chromium != nil && !w.IsNil() {
			return chromium, open(w), true
		}
	}
	for i := 0; i < v.NumField(); i++ {
		f := v.Field(i)
		if f.Kind() == reflect.Interface || f.Kind() == reflect.Pointer {
			if chromium, w, ok := findWebview(open(f), depth-1); ok {
				return chromium, w, true
			}
		}
	}
	return nil, reflect.Value{}, false
}
