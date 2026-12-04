//go:build linux

package workshop

import (
	"strings"
	"testing"
)

// Проверить SelfPath на Linux.
func TestSelfPathLinux(t *testing.T) {
	t.Setenv("APPIMAGE", "/home/mx/Wynd-Workshop-0.5.5-x86_64.AppImage")
	path := SelfPath()
	if path == "" {
		t.Fatal("SelfPath пустой")
	}
	if !strings.HasSuffix(path, "Wynd-Workshop-0.5.5-x86_64.AppImage") {
		t.Errorf("SelfPath: %q, ожидаем AppImage путь", path)
	}
}

// Проверить SelfPath без AppImage.
func TestSelfPathWithoutAppImage(t *testing.T) {
	t.Setenv("APPIMAGE", "")
	path := SelfPath()
	if path == "" {
		t.Fatal("SelfPath пустой")
	}
	// На Linux и exe тоже может быть путь.
	t.Logf("SelfPath без AppImage: %s", path)
}