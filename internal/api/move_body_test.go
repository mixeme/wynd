package api_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Маршруты переноса идут без обёртки сессии (ключ ссылки — в заголовке), но
// тело читают: потолок 1 МиБ обязателен и там, иначе держатель ключа льёт в
// память сколько угодно (аудит 2026-11-29).
func TestMoveRoutesLimitBody(t *testing.T) {
	srv, tok, circleID := fullArchiveCircle(t)
	link := startMove(t, srv, tok, circleID)
	key := link[strings.LastIndex(link, "/")+1:]
	big := append([]byte(`{"dest_url":"https://other.example","x":"`), bytes.Repeat([]byte("a"), 1<<20+1)...)

	call := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(big))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Move "+key)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}
	for _, path := range []string{"/api/v1/move/claim", "/api/v1/move/accepted"} {
		if rec := call(path); rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body.String())
		}
	}
}
