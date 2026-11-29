//go:build dev || desktop || bindings

package main

import (
	"net/url"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"gitea.mixdep.ru/mix/wynd/internal/workshop"
)

// DefaultBackupFolder — папка бэкапа по умолчанию: «Документы\Бэкапы Wynd\<адрес>».
// Адрес называет сервер: в путь пускаем только нормализованный домен, а не
// «..» и не разделители (C184).
func (a *App) DefaultBackupFolder(domain string) string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	safe := workshop.NormalizeDomain(domain)
	if safe == "" {
		safe = "сервер"
	}
	return filepath.Join(home, "Documents", "Бэкапы Wynd", safe)
}

// OpenLink открывает ссылку первого запуска в браузере человека. Только
// https и имя-домен: file:, javascript:, localhost и IP не открываем (C184).
func (a *App) OpenLink(link string) {
	if !openableLink(link) {
		return
	}
	_ = application.Get().Browser.OpenURL(link)
}

// openableLink — можно ли отдать ссылку браузеру. Ссылки в окне собираются из
// адреса сервера; здесь ещё раз проверяем, что это https и домен.
func openableLink(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" {
		return false
	}
	return workshop.NormalizeDomain(u.Hostname()) != ""
}
