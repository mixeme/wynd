package workshop

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"testing"
	"time"
)

// 10а: предлагается свежий выпуск Мастерской сразу после публикации (до 1.0.0
// отлёжка снята); черновики, пробные и чужие метки — нет.
func TestPickRelease(t *testing.T) {
	now := time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	old := now.Add(-10 * 24 * time.Hour)
	assets := []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	}{{"wynd-workshop.exe", "https://x/exe"}, {"wynd-workshop.exe.sig", "https://x/sig"}}
	rels := []ghRelease{
		{TagName: "v0.44.0", PublishedAt: old},
		{TagName: "workshop-v0.3.0", PublishedAt: now.Add(-time.Hour), Assets: assets, Body: "- Обновляет Wynd 0.43 и новее\n- Бэкап с паролем\n"},
		{TagName: "workshop-v0.2.1", PublishedAt: old, Draft: true, Assets: assets},
		{TagName: "workshop-v0.2.0", PublishedAt: old, Assets: assets},
	}
	up := pickRelease(rels, "0.1.0", now, updateExe, "")
	if !up.Available || up.Version != "0.3.0" || len(up.Notes) != 2 {
		t.Fatalf("выпуск: %+v", up)
	}
	if up := pickRelease(rels, "0.3.0", now, updateExe, ""); up.Available {
		t.Fatalf("новее нет, а предложено: %+v", up)
	}
	// 10б: «проверить» ведёт на удостоверение сборки, а не на страницу выпуска.
	if up.Attestation != AttestationsPage {
		t.Fatalf("ссылка «проверить»: %q, ожидалось %q", up.Attestation, AttestationsPage)
	}
}

// Linux-сборка (план 45): в одном выпуске exe и Linux-пакеты; каждая сборка
// берёт свой файл и свою подпись, а не первый попавшийся.
func TestPickReleaseLinuxAssets(t *testing.T) {
	now := time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	assets := []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	}{
		{"wynd-workshop.exe", "https://x/exe"},
		{"wynd-workshop.exe.sig", "https://x/exe.sig"},
		{"wynd-workshop_0.3.0_amd64.deb", "https://x/deb"},
		{"wynd-workshop_0.3.0_amd64.deb.sig", "https://x/deb.sig"},
		{"Wynd-Workshop-0.3.0-x86_64.AppImage", "https://x/app"},
		{"Wynd-Workshop-0.3.0-x86_64.AppImage.sig", "https://x/app.sig"},
	}
	rels := []ghRelease{{TagName: "workshop-v0.3.0", PublishedAt: now, Assets: assets}}

	deb := pickRelease(rels, "0.2.0", now, updateDeb, "/usr/bin/wynd-workshop")
	if !deb.Available || deb.fileURL != "https://x/deb" || deb.sigURL != "https://x/deb.sig" {
		t.Fatalf("deb: %+v", deb)
	}
	if deb.kind != updateDeb || deb.target != "/usr/bin/wynd-workshop" {
		t.Fatalf("deb kind/target: %+v", deb)
	}

	app := pickRelease(rels, "0.2.0", now, updateAppImage, "/home/u/Wynd-Workshop.AppImage")
	if !app.Available || app.fileURL != "https://x/app" || app.sigURL != "https://x/app.sig" {
		t.Fatalf("AppImage: %+v", app)
	}
}

// updateKindFor — чем обновляется сборка: AppImage, пакет .deb или exe.
func TestUpdateKindFor(t *testing.T) {
	cases := []struct {
		name     string
		goos     string
		appImage string
		exe      string
		owns     func(string) bool
		kind     updateKind
		target   string
	}{
		{"AppImage", "linux", "/home/u/Wynd-Workshop.AppImage", "/tmp/.mount/usr/bin/wynd-workshop", nil, updateAppImage, "/home/u/Wynd-Workshop.AppImage"},
		{"пакет .deb", "linux", "", "/usr/bin/wynd-workshop", func(string) bool { return true }, updateDeb, "/usr/bin/wynd-workshop"},
		{"локальная сборка", "linux", "", "/home/u/wynd-workshop", func(string) bool { return false }, updateNone, ""},
		{"Windows exe", "windows", "", "C:\\Wynd\\wynd-workshop.exe", nil, updateExe, "C:\\Wynd\\wynd-workshop.exe"},
	}
	for _, c := range cases {
		kind, target := updateKindFor(c.goos, c.appImage, c.exe, c.owns)
		if kind != c.kind || target != c.target {
			t.Errorf("%s: got (%v, %q), want (%v, %q)", c.name, kind, target, c.kind, c.target)
		}
	}
}

func TestVerifySignature(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	key := base64.StdEncoding.EncodeToString(pub)
	exe := []byte("MZ new workshop")
	sig := []byte(base64.StdEncoding.EncodeToString(ed25519.Sign(priv, exe)))
	if err := VerifySignature(key, exe, sig); err != nil {
		t.Fatal(err)
	}
	if err := VerifySignature(key, append(exe, '!'), sig); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("подменённый exe принят: %v", err)
	}
}

// Инвариант (аудит 2026-11-29): новый выпуск только с Windows-файлом не
// скрывает более старый пригодный Linux-выпуск. Каждая сборка берёт самый
// новый выпуск, в котором есть её подписанный файл, — как у окна.
func TestPickReleaseSkipsNewerWithoutLinuxAsset(t *testing.T) {
	// Псевдоним, а не новый тип: ghRelease.Assets объявлен анонимной
	// структурой, и литерал должен быть с ним одного типа.
	type asset = struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	}
	now := time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	old := now.Add(-10 * 24 * time.Hour)
	exeOnly := []asset{
		{"wynd-workshop.exe", "https://x/exe"},
		{"wynd-workshop.exe.sig", "https://x/exe.sig"},
	}
	linux := append(append([]asset{}, exeOnly...),
		asset{"Wynd-Workshop-0.3.0-x86_64.AppImage", "https://x/app"},
		asset{"Wynd-Workshop-0.3.0-x86_64.AppImage.sig", "https://x/app.sig"},
	)
	rels := []ghRelease{
		{TagName: "workshop-v0.4.0", PublishedAt: old, Assets: exeOnly},
		{TagName: "workshop-v0.3.0", PublishedAt: old, Assets: linux},
	}

	up := pickRelease(rels, "0.2.0", now, updateAppImage, "/home/u/Wy-Workshop.AppImage")
	if !up.Available || up.Version != "0.3.0" || up.fileURL != "https://x/app" {
		t.Fatalf("Linux: %+v", up)
	}
	win := pickRelease(rels, "0.2.0", now, updateExe, "")
	if !win.Available || win.Version != "0.4.0" {
		t.Fatalf("Windows: %+v", win)
	}
}
