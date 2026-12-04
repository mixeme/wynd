//go:build !linux

package workshop

import "os"

// SelfPath — путь к запускаемому файлу Мастерской: вне Linux это сам exe.
func SelfPath() string {
	exe, _ := os.Executable()
	return exe
}