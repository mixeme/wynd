package main

import (
	"os"
	"strings"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/workshop"
)

// Сторож выпуска Мастерской: раздел «Что нового» для текущей версии пишется
// тем же коммитом, что и версия. Без него «Wynd Подпись» откажет уже после
// сборки и черновика (случай push-v0.1.13, 2026-12-24).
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
	if want := "## " + workshop.WorkshopVersion; headline != want {
		t.Fatalf("верхний раздел whatsnew.md — %q, а версия Мастерской %s", headline, workshop.WorkshopVersion)
	}
}
