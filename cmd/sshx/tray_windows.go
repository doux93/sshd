package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"runtime"
	"strings"
	"unsafe"

	"github.com/lxn/win"
	"golang.org/x/sys/windows"

	"sshx/web"
)

const (
	trayEvent = win.WM_APP + 1
	trayOpen  = win.WM_APP + 2
	trayStop  = win.WM_APP + 3
)

var user32 = windows.NewLazySystemDLL("user32.dll")

func wide(text string) *uint16 {
	p, _ := windows.UTF16PtrFromString(text)
	return p
}

// Identify the local workbench without sharing its launcher URL over IPC.
func trayClass(db, addr string) *uint16 {
	abs, err := filepath.Abs(db)
	if err == nil {
		db = abs
	}
	return wide(fmt.Sprintf("sshx-tray-%x", sha256.Sum256([]byte(strings.ToLower(db)+"\x00"+addr))))
}

func reopenTray(db, addr string) bool {
	hwnd := win.FindWindow(trayClass(db, addr), nil)
	return hwnd != 0 && win.PostMessage(hwnd, trayOpen, 0, 0) != 0
}

func ownConsole() win.HWND {
	var ids [2]uint32
	count, _, _ := windows.NewLazySystemDLL("kernel32.dll").NewProc("GetConsoleProcessList").Call(uintptr(unsafe.Pointer(&ids[0])), uintptr(len(ids)))
	if count != 1 || ids[0] != windows.GetCurrentProcessId() {
		return 0
	}
	return win.GetConsoleWindow()
}

func trayIcon() win.HICON {
	dist, ok := web.Dist()
	if !ok {
		return 0
	}
	data, err := fs.ReadFile(dist, "icons/icon-192.png")
	if err != nil || len(data) == 0 {
		return 0
	}
	size := uintptr(win.GetSystemMetrics(win.SM_CXSMICON))
	icon, _, _ := user32.NewProc("CreateIconFromResourceEx").Call(uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)), 1, 0x30000, size, size, 0)
	return win.HICON(icon)
}

func trayMenu(hwnd, console win.HWND) uint32 {
	menu := win.CreatePopupMenu()
	if menu == 0 {
		return 0
	}
	defer win.DestroyMenu(menu)
	appendItem := func(id uintptr, label string) {
		user32.NewProc("AppendMenuW").Call(uintptr(menu), 0, id, uintptr(unsafe.Pointer(wide(label))))
	}
	appendItem(1, "打开工作台")
	if console != 0 {
		if win.IsWindowVisible(console) {
			appendItem(2, "隐藏控制台")
		} else {
			appendItem(2, "显示控制台")
		}
	}
	appendItem(3, "退出 sshx…")
	var pos win.POINT
	if !win.GetCursorPos(&pos) {
		return 0
	}
	win.SetForegroundWindow(hwnd)
	id := win.TrackPopupMenu(menu, win.TPM_RIGHTBUTTON|win.TPM_RETURNCMD, pos.X, pos.Y, 0, hwnd, nil)
	win.PostMessage(hwnd, win.WM_NULL, 0, 0)
	return id
}

func startTray(db, addr string, open func()) (<-chan struct{}, func(), error) {
	return runTray(trayClass(db, addr), open, ownConsole(), win.Shell_NotifyIcon)
}

func runTray(class *uint16, open func(), console win.HWND, notify func(uint32, *win.NOTIFYICONDATA) bool) (<-chan struct{}, func(), error) {
	ready := make(chan win.HWND, 1)
	done := make(chan struct{})
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(done)
		defer close(ready)
		taskbar := win.RegisterWindowMessage(wide("TaskbarCreated"))
		icon := trayIcon()
		if icon == 0 {
			return
		}
		defer win.DestroyIcon(icon)
		data := win.NOTIFYICONDATA{UID: 1, UFlags: win.NIF_MESSAGE | win.NIF_ICON | win.NIF_TIP, UCallbackMessage: trayEvent, HIcon: icon}
		data.CbSize = uint32(unsafe.Sizeof(data))
		copy(data.SzTip[:], windows.StringToUTF16("sshx · 打开工作台"))
		proc := func(hwnd win.HWND, msg uint32, wparam, lparam uintptr) uintptr {
			switch msg {
			case trayOpen:
				open()
			case trayStop:
				win.PostQuitMessage(0)
			case trayEvent:
				switch lparam {
				case win.WM_LBUTTONUP:
					open()
				case win.WM_RBUTTONUP:
					switch trayMenu(hwnd, console) {
					case 1:
						open()
					case 2:
						if win.IsWindowVisible(console) {
							win.ShowWindow(console, win.SW_HIDE)
						} else {
							win.ShowWindow(console, win.SW_SHOW)
						}
					case 3:
						if win.MessageBox(hwnd, wide("退出会断开所有 SSH 连接。确定退出？"), wide("sshx"), win.MB_YESNO|win.MB_ICONWARNING|win.MB_DEFBUTTON2) == win.IDYES {
							win.PostQuitMessage(0)
						}
					}
				}
			case taskbar:
				if taskbar != 0 && data.HWnd != 0 && !notify(win.NIM_ADD, &data) && console != 0 {
					win.ShowWindow(console, win.SW_SHOW)
				}
			default:
				return win.DefWindowProc(hwnd, msg, wparam, lparam)
			}
			return 0
		}
		wc := win.WNDCLASSEX{HInstance: win.GetModuleHandle(nil), LpszClassName: class, LpfnWndProc: windows.NewCallback(proc)}
		wc.CbSize = uint32(unsafe.Sizeof(wc))
		if win.RegisterClassEx(&wc) == 0 {
			return
		}
		defer user32.NewProc("UnregisterClassW").Call(uintptr(unsafe.Pointer(class)), uintptr(wc.HInstance))
		hwnd := win.CreateWindowEx(0, class, wide("sshx"), 0, 0, 0, 0, 0, 0, 0, wc.HInstance, nil)
		if hwnd == 0 {
			return
		}
		defer win.DestroyWindow(hwnd)
		data.HWnd = hwnd
		if !notify(win.NIM_ADD, &data) {
			return
		}
		defer notify(win.NIM_DELETE, &data)
		if console != 0 {
			win.ShowWindow(console, win.SW_HIDE)
		}
		ready <- hwnd
		var msg win.MSG
		for win.GetMessage(&msg, 0, 0, 0) > 0 {
			win.TranslateMessage(&msg)
			win.DispatchMessage(&msg)
		}
	}()
	hwnd := <-ready
	if hwnd == 0 {
		return nil, nil, errors.New("Windows notification area unavailable")
	}
	cleanup := func() {
		select {
		case <-done:
			return
		default:
		}
		win.PostMessage(hwnd, trayStop, 0, 0)
		<-done
	}
	return done, cleanup, nil
}
