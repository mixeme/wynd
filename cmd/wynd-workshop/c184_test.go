//go:build dev || desktop || bindings

package main

import (
	"path/filepath"
	"testing"
)

// Папка бэкапа собирается из адреса, который назвал сервер: «..» и чужие
// разделители в путь не попадают (C184).
func TestDefaultBackupFolderSanitizesDomain(t *testing.T) {
	folder := (&App{}).DefaultBackupFolder("../../evil")
	if base := filepath.Base(folder); base != "сервер" {
		t.Fatalf("путь из «..»: %q", folder)
	}
	folder = (&App{}).DefaultBackupFolder("https://Family.Example.RU./")
	if base := filepath.Base(folder); base != "family.example.ru" {
		t.Fatalf("обычный домен: %q", folder)
	}
}

// Ссылку отдаём браузеру только как https-домен: file:, javascript:, IP и
// localhost не открываются (C184).
func TestOpenableLinkOnlyHTTPSDomain(t *testing.T) {
	for _, raw := range []string{
		"https://family.example.ru/",
		"https://family.example.ru/invite/abc",
	} {
		if !openableLink(raw) {
			t.Fatalf("обычная ссылка не открывается: %q", raw)
		}
	}
	for _, raw := range []string{
		"http://family.example.ru/",
		"file:///etc/passwd",
		"javascript:alert(1)",
		"https://127.0.0.1/",
		"https://[::1]/",
		"https://localhost/",
		"https://user:pass@family.example.ru/",
		"",
	} {
		if openableLink(raw) {
			t.Fatalf("ссылка открыта: %q", raw)
		}
	}
}
