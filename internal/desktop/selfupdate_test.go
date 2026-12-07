package desktop

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Окно предлагает свежий выпуск сразу после публикации (до 1.0.0 отлёжка
// снята); черновики, пробные и чужие метки — нет. Ведёт себя как Мастерская.
func TestPickUpdate(t *testing.T) {
	now := time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	old := now.Add(-10 * 24 * time.Hour)
	assets := []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	}{{"wynd-desktop.exe", "https://x/exe"}, {"wynd-desktop.exe.sig", "https://x/sig"}}
	rels := []ghRelease{
		{TagName: "v0.49.0", PublishedAt: old},
		{TagName: "desktop-v0.2.0", PublishedAt: now.Add(-time.Hour), Assets: assets, Body: "- Список серверов\n- Самообновление\n"},
		{TagName: "desktop-v0.1.9", PublishedAt: old, Draft: true, Assets: assets},
		{TagName: "desktop-v0.1.5", PublishedAt: old, Assets: assets},
	}
	up := pickUpdate(rels, "0.1.1", now)
	if !up.Available || up.Version != "0.2.0" || len(up.Notes) != 2 {
		t.Fatalf("выпуск: %+v", up)
	}
	if up := pickUpdate(rels, "0.2.0", now); up.Available {
		t.Fatalf("новее нет, а предложено: %+v", up)
	}
	// Без подписи в выпуске установка не предлагается.
	noSig := []ghRelease{{TagName: "desktop-v0.2.0", PublishedAt: old, Assets: assets[:1]}}
	if up := pickUpdate(noSig, "0.1.1", now); up.Available {
		t.Fatalf("выпуск без подписи предложен: %+v", up)
	}
}

// Проверка без сети отличается от «новее нет»: Failed, а не пустой Update.
// Ручная строка настроек показывает по нему «не удалось проверить».
func TestCheckUpdateFailed(t *testing.T) {
	if kind, _ := DetectUpdateKind(); kind == kindNone {
		t.Skip("самообновление этой сборки отключено")
	}
	old := SigningKey
	SigningKey = "test"
	defer func() { SigningKey = old }()
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("нет сети")
	})}
	up := CheckUpdate(context.Background(), client, "0.5.22", time.Now())
	if up.Available || !up.Failed {
		t.Fatalf("без сети ждём Failed, получили %+v", up)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Уведомление о новой версии: один раз на версию, без обновления — молча.
// Текст зовёт нажать: клик по уведомлению открывает окно (ToastShowArgument).
func TestNotifyUpdateText(t *testing.T) {
	up := Update{Available: true, Version: "0.4.3"}
	title, body, ok := NotifyUpdateText(up, "")
	if !ok || title != "Вышла версия 0.4.3" || body != "Нажмите, чтобы открыть Wynd и обновиться." {
		t.Fatalf("первое уведомление: %q, %q, %v", title, body, ok)
	}
	if _, _, ok := NotifyUpdateText(up, "0.4.3"); ok {
		t.Error("уведомление той же версии повторено")
	}
	if _, _, ok := NotifyUpdateText(Update{}, ""); ok {
		t.Error("уведомление без обновления")
	}
}

// Подмена exe самообновлением видна по прежнему образу рядом: по этому
// признаку окно ждёт выхода прежнего процесса, прежде чем брать замок одного
// экземпляра (живая проверка 27.11: новый запуск уходил в прежний и полоса
// оставалась на «Обновляем…»).
func TestFreshlyReplaced(t *testing.T) {
	exe := filepath.Join(t.TempDir(), "wynd-desktop.exe")
	if err := os.WriteFile(exe, []byte("new"), 0o755); err != nil {
		t.Fatal(err)
	}
	if FreshlyReplaced(exe) {
		t.Error("без .old exe не подменён")
	}
	if FreshlyReplaced("") {
		t.Error("пустой путь считается подменой")
	}
	if err := os.WriteFile(exe+".old", []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !FreshlyReplaced(exe) {
		t.Error("с .old exe подменён, а признак не найден")
	}
	if err := os.Remove(exe + ".old"); err != nil {
		t.Fatal(err)
	}
	if FreshlyReplaced(exe) {
		t.Error("после уборки .old exe снова не подменён")
	}
}
