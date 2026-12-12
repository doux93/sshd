//go:build !windows

package main

import "errors"

func reopenTray(string, string) bool { return false }
func startTray(string, string, func()) (<-chan struct{}, func(), error) {
	return nil, nil, errors.New("tray is only available on Windows")
}
