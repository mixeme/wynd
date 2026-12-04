//go:build linux

package workshop

import (
	"os"
	"path/filepath"
)

// SelfPath — путь к запускаемому файлу Мастерской. У AppImage это путь к
// настоящему .AppImage (через APPIMAGE с раскрытием симлинков), иначе exe.
func SelfPath() string {
	if appImage := os.Getenv("APPIMAGE"); appImage != "" {
		if resolved, err := filepath.EvalSymlinks(appImage); err == nil {
			return resolved
		}
		return appImage
	}
	exe, _ := os.Executable()
	return exe
}