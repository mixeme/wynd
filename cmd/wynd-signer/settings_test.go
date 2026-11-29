//go:build dev || desktop || bindings

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Инвариант (аудит 2026-11-29, № 6): настройки пишутся атомарно и ошибка
// записи не теряется. Прежний код молча оставлял прежний путь, и выбор файла
// выглядел несработавшим без объяснения.
func TestSaveSettingsWritesAtomicallyAndReportsFailure(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "Wynd", "signer.json")
	t.Setenv("WYND_SIGNER_SETTINGS", path)
	if err := saveSettings(settings{KeyPath: "key"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("временный файл остался: %v", err)
	}
	if got := loadSettings().KeyPath; got != "key" {
		t.Fatalf("настройки не прочитались: %q", got)
	}

	blocker := filepath.Join(dir, "blocked")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WYND_SIGNER_SETTINGS", filepath.Join(blocker, "signer.json"))
	if err := saveSettings(settings{KeyPath: "key"}); err == nil {
		t.Fatal("ожидалась ошибка записи в недоступный профиль")
	}
}

// Инвариант (аудит 2026-11-29, № 6): ключ мог быть создан, даже если путь не
// удалось запомнить. Результат обязан различать эти части, чтобы повтор не
// создавал второй ключ, а человек знал про созданный файл.
func TestCreateKeyReportsCreatedKeyWhenSettingsCannotBeSaved(t *testing.T) {
	dir := t.TempDir()
	blocker := filepath.Join(dir, "blocked")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WYND_SIGNER_SETTINGS", filepath.Join(blocker, "signer.json"))
	t.Setenv("WYND_SIGNER_PUB", filepath.Join(dir, "signing-key.pub"))

	key := filepath.Join(dir, "keys", "test.key")
	a := &App{}
	res := a.CreateKey(key, "correct horse battery")
	if !res.OK {
		t.Fatalf("ключ создан, но результат — ошибка: %+v", res)
	}
	if !strings.Contains(res.Message, "запомнить путь не удалось") {
		t.Fatalf("нет объяснения про путь: %q", res.Message)
	}
	if _, err := os.Stat(key); err != nil {
		t.Fatalf("файл ключа не создан: %v", err)
	}
}
