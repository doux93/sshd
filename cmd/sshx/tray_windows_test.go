package main

import (
	"testing"
	"time"

	"github.com/lxn/win"
)

// Exercise a real hidden HWND, icon decoding, message pump and cross-launch
// notification. Headless CI has no Explorer, so replace just Shell_NotifyIcon.
func TestTrayLifecycle(t *testing.T) {
	db := t.TempDir()
	opened := make(chan struct{}, 2)
	var events []uint32
	_, cleanup, err := runTray(trayClass(db, "test"), func() { opened <- struct{}{} }, 0, func(msg uint32, d *win.NOTIFYICONDATA) bool {
		events = append(events, msg)
		return d.HWnd != 0 && d.HIcon != 0
	})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	if !reopenTray(db, "test") || reopenTray(db, "other") {
		t.Fatal("window selection")
	}
	select {
	case <-opened:
	case <-time.After(5 * time.Second):
		t.Fatal("reopen timed out")
	}
	cleanup()
	if len(events) != 2 || events[0] != win.NIM_ADD || events[1] != win.NIM_DELETE {
		t.Fatal(events)
	}
}
