package desktop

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
)

func TestNormalizeAddress(t *testing.T) {
	cases := []struct {
		in, want string
		bad      bool
	}{
		{"home.example.org", "https://home.example.org", false},
		{"  https://Home.Example.org/ ", "https://home.example.org", false},
		{"http://127.0.0.1:7690", "http://127.0.0.1:7690", false},
		{"home.example.org:8443", "https://home.example.org:8443", false},
		{"", "", true},
		{"https://home.example.org/circles", "", true},
		{"https://home.example.org?x=1", "", true},
		{"https://user:pass@home.example.org", "", true},
		{"ftp://home.example.org", "", true},
		{"javascript:alert(1)", "", true},
	}
	for _, c := range cases {
		got, err := NormalizeAddress(c.in)
		if c.bad {
			if !errors.Is(err, ErrInvalidAddress) {
				t.Errorf("%q: want ErrInvalidAddress, got %q, %v", c.in, got, err)
			}
			continue
		}
		if err != nil {
			t.Errorf("%q: unexpected error %v", c.in, err)
			continue
		}
		if got != c.want {
			t.Errorf("%q: got %q, want %q", c.in, got, c.want)
		}
	}
}

func TestCheckServer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/instance" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{
			"name":              "Дом Ани",
			"version":           "0.50.0",
			"registration_mode": "invite",
		})
	}))
	defer srv.Close()

	got, err := CheckServer(context.Background(), srv.Client(), srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	if got.Origin != srv.URL || got.Name != "Дом Ани" || got.Version != "0.50.0" || got.RegistrationMode != "invite" {
		t.Fatalf("unexpected result: %+v", got)
	}
}

func TestCheckServerRejectsForeignAnswer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("<html>чужой сайт</html>"))
	}))
	defer srv.Close()

	if _, err := CheckServer(context.Background(), srv.Client(), srv.URL); !errors.Is(err, ErrNoServer) {
		t.Fatalf("want ErrNoServer, got %v", err)
	}
}

func TestStorePersistsSelectionAndRename(t *testing.T) {
	path := filepath.Join(t.TempDir(), "servers.json")
	store, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	first := Server{Origin: "https://a.example", Name: "Первый", Account: true}
	second := Server{Origin: "https://b.example", Name: "Второй", Account: true}
	if err := store.Put(first, true); err != nil {
		t.Fatal(err)
	}
	if err := store.Put(second, false); err != nil {
		t.Fatal(err)
	}
	selected, list := store.Snapshot()
	if selected != first.Origin || len(list) != 2 {
		t.Fatalf("selected %q, list %+v", selected, list)
	}

	reopened, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	selected, list = reopened.Snapshot()
	if selected != first.Origin || len(list) != 2 || list[0].Name != "Первый" {
		t.Fatalf("after reopen: selected %q, list %+v", selected, list)
	}

	first.Name = "Переименован"
	if err := reopened.Put(first, false); err != nil {
		t.Fatal(err)
	}
	if err := reopened.Select(second.Origin); err != nil {
		t.Fatal(err)
	}
	if err := reopened.Remove(second.Origin); err != nil {
		t.Fatal(err)
	}
	selected, list = reopened.Snapshot()
	if selected != first.Origin || len(list) != 1 || list[0].Name != "Переименован" {
		t.Fatalf("after remove: selected %q, list %+v", selected, list)
	}
	if err := reopened.ClearSelection(); err != nil {
		t.Fatal(err)
	}
	selected, list = reopened.Snapshot()
	if selected != "" || len(list) != 1 {
		t.Fatalf("after clear: selected %q, list %+v", selected, list)
	}
}

// Роли независимы: повторная запись имени после входа не снимает разрешение
// для /__srv, а разрешение не создаёт учётную запись. Выбрать можно любой
// сервер из списка — отдельной роли «источник интерфейса» больше нет.
func TestStoreRolesSurvivePut(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "servers.json"))
	if err != nil {
		t.Fatal(err)
	}
	account := Server{Origin: "https://account.example", Account: true}
	allowed := Server{Origin: "https://allowed.example", Allowed: true}
	for _, server := range []Server{account, allowed} {
		if err := store.Put(server, server.Origin == account.Origin); err != nil {
			t.Fatal(err)
		}
	}
	// Имя приходит после входа — роли остаются.
	if err := store.Put(Server{Origin: account.Origin, Name: "Ани"}, false); err != nil {
		t.Fatal(err)
	}
	selected, list := store.Snapshot()
	if selected != account.Origin || len(list) != 2 {
		t.Fatalf("selected %q, list %+v", selected, list)
	}
	if !list[0].Account || list[0].Allowed {
		t.Fatalf("роль учётной записи потеряна: %+v", list[0])
	}
	if list[1].Account || !list[1].Allowed {
		t.Fatalf("роль разрешения потеряна: %+v", list[1])
	}
	if err := store.Select(allowed.Origin); err != nil {
		t.Fatalf("выбор сервера из списка: %v", err)
	}
	if err := store.Select("https://missing.example"); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("выбор чужого адреса: %v", err)
	}
}

// Н-1 (план 71): файл без версии получает текущую версию и переписывается;
// неизвестная будущая версия не читается.
func TestStoreWritesFormatVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "servers.json")
	legacy := []byte(`{"selected":"https://home.example","servers":[{"origin":"https://home.example","name":"Дом Ани"}]}`)
	if err := os.WriteFile(path, legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenStore(path); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved struct {
		Version int `json:"version"`
	}
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Version != 3 {
		t.Fatalf("версия после чтения: %d", saved.Version)
	}
}

func TestStoreRefusesFutureVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "servers.json")
	future := []byte(`{"version":4,"selected":"","servers":[]}`)
	if err := os.WriteFile(path, future, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenStore(path); err == nil {
		t.Fatal("будущая версия прочитана")
	}
}

func TestStoreMigratesLegacyRoles(t *testing.T) {
	path := filepath.Join(t.TempDir(), "servers.json")
	legacy := []byte(`{"selected":"https://home.example","servers":[{"origin":"https://home.example","name":"Дом Ани"}]}`)
	if err := os.WriteFile(path, legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	selected, list := store.Snapshot()
	if selected != "https://home.example" || len(list) != 1 || !list[0].Account || !list[0].Allowed {
		t.Fatalf("legacy roles: selected %q, list %+v", selected, list)
	}
}

// Н-2: версия 2 несла роль источника интерфейса и поле source — обе сняты.
// Выбранный сервер и записи с ролями остаются, чистый источник интерфейса
// (без входа и разрешения) уходит из списка; файл переписывается без старых
// полей.
func TestStoreDropsInterfaceSource(t *testing.T) {
	path := filepath.Join(t.TempDir(), "servers.json")
	legacy := []byte(`{"version":2,"source":"server","selected":"https://home.example","servers":[` +
		`{"origin":"https://home.example","name":"Дом","interface":true,"account":true},` +
		`{"origin":"https://pure.example","name":"Источник","interface":true},` +
		`{"origin":"https://allowed.example","name":"Проверка","interface":true,"allowed":true}]}`)
	if err := os.WriteFile(path, legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	selected, list := store.Snapshot()
	if selected != "https://home.example" {
		t.Fatalf("выбранный сервер: %q", selected)
	}
	if len(list) != 2 || list[0].Origin != "https://home.example" || list[1].Origin != "https://allowed.example" {
		t.Fatalf("список после миграции: %+v", list)
	}
	if !list[0].Account || !list[1].Allowed {
		t.Fatalf("роли потеряны: %+v", list)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), `"source"`) || strings.Contains(string(b), `"interface"`) {
		t.Fatalf("старые поля остались: %s", b)
	}
	var saved struct {
		Version int `json:"version"`
	}
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Version != 3 {
		t.Fatalf("версия после миграции: %d", saved.Version)
	}
}