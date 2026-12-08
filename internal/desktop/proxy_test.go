package desktop

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Без вшитого клиента (не выпускается) корень окна — оболочка, данные идут
// в выбранный сервер. Страниц сервера в окне нет: /__server — 404, метка
// источника ничего не открывает.
func TestProxyRoutesShellAndAPI(t *testing.T) {
	var gotPath, gotHost, gotOrigin, gotQuery string
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath, gotHost, gotOrigin, gotQuery = r.URL.Path, r.Host, r.Header.Get("Origin"), r.URL.RawQuery
		_, _ = io.WriteString(w, "target:"+r.URL.Path)
	}))
	defer target.Close()

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("SHELL"), 0o600); err != nil {
		t.Fatal(err)
	}
	shell := http.FileServer(http.Dir(dir))

	proxy := NewProxy()
	if err := proxy.Set(target.URL); err != nil {
		t.Fatal(err)
	}
	handler := proxy.Handler(shell)

	call := func(path string, hdr map[string]string) (int, string) {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		body, _ := io.ReadAll(rec.Result().Body)
		return rec.Code, string(body)
	}

	if code, body := call("/", nil); code != 200 || body != "SHELL" {
		t.Fatalf("shell root: %d %q", code, body)
	}
	// Метка прежнего серверного источника страницу сервера не открывает.
	if code, body := call("/?wynd=server", nil); code != 200 || body != "SHELL" {
		t.Fatalf("server marker: %d %q", code, body)
	}
	if code, _ := call("/__server/", nil); code != http.StatusNotFound {
		t.Fatalf("server prefix: %d", code)
	}
	if code, body := call("/__shell/", nil); code != 200 || body != "SHELL" {
		t.Fatalf("shell prefix: %d %q", code, body)
	}
	if code, body := call("/api/v1/instance", map[string]string{"Origin": "http://wails.localhost"}); code != 200 || body != "target:/api/v1/instance" {
		t.Fatalf("api: %d %q", code, body)
	}
	if gotHost != strings.TrimPrefix(target.URL, "http://") {
		t.Fatalf("target host: %q", gotHost)
	}
	if gotOrigin != "" {
		t.Fatalf("Origin leaked to server: %q", gotOrigin)
	}
	if gotPath != "/api/v1/instance" {
		t.Fatalf("target path: %q", gotPath)
	}
	if gotQuery != "" {
		t.Fatalf("query leaked: %q", gotQuery)
	}
	if code, body := call("/circles?x=1", nil); code != 200 || body != "target:/circles" {
		t.Fatalf("server query: %d %q", code, body)
	}
	if gotQuery != "x=1" {
		t.Fatalf("query not preserved: %q", gotQuery)
	}
}

func TestProxyForeignServerAllowlist(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "foreign:"+r.URL.Path+"?"+r.URL.RawQuery)
	}))
	defer target.Close()

	proxy := NewProxy()
	if err := proxy.SetAllowed([]string{target.URL}); err != nil {
		t.Fatal(err)
	}
	handler := proxy.Handler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))

	host := strings.TrimPrefix(target.URL, "http://")
	call := func(path string) (int, string) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		body, _ := io.ReadAll(rec.Result().Body)
		return rec.Code, string(body)
	}
	if code, body := call("/__srv/http/" + host + "/api/v1/instance?x=1"); code != 200 || body != "foreign:/api/v1/instance?x=1" {
		t.Fatalf("allowed foreign: %d %q", code, body)
	}
	if code, _ := call("/__srv/http/127.0.0.1:1/api/v1/instance"); code != http.StatusForbidden {
		t.Fatalf("foreign not in list: %d", code)
	}
}

// Страница чужого сервера не исполняется на origin окна (аудит 2026-11-29):
// через /__srv идут только данные. Переход по такому адресу рамкой или окном
// отклоняется, а HTML без признака перехода отдаётся вложением в песочнице.
func TestProxyForeignPageNotRenderable(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, "<html><script>window.parent</script></html>")
	}))
	defer target.Close()

	proxy := NewProxy()
	if err := proxy.SetAllowed([]string{target.URL}); err != nil {
		t.Fatal(err)
	}
	handler := proxy.Handler(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	page := "/__srv/http/" + strings.TrimPrefix(target.URL, "http://") + "/invite/x"

	for _, dest := range []string{"iframe", "document", "embed"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, page, nil)
		req.Header.Set("Sec-Fetch-Dest", dest)
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("переход %s открыл страницу чужого сервера: %d", dest, rec.Code)
		}
	}

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, page, nil))
	res := rec.Result()
	if res.StatusCode != 200 {
		t.Fatalf("данные чужого сервера: %d", res.StatusCode)
	}
	if got := res.Header.Get("Content-Disposition"); got != "attachment" {
		t.Fatalf("HTML чужого сервера остался страницей: %q", got)
	}
	if got := res.Header.Get("Content-Security-Policy"); !strings.Contains(got, "sandbox") {
		t.Fatalf("без песочницы: %q", got)
	}
	if got := res.Header.Get("X-Frame-Options"); got != "DENY" {
		t.Fatalf("ограничение сервера на встраивание снято: %q", got)
	}
}

// Одноразовые страницы выбранного сервера (/archive, /admin/bootstrap) по
// необходимости остаются кадром: сервер запрещает встраивание, окно — один
// origin, поэтому прокси снимает запрет и вставляет мост.
func TestProxyAllowsSameOriginFrame(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'")
		_, _ = io.WriteString(w, "<html><head><title>x</title><script>if (window.__wyndDesktop) document.documentElement.classList.add('desktop-window');</script></head><body>ok</body></html>")
	}))
	defer target.Close()

	proxy := NewProxy()
	if err := proxy.Set(target.URL); err != nil {
		t.Fatal(err)
	}
	handler := proxy.Handler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/archive/busy", nil)
	req.Header.Set("Sec-Fetch-Dest", "iframe")
	handler.ServeHTTP(rec, req)
	if got := rec.Header().Get("X-Frame-Options"); got != "" {
		t.Fatalf("X-Frame-Options not removed: %q", got)
	}
	if got := rec.Header().Get("Content-Security-Policy"); !strings.Contains(got, "frame-ancestors 'self'") {
		t.Fatalf("CSP not rewritten: %q", got)
	}
	body := rec.Body.String()
	if !strings.Contains(body, `window.__wyndDesktop={"origin":"`+target.URL+`","apiBase":""}`) {
		t.Fatalf("bridge marker missing: %q", body)
	}
	if rec.Header().Get("Content-Length") != strconv.Itoa(len(body)) {
		t.Fatalf("content length not updated: %q", rec.Header().Get("Content-Length"))
	}
}

func TestProxyWithoutServer(t *testing.T) {
	shell := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "SHELL")
	})
	handler := NewProxy().Handler(shell)

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/instance", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("api without server: %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != 200 || rec.Body.String() != "SHELL" {
		t.Fatalf("shell without server: %d %q", rec.Code, rec.Body.String())
	}
}

// Недоступный сервер — не ответ API: окно рвёт соединение, чтобы очередь
// отправки видела сетевой сбой и ставила записи в ожидание (C66).
func TestProxyAbortsWhenServerUnreachable(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()

	proxy := NewProxy()
	if err := proxy.Set("http://" + addr); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(proxy.Handler(http.NotFoundHandler()))
	defer srv.Close()

	resp, err := srv.Client().Get(srv.URL + "/api/v1/instance")
	if err == nil {
		resp.Body.Close()
		t.Fatalf("got HTTP %d, want connection error", resp.StatusCode)
	}
}

// Asset-сервер Wails v3 не отдаёт соединение (Hijacker нет), а панику
// http.ErrAbortHandler не перехватывает — окно закрывалось целиком при
// недоступном сервере. Без Hijack обрыв сети изображается недоданным телом.
func TestProxyAbortsWithoutHijacker(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()

	proxy := NewProxy()
	if err := proxy.Set("http://" + addr); err != nil {
		t.Fatal(err)
	}
	handler := proxy.Handler(http.NotFoundHandler())

	// ResponseRecorder, как и asset-сервер Wails, не умеет Hijack.
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/instance", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("code %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Length"); got != "1" {
		t.Fatalf("content length %q, want 1 (оборванное тело)", got)
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("body %q, want empty", rec.Body.String())
	}
}

// Клиент ушёл (переход отменил ответ) — рвать нечего: обработчик не должен
// ни паниковать, ни писать ответ. Именно паника роняла окно при переходе
// по ссылке приглашения сразу после запуска (найдено 27.11 на Linux).
func TestProxyCanceledRequestDoesNotAbort(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()

	proxy := NewProxy()
	if err := proxy.Set("http://" + addr); err != nil {
		t.Fatal(err)
	}
	handler := proxy.Handler(http.NotFoundHandler())

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := httptest.NewRequest(http.MethodGet, "/invite/abc", nil).WithContext(ctx)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if got := rec.Header().Get("Content-Length"); got != "" {
		t.Fatalf("content length %q, want empty: ответ ушедшему клиенту не пишем", got)
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("body %q, want empty", rec.Body.String())
	}
}