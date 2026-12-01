package main

import (
	"os"
	"strings"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/desktop"
)

// Сторож выпуска окна: раздел «Что нового» для текущей версии пишется тем же
// коммитом, что и версия. Без него 0.5.14 ушла без строк о вшитом клиенте, а
// «Wynd Подпись» на экране выпуска осталась с прошлым текстом.
func TestWhatsNewHasCurrentVersion(t *testing.T) {
	data, err := os.ReadFile("whatsnew.md")
	if err != nil {
		t.Fatalf("whatsnew.md: %v", err)
	}
	text := strings.ReplaceAll(string(data), "\r\n", "\n")

	// Первый раздел версий — текущая версия: свежее сверху.
	first := strings.Index(text, "\n## ")
	if first < 0 {
		t.Fatal("в whatsnew.md нет ни одного раздела версии")
	}
	headline := text[first+1:]
	if end := strings.IndexByte(headline, '\n'); end >= 0 {
		headline = headline[:end]
	}
	if want := "## " + desktop.Version; headline != want {
		t.Fatalf("верхний раздел whatsnew.md — %q, а версия окна %s", headline, desktop.Version)
	}
}
