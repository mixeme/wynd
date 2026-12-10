package desktop

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// План 84: папка загрузок окна. Имя файла безопасно, чужой адрес не качается,
// готовый файл не затирается, настройки читаются и пишутся.

func TestSafeDownloadName(t *testing.T) {
	cases := map[string]string{
		"Семья 2024.zip":            "Семья 2024.zip",
		"../../etc/passwd":          "passwd",
		`C:\Windows\evil.exe`:       "evil.exe",
		"a<b>c:d\"e|f?g*h.txt":      "a_b_c_d_e_f_g_h.txt",
		"":                          "wynd-file",
		"...":                       "wynd-file",
		"  spaced  .zip":            "spaced  .zip",
		"line\nbreak.txt":           "line_break.txt",
	}
	for in, want := range cases {
		if got := safeDownloadName(in); got != want {
			t.Errorf("safeDownloadName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSafeDownloadNameLimit(t *testing.T) {
	long := strings.Repeat("я", 400) + ".zip"
	got := safeDownloadName(long)
	if len(got) > downloadNameLimit {
		t.Fatalf("имя длиннее предела: %d", len(got))
	}
	if !strings.HasSuffix(got, ".zip") {
		t.Fatalf("расширение потеряно: %q", got)
	}
}

func TestNameFromDisposition(t *testing.T) {
	if got := nameFromDisposition(`attachment; filename="report.zip"`); got != "report.zip" {
		t.Fatalf("filename: %q", got)
	}
	if got := nameFromDisposition(`attachment; filename*=UTF-8''%D0%B0%D1%80%D1%85%D0%B8%D0%B2.zip`); got != "архив.zip" {
		t.Fatalf("filename*: %q", got)
	}
	if got := nameFromDisposition(""); got != "" {
		t.Fatalf("пустой заголовок: %q", got)
	}
}

func TestDownloadTargetRejectsForeignHost(t *testing.T) {
	if _, err := downloadTarget("https://home.example.org", "https://evil.example.org/x"); err == nil {
		t.Fatal("чужой хост принят")
	}
	if _, err := downloadTarget("https://home.example.org", "http://home.example.org/x"); err == nil {
		t.Fatal("другая схема принята")
	}
	u, err := downloadTarget("https://home.example.org", "/api/v1/circles/x/archive/download")
	if err != nil {
		t.Fatalf("свой путь отклонён: %v", err)
	}
	if u.String() != "https://home.example.org/api/v1/circles/x/archive/download" {
		t.Fatalf("путь собран неверно: %s", u.String())
	}
}

func TestUniqueDownloadPathDoesNotOverwrite(t *testing.T) {
	dir := t.TempDir()
	first := uniqueDownloadPath(dir, "a.zip")
	if first != filepath.Join(dir, "a.zip") {
		t.Fatalf("первый путь: %s", first)
	}
	if err := os.WriteFile(first, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	second := uniqueDownloadPath(dir, "a.zip")
	if second != filepath.Join(dir, "a (2).zip") {
		t.Fatalf("второй путь: %s", second)
	}
}

func TestSaveDownloadWritesFile(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("нет токена: %q", r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Disposition", `attachment; filename="архив.zip"`)
		_, _ = w.Write([]byte("data"))
	}))
	defer srv.Close()
	dir := t.TempDir()
	path, err := SaveDownload(context.Background(), srv.Client(), srv.URL, "tok", dir, "/api/v1/x", "")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(path) != "архив.zip" {
		t.Fatalf("имя: %s", path)
	}
	body, err := os.ReadFile(path)
	if err != nil || string(body) != "data" {
		t.Fatalf("содержимое: %q, %v", body, err)
	}
}

func TestSaveDownloadRejectsForeignTarget(t *testing.T) {
	dir := t.TempDir()
	if _, err := SaveDownload(context.Background(), http.DefaultClient, "https://home.example.org", "", dir, "https://evil.example.org/x", ""); err == nil {
		t.Fatal("чужой адрес принят")
	}
}

func TestDownloadConfigRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "downloads.json")
	cfg, err := ReadDownloadConfig(path)
	if err != nil || cfg.Folder != "" || cfg.Ask {
		t.Fatalf("умолчания: %+v, %v", cfg, err)
	}
	want := DownloadConfig{Folder: t.TempDir(), Ask: true}
	if err := WriteDownloadConfig(path, want); err != nil {
		t.Fatal(err)
	}
	got, err := ReadDownloadConfig(path)
	if err != nil || got != want {
		t.Fatalf("прочитано: %+v, %v", got, err)
	}
}

func TestNormalizeDownloadConfig(t *testing.T) {
	if _, err := NormalizeDownloadConfig(DownloadConfig{Folder: filepath.Join(t.TempDir(), "missing")}); err == nil {
		t.Fatal("несуществующая папка принята")
	}
	dir := t.TempDir()
	got, err := NormalizeDownloadConfig(DownloadConfig{Folder: dir, Ask: true})
	if err != nil || got.Folder != dir || !got.Ask {
		t.Fatalf("нормализация: %+v, %v", got, err)
	}
	empty, err := NormalizeDownloadConfig(DownloadConfig{})
	if err != nil || empty.Folder != "" {
		t.Fatalf("пустая папка — умолчание: %+v, %v", empty, err)
	}
}
