package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/api"
)

func TestIdentityProfile(t *testing.T) {
	srv, caps, ch, blobs := setupAPI(t)
	ownerTok, ownerID := registerSession(t, srv, caps, "anya@example.com")

	// Валидный blob для обложки — вставка напрямую с файлом на диск.
	coverBlobID := "cover-blob-id"
	if _, err := ch.DB().ExecContext(t.Context(), `
		INSERT INTO blobs (id, account_id, sha256, size_bytes, mime_type, storage_path, status, created_at)
		VALUES (?, ?, '', 1, 'image/png', ?, 'complete', '1970-01-01T00:00:00Z')
	`, coverBlobID, ownerID, coverBlobID); err != nil {
		t.Fatalf("insert blob: %v", err)
	}
	if err := os.WriteFile(filepath.Join(blobs.Dir(), coverBlobID), []byte("x"), 0o600); err != nil {
		t.Fatalf("write blob file: %v", err)
	}

	rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles", ownerTok, map[string]any{
		"name": "Круг", "owner_name": "Аня", "color": "ochre",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create circle: %d %s", rec.Code, rec.Body.String())
	}
	circleID := jsonStr(t, rec, "id")

	bobTok := acceptInvite(t, srv, caps, createInvite(t, srv, circleID, ownerTok), "bob@example.com", "Боб")

	// Аня пишет две записи, Боб — одну. ID последней записи Ани — для удаления.
	rec = post(t, srv, circleID, ownerTok, "первая")
	if rec.Code != http.StatusCreated {
		t.Fatalf("post anya 1: %d %s", rec.Code, rec.Body.String())
	}
	anyaPostID := jsonStr(t, rec, "id")
	rec = post(t, srv, circleID, ownerTok, "вторая")
	if rec.Code != http.StatusCreated {
		t.Fatalf("post anya 2: %d %s", rec.Code, rec.Body.String())
	}
	rec = post(t, srv, circleID, bobTok, "пост Боба")
	if rec.Code != http.StatusCreated {
		t.Fatalf("post bob: %d %s", rec.Code, rec.Body.String())
	}

	rec = doGET(t, srv, "/api/v1/circles/"+circleID+"/members", ownerTok)
	if rec.Code != http.StatusOK {
		t.Fatalf("members: %d %s", rec.Code, rec.Body.String())
	}
	var members struct {
		Members []map[string]any `json:"members"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &members); err != nil {
		t.Fatalf("unmarshal members: %v", err)
	}
	bobID := ""
	anyaID := ""
	for _, m := range members.Members {
		switch m["name"] {
		case "Боб":
			bobID = m["identity_id"].(string)
		case "Аня":
			anyaID = m["identity_id"].(string)
		}
	}
	if bobID == "" || anyaID == "" {
		t.Fatalf("not found: bob=%q anya=%q", bobID, anyaID)
	}

	type prof struct {
		Name        string `json:"name"`
		Email       string `json:"email"`
		PostCount   int    `json:"post_count"`
		LastPostAt  string `json:"last_post_at"`
		JoinedAt    string `json:"joined_at"`
		IsSelf      bool   `json:"is_self"`
		AvatarBlobID string `json:"avatar_blob_id"`
		CoverBlobID  string `json:"cover_blob_id"`
	}
	getProf := func(tok, identityID string) prof {
		rec = doGET(t, srv, "/api/v1/circles/"+circleID+"/profile/"+identityID, tok)
		if rec.Code != http.StatusOK {
			t.Fatalf("profile: %d %s", rec.Code, rec.Body.String())
		}
		var out struct {
			Profile prof `json:"profile"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal profile: %v", err)
		}
		return out.Profile
	}

	// Профиль Боба через Аню: email виден, 1 запись, не自分.
	b := getProf(ownerTok, bobID)
	if b.Name != "Боб" {
		t.Fatalf("name: %q", b.Name)
	}
	if b.Email != "bob@example.com" {
		t.Fatalf("email: %q", b.Email)
	}
	if b.PostCount != 1 {
		t.Fatalf("post_count: %d", b.PostCount)
	}
	if b.LastPostAt == "" {
		t.Fatal("last_post_at empty")
	}
	if b.IsSelf {
		t.Fatal("anya viewing bob: is_self should be false")
	}

	// Боб смотрит себя: is_self = true.
	b = getProf(bobTok, bobID)
	if !b.IsSelf {
		t.Fatal("bob viewing self: is_self should be true")
	}

	// Боб смотрит Аню: email виден, 2 записи, не自分.
	a := getProf(bobTok, anyaID)
	if a.Email != "anya@example.com" {
		t.Fatalf("anya email: %q", a.Email)
	}
	if a.PostCount != 2 {
		t.Fatalf("anya post_count: %d", a.PostCount)
	}
	if a.IsSelf {
		t.Fatal("bob viewing anya: is_self should be false")
	}

	// Обложка: чужая — запрет, своя — ок, читается из профиля.
	rec = doJSON(t, srv, http.MethodPut, "/api/v1/circles/"+circleID+"/profile/cover", bobTok, map[string]any{
		"cover_blob_id": coverBlobID,
	})
	if rec.Code == http.StatusOK {
		t.Fatal("bob setting anya's cover should be forbidden")
	}

	rec = doJSON(t, srv, http.MethodPut, "/api/v1/circles/"+circleID+"/profile/cover", ownerTok, map[string]any{
		"cover_blob_id": coverBlobID,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("anya cover: %d %s", rec.Code, rec.Body.String())
	}
		a = getProf(ownerTok, anyaID)
		if a.CoverBlobID != coverBlobID {
			t.Fatalf("cover not stored: %q", a.CoverBlobID)
		}

	// Удаление записи убирает last_post_at у Ани.
	rec = doJSON(t, srv, http.MethodDelete, "/api/v1/circles/"+circleID+"/posts/"+anyaPostID, ownerTok, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete post: %d %s", rec.Code, rec.Body.String())
	}
	a = getProf(bobTok, anyaID)
	if a.PostCount != 1 {
		t.Fatalf("anya post_count after delete: %d", a.PostCount)
	}
	if a.LastPostAt == "" {
		t.Fatal("anya last_post_at empty after deleting one of two posts")
	}
}

func post(t *testing.T, srv *api.Server, circleID, tok, body string) *httptest.ResponseRecorder {
	t.Helper()
	return doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/posts", tok, map[string]any{
		"body":        body,
		"entry_date":  "2026-08-30",
		"captured_at": "2026-08-30T12:00:00Z",
	})
}

func createInvite(t *testing.T, srv *api.Server, circleID, tok string) string {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/invites", tok, map[string]any{
		"kind": "single", "ttl_sec": 3600,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("invite: %d %s", rec.Code, rec.Body.String())
	}
	return jsonStr(t, rec, "token")
}
