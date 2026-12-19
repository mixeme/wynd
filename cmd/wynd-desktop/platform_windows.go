//go:build windows && (dev || desktop || bindings)

package main

import (
	_ "embed"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed build/windows/icon.ico
var trayIcon []byte

// platformWindowsOptions — настройки WebView2: постоянный профиль и отключение
// троттлинга скрытого окна.
func platformWindowsOptions(base string) application.WindowsOptions {
	return application.WindowsOptions{
		WebviewUserDataPath: filepath.Join(base, "webview"),
		AdditionalBrowserArgs: []string{
			"--disable-background-timer-throttling",
			"--disable-backgrounding-occluded-windows",
			"--disable-renderer-backgrounding",
		},
	}
}

// preparePlatformProfile убирает служебный воркер PWA старого WebView2.
func preparePlatformProfile(base string) {
	_ = os.RemoveAll(filepath.Join(base, "webview", "EBWebView", "Default", "Service Worker"))
}

// openFolderInFileManager открывает папку в Проводнике.
func openFolderInFileManager(folder string) error {
	return exec.Command("explorer.exe", folder).Start()
}

// setupPlatformTray добавляет нативное меню значка — системное меню Windows
// (A27): шрифт и рамку берёт система, своё окно 92×56 больше не нужно.
func setupPlatformTray(_ *application.App, tray *application.SystemTray, win application.Window, shell *App) {
	menu := application.NewMenu()
	menu.Add("Открыть").OnClick(func(*application.Context) {
		application.InvokeSync(shell.TrayOpen)
	})
	menu.Add("Выход").OnClick(func(*application.Context) {
		application.InvokeSync(shell.TrayQuit)
	})
	tray.SetMenu(menu)
	tray.OnClick(func() {
		win.Show()
		win.Focus()
	})
}

// platformCanHideToTray — на Windows окно можно спрятать в значок.
func platformCanHideToTray(tray *application.SystemTray) bool { return tray != nil }

// platformCanStartHidden — автозапуск Windows стартует в значке.
func platformCanStartHidden() bool { return true }
