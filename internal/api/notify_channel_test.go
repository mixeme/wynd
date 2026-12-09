package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/api"
	"gitea.mixdep.ru/mix/wynd/internal/push"
)

// Встроенный канал уведомлений (план 76): журнал сигналов на сервере и два
// эндпоинта — pull (pending) и FGS (stream). Сигнал пишется в журнал в точках
// рассылки (recordSignal); здесь проверяется отдача журнала клиенту.

func TestNotifyPendingLatestForFirstInstall(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	token, _ := registerSession(t, srv, caps, "notify-latest@example.com")

	// Без since — только максимум: первая установка ставит курсор на него.
	rec := doJSON(t, srv, http.MethodGet, "/api/v1/notify/pending", token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("pending: %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Latest  int64         `json:"latest"`
		Signals []interface{} `json:"signals"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.Latest != 0 {
		t.Fatalf("latest on empty journal: got %d, want 0", out.Latest)
	}
	if len(out.Signals) != 0 {
		t.Fatalf("first install: got %d signals, want none", len(out.Signals))
	}
}

func TestNotifyPendingReturnsSignalsAfterCursor(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	token, accountID := registerSession(t, srv, caps, "notify-pull@example.com")
	ctx := t.Context()

	// Два сигнала в журнал напрямую: проверяется эндпоинт, а не рассылка.
	if _, err := srv.Push.AppendSignal(ctx, accountID, push.Signal{Type: "post", CircleID: "c1", Title: "Уют"}, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	id2, err := srv.Push.AppendSignal(ctx, accountID, push.Signal{Type: "comment", CircleID: "c1", PostID: "p1"}, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}

	rec := doJSON(t, srv, http.MethodGet, "/api/v1/notify/pending?since=0", token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("pending: %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Signals []struct {
			ID     int64 `json:"id"`
			Signal struct {
				Type  string `json:"type"`
				Circle string `json:"circle_id"`
				Post  string `json:"post_id"`
				Title string `json:"title"`
			} `json:"signal"`
		} `json:"signals"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Signals) != 2 {
		t.Fatalf("signals: got %d, want 2", len(out.Signals))
	}
	if out.Signals[0].Signal.Type != "post" || out.Signals[0].Signal.Title != "Уют" {
		t.Fatalf("first: %+v", out.Signals[0].Signal)
	}
	if out.Signals[1].ID != id2 || out.Signals[1].Signal.Post != "p1" {
		t.Fatalf("second: id %d post %q", out.Signals[1].ID, out.Signals[1].Signal.Post)
	}

	// Курсор на первый сигнал — остаётся только второй.
	rec = doJSON(t, srv, http.MethodGet, "/api/v1/notify/pending?since="+strconv.FormatInt(out.Signals[0].ID, 10), token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("pending since: %d %s", rec.Code, rec.Body.String())
	}
	var after struct {
		Signals []struct {
			ID int64 `json:"id"`
		} `json:"signals"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &after); err != nil {
		t.Fatal(err)
	}
	if len(after.Signals) != 1 || after.Signals[0].ID != id2 {
		t.Fatalf("after cursor: got %+v, want id %d", after.Signals, id2)
	}
}

func TestNotifyPendingRejectsBadCursor(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	token, _ := registerSession(t, srv, caps, "notify-bad@example.com")
	for _, since := range []string{"abc", "-1"} {
		rec := doJSON(t, srv, http.MethodGet, "/api/v1/notify/pending?since="+since, token, nil)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("since %q: got %d, want 400", since, rec.Code)
		}
	}
}

func TestNotifyPendingRequiresSession(t *testing.T) {
	srv, _, _, _ := setupAPI(t)
	rec := doJSON(t, srv, http.MethodGet, "/api/v1/notify/pending", "", nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("no session: got %d, want 403", rec.Code)
	}
}

// openNotifyStream открывает поток /api/v1/notify/stream и читает его, пока не
// кончится срок. Возвращает всё, что пришло: hello, пачку, живые notify.
func openNotifyStream(t *testing.T, srv *api.Server, token, since string, dur time.Duration) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), dur)
	defer cancel()
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/v1/notify/stream?since="+since, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "text/event-stream")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec.Body.String()
}

// FGS-режим: SSE-поток отдаёт hello с максимумом, пачку после курсора и живые
// сигналы рамкой event: notify. Первая запись (до открытия потока) приходит
// пачкой, вторая — живым кадром настоящей рассылки, как у /sync.
func TestNotifyStreamSendsBatchAndLive(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	ownerTok, _ := registerSession(t, srv, caps, "owner-stream@example.com")
	rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles", ownerTok, map[string]any{
		"name": "Семья", "owner_name": "Аня",
	})
	circleID := jsonStr(t, rec, "id")
	allowCircleMultiInvites(t, srv, circleID, ownerTok)
	inv := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/invites", ownerTok, map[string]any{
		"kind": "multi", "max_uses": 5, "ttl_sec": 7 * 86400,
	})
	bobTok := acceptInvite(t, srv, caps, jsonStr(t, inv, "token"), "bob-stream@example.com", "Боб")

	// Первая запись до открытия потока — придёт пачкой.
	if rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/posts", ownerTok, map[string]any{
		"body": "первая запись", "entry_date": "2026-11-22",
	}); rec.Code != http.StatusCreated {
		t.Fatalf("first post: %d %s", rec.Code, rec.Body.String())
	}
	// Ждём фоновой рассылки.
	time.Sleep(500 * time.Millisecond)

	// Поток открыт до второй записи: она идёт живым кадром.
	done := make(chan string, 1)
	go func() { done <- openNotifyStream(t, srv, bobTok, "0", 3*time.Second) }()
	time.Sleep(300 * time.Millisecond)
	if rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/posts", ownerTok, map[string]any{
		"body": "вторая запись", "entry_date": "2026-11-23",
	}); rec.Code != http.StatusCreated {
		t.Fatalf("second post: %d %s", rec.Code, rec.Body.String())
	}

	body := <-done
	if !strings.Contains(body, "event: hello") || !strings.Contains(body, `"latest":`) {
		t.Fatalf("no hello frame with latest:\n%s", body)
	}
	if !strings.Contains(body, "event: notify") || !strings.Contains(body, `"type":"post"`) {
		t.Fatalf("no notify frame:\n%s", body)
	}
}

// Рассылка пишет сигнал в журнал: новая запись круга доезжает до участника
// через pull, даже если у него нет Web Push-подписки.
func TestNotifyChannelJournalFilledByDispatch(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	ownerTok, _ := registerSession(t, srv, caps, "owner-journal@example.com")
	rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles", ownerTok, map[string]any{
		"name": "Семья", "owner_name": "Аня",
	})
	circleID := jsonStr(t, rec, "id")
	allowCircleMultiInvites(t, srv, circleID, ownerTok)
	inv := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/invites", ownerTok, map[string]any{
		"kind": "multi", "max_uses": 5, "ttl_sec": 7 * 86400,
	})
	bobTok := acceptInvite(t, srv, caps, jsonStr(t, inv, "token"), "bob-journal@example.com", "Боб")

	if rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/posts", ownerTok, map[string]any{
		"body": "привет из круга", "entry_date": "2026-11-22",
	}); rec.Code != http.StatusCreated {
		t.Fatalf("post: %d %s", rec.Code, rec.Body.String())
	}

	// Ждём фоновой рассылки (notifyWG), затем pull забирает сигнал.
	time.Sleep(500 * time.Millisecond)
	rec = doJSON(t, srv, http.MethodGet, "/api/v1/notify/pending?since=0", bobTok, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("pending: %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Signals []struct {
			Signal struct {
				Type   string `json:"type"`
				Circle string `json:"circle_id"`
			} `json:"signal"`
		} `json:"signals"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, s := range out.Signals {
		if s.Signal.Type == "post" && s.Signal.Circle == circleID {
			found = true
		}
	}
	if !found {
		t.Fatalf("bob journal has no post signal for %s:\n%s", circleID, rec.Body.String())
	}
}
