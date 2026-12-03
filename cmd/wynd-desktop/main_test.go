//go:build dev || desktop || bindings

package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/desktop"
)

// Иконку и описание exe Wails вшивает из build. Без этих файлов сборка
// выходит с чужой иконкой — так выпуск 0.2.0 остался без своей.
func TestDesktopBuildAssets(t *testing.T) {
	files := []string{
		filepath.Join("build", "appicon.png"),
		filepath.Join("build", "windows", "icon.ico"),
		filepath.Join("build", "windows", "info.json"),
		filepath.Join("build", "windows", "wails.exe.manifest"),
	}
	for _, name := range files {
		if _, err := os.Stat(name); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// Локальный порт API открыт странице окна (wails.localhost) и `wails dev`
// (localhost). Чужой сайт, перебравший порты 127.0.0.1, ответы читать не
// должен: без своего origin в Access-Control-Allow-Origin браузер их отбросит.
func TestCORSOnlyForWindowOrigins(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {})
	cases := []struct {
		origin string
		want   bool
	}{
		{"http://wails.localhost", true},
		{"wails://localhost", true},
		{"http://localhost:34115", true},
		{"http://127.0.0.1:9000", false},
		{"http://[::1]:9000", false},
		{"http://localhost:9000", false},
		{"https://wails.localhost", false},
		{"wails://wails.localhost", false},
		{"https://evil.example", false},
		{"null", false},
		{"", false},
	}
	for _, c := range cases {
		r := httptest.NewRequest(http.MethodGet, "/api/v1/instance", nil)
		if c.origin != "" {
			r.Header.Set("Origin", c.origin)
		}
		w := httptest.NewRecorder()
		corsHandler(next).ServeHTTP(w, r)
		if got := w.Header().Get("Access-Control-Allow-Origin"); (got != "") != c.want {
			t.Errorf("origin %q: Access-Control-Allow-Origin = %q, want present %v", c.origin, got, c.want)
		}
	}

	// Загрузка вложения: странице нужно прислать Upload-Offset и прочитать
	// его из ответа, иначе браузер блокирует PUT (C66).
	r := httptest.NewRequest(http.MethodOptions, "/api/v1/uploads/x", nil)
	r.Header.Set("Origin", "http://wails.localhost")
	w := httptest.NewRecorder()
	corsHandler(next).ServeHTTP(w, r)
	if !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "Upload-Offset") {
		t.Fatalf("preflight must allow Upload-Offset: %q", w.Header().Get("Access-Control-Allow-Headers"))
	}
	got := httptest.NewRecorder()
	corsHandler(next).ServeHTTP(got, httptest.NewRequest(http.MethodHead, "/api/v1/uploads/x", nil))
	_ = got
	r = httptest.NewRequest(http.MethodGet, "/api/v1/uploads/x", nil)
	r.Header.Set("Origin", "http://wails.localhost")
	w = httptest.NewRecorder()
	corsHandler(next).ServeHTTP(w, r)
	if !strings.Contains(w.Header().Get("Access-Control-Expose-Headers"), "Upload-Offset") {
		t.Fatalf("window origin must read Upload-Offset: %q", w.Header().Get("Access-Control-Expose-Headers"))
	}

	// Preflight чужого сайта не получает разрешения и не доходит до прокси.
	r = httptest.NewRequest(http.MethodOptions, "/api/v1/instance", nil)
	r.Header.Set("Origin", "https://evil.example")
	w = httptest.NewRecorder()
	corsHandler(next).ServeHTTP(w, r)
	if w.Code != http.StatusNoContent || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("foreign preflight: status %d, allow-origin %q", w.Code, w.Header().Get("Access-Control-Allow-Origin"))
	}
}

func TestInterfacePreviewAddAndRemoveDoNotChangeSelection(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/instance" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{
			"name":              "Файлы",
			"version":           "0.51.1",
			"registration_mode": "closed",
		})
	}))
	defer srv.Close()

	store, err := desktop.OpenStore(filepath.Join(t.TempDir(), "servers.json"))
	if err != nil {
		t.Fatal(err)
	}
	current := desktop.Server{Origin: "https://home.example", Name: "Дом Ани", Interface: true}
	if err := store.Put(current, true); err != nil {
		t.Fatal(err)
	}
	app := &App{
		ctx:    context.Background(),
		store:  store,
		proxy:  desktop.NewProxy(),
		client: srv.Client(),
	}

	preview, err := app.PreviewServer(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Name != "Файлы" || len(app.ListServers()) != 1 {
		t.Fatalf("preview persisted or changed: %+v, %+v", preview, app.ListServers())
	}
	if _, err := app.AddInterface(srv.URL); err != nil {
		t.Fatal(err)
	}
	selected, _ := store.Snapshot()
	if selected != current.Origin || len(app.ListServers()) != 2 {
		t.Fatalf("add changed selection: %q, %+v", selected, app.ListServers())
	}
	if err := app.RemoveInterface(current.Origin); !errors.Is(err, desktop.ErrSelectedServer) {
		t.Fatalf("remove selected: %v", err)
	}
	if err := app.RemoveInterface(srv.URL); err != nil {
		t.Fatal(err)
	}
	selected, _ = store.Snapshot()
	if selected != current.Origin || len(app.ListServers()) != 1 {
		t.Fatalf("remove changed selection: %q, %+v", selected, app.ListServers())
	}
}

// Источник интерфейса: по умолчанию вшитый; выбор сервера делает его
// серверным и сохраняется, возврат к вшитому не меняет сервер данных.
func TestInterfaceSourceSwitch(t *testing.T) {
	store, err := desktop.OpenStore(filepath.Join(t.TempDir(), "servers.json"))
	if err != nil {
		t.Fatal(err)
	}
	server := desktop.Server{Origin: "https://home.example", Name: "Дом Ани", Interface: true}
	if err := store.Put(server, true); err != nil {
		t.Fatal(err)
	}
	app := &App{
		store:  store,
		proxy:  desktop.NewProxy(),
		source: desktop.SourceEmbedded,
	}

	if got := app.InterfaceSource(); got != desktop.SourceEmbedded {
		t.Fatalf("по умолчанию: %q", got)
	}
	if got := store.Source(); got != desktop.SourceEmbedded {
		t.Fatalf("файл по умолчанию: %q", got)
	}
	if _, err := app.SelectServer(server.Origin); err != nil {
		t.Fatal(err)
	}
	if got := app.InterfaceSource(); got != desktop.SourceServer {
		t.Fatalf("после выбора сервера: %q", got)
	}
	if got := store.Source(); got != desktop.SourceServer {
		t.Fatalf("файл после выбора сервера: %q", got)
	}
	if err := app.SelectEmbedded(); err != nil {
		t.Fatal(err)
	}
	if got := app.InterfaceSource(); got != desktop.SourceEmbedded {
		t.Fatalf("после возврата: %q", got)
	}
	if got := store.Source(); got != desktop.SourceEmbedded {
		t.Fatalf("файл после возврата: %q", got)
	}
	selected, _ := store.Snapshot()
	if selected != server.Origin {
		t.Fatalf("сервер данных сменился: %q", selected)
	}
	if err := app.ForgetSelected(); err != nil {
		t.Fatal(err)
	}
	if got := app.InterfaceSource(); got != desktop.SourceEmbedded {
		t.Fatalf("после «Другой сервер»: %q", got)
	}
	if selected, _ = store.Snapshot(); selected != "" {
		t.Fatalf("выбор не снят: %q", selected)
	}
}

// Фоновая проверка обязана сообщать о найденной версии оболочке: без события
// «wynd:update» полоса обновления не появлялась до перезапуска окна (живой
// дефект 03.12: уведомление видели, полосы при открытии окна не было).
func TestPublishUpdateEmitsOnlyAvailable(t *testing.T) {
	var names []string
	var payload any
	a := &App{emitUpdate: func(name string, data any) {
		names = append(names, name)
		payload = data
	}}
	// Нет версии или нет обновления — оболочку не тревожим.
	a.publishUpdate(desktop.Update{})
	a.publishUpdate(desktop.Update{Available: true})
	if len(names) != 0 {
		t.Fatalf("событие без версии: %v", names)
	}
	a.publishUpdate(desktop.Update{Available: true, Version: "0.5.18"})
	if len(names) != 1 || names[0] != "wynd:update" {
		t.Fatalf("события: %v, ждём одно wynd:update", names)
	}
	up, ok := payload.(desktop.Update)
	if !ok || up.Version != "0.5.18" {
		t.Fatalf("в событии %#v, ждём версию 0.5.18", payload)
	}
}
