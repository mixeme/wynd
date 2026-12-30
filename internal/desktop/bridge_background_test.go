package desktop

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBridgeBackgroundUploadFlag(t *testing.T) {
	html := []byte("<html><head></head><body>x</body></html>")
	plain := string(injectBridge(html, "https://srv.example", "http://127.0.0.1:1"))
	if strings.Contains(plain, "backgroundUpload") {
		t.Fatalf("без флага поле не добавляется: %s", plain)
	}
	withBg := string(injectBridge(html, "https://srv.example", "http://127.0.0.1:1", true))
	if !strings.Contains(withBg, `"backgroundUpload":true`) {
		t.Fatalf("нет backgroundUpload:true: %s", withBg)
	}
}

func TestProxyBackgroundUploadFlag(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<html><head></head><body>srv</body></html>"))
	}))
	defer upstream.Close()

	p := NewProxy()
	if err := p.Set(upstream.URL); err != nil {
		t.Fatal(err)
	}
	p.SetBackgroundUpload(true)
	rec := httptest.NewRecorder()
	p.rp.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://localhost/settings", nil))
	if !strings.Contains(rec.Body.String(), `"backgroundUpload":true`) {
		t.Fatalf("reverse proxy мост без флага: %s", rec.Body.String())
	}

	p.SetBackgroundUpload(false)
	rec = httptest.NewRecorder()
	p.rp.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://localhost/settings", nil))
	if strings.Contains(rec.Body.String(), "backgroundUpload") {
		t.Fatalf("после сброса флаг остался: %s", rec.Body.String())
	}
}
