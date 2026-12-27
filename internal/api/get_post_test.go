package api_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Порция ленты мала по умолчанию (FeedPageLimit), старшее отдаётся по курсору,
// а одна запись (в том числе старше первой порции) доступна отдельным GET и
// не читается посторонним и после удаления.
func TestFeedSmallPageAndGetPost(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	ownerTok, _, circleID, _ := circleWithMember(t, srv, caps)

	var oldestID string
	for i := 0; i < 60; i++ {
		rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/posts", ownerTok, map[string]any{
			"body": fmt.Sprintf("запись %d", i), "entry_date": "2026-08-30",
		})
		if rec.Code != http.StatusCreated {
			t.Fatalf("создание %d: %d %s", i, rec.Code, rec.Body.String())
		}
		if i == 0 {
			oldestID = jsonStr(t, rec, "id")
		}
	}

	type feedResp struct {
		Posts []struct {
			ID   string `json:"id"`
			Body string `json:"body"`
		} `json:"posts"`
		NextBefore string `json:"next_before"`
	}
	decodeFeed := func(rec *httptest.ResponseRecorder) feedResp {
		t.Helper()
		if rec.Code != http.StatusOK {
			t.Fatalf("feed: %d %s", rec.Code, rec.Body.String())
		}
		var out feedResp
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	first := decodeFeed(doGET(t, srv, "/api/v1/circles/"+circleID+"/feed", ownerTok))
	if len(first.Posts) != 50 || first.NextBefore == "" {
		t.Fatalf("первая порция: %d записей, next_before=%q", len(first.Posts), first.NextBefore)
	}
	second := decodeFeed(doGET(t, srv, "/api/v1/circles/"+circleID+"/feed?before="+first.NextBefore, ownerTok))
	if len(second.Posts) != 10 || second.NextBefore != "" {
		t.Fatalf("вторая порция: %d записей, next_before=%q", len(second.Posts), second.NextBefore)
	}

	rec := doGET(t, srv, "/api/v1/circles/"+circleID+"/posts/"+oldestID, ownerTok)
	if rec.Code != http.StatusOK || jsonStr(t, rec, "id") != oldestID || jsonStr(t, rec, "body") != "запись 0" {
		t.Fatalf("одна запись: %d %s", rec.Code, rec.Body.String())
	}

	// Посторонний не читает запись; член круга — читает; после удаления — 404.
	strangerTok, _ := registerSession(t, srv, caps, "stranger-getpost@example.com")
	rec = doGET(t, srv, "/api/v1/circles/"+circleID+"/posts/"+oldestID, strangerTok)
	if rec.Code != http.StatusForbidden && rec.Code != http.StatusNotFound {
		t.Fatalf("посторонний: %d %s", rec.Code, rec.Body.String())
	}
	if rec = doGET(t, srv, "/api/v1/circles/"+circleID+"/posts/01NONEXISTENT", ownerTok); rec.Code != http.StatusNotFound {
		t.Fatalf("несуществующая: %d", rec.Code)
	}
	if rec = doJSON(t, srv, http.MethodDelete, "/api/v1/circles/"+circleID+"/posts/"+oldestID, ownerTok, nil); rec.Code != http.StatusOK && rec.Code != http.StatusNoContent {
		t.Fatalf("удаление: %d %s", rec.Code, rec.Body.String())
	}
	if rec = doGET(t, srv, "/api/v1/circles/"+circleID+"/posts/"+oldestID, ownerTok); rec.Code != http.StatusNotFound {
		t.Fatalf("удалённая: %d %s", rec.Code, rec.Body.String())
	}
}
