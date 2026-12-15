package chronicle_test

import (
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

// Фото круга (C239): ставится и убирается PatchCircle'ом, строка в ленту —
// service-событием; повтор того же значения строки не даёт.
func TestPatchCircleAvatar(t *testing.T) {
	e := newTestEnv(t)
	circle := e.createCircle("owner", "Аня", chronicle.DurationWindow(24 * time.Hour))
	e.seedBlob("photo-blob", "owner")

	set := "photo-blob"
	if err := e.ch.PatchCircle(e.ctx, circle.ID, "owner", chronicle.PatchCircleInput{AvatarBlobID: &set}, e.at(1)); err != nil {
		t.Fatalf("PatchCircle set: %v", err)
	}
	got, err := e.ch.CircleAvatarBlobID(e.ctx, circle.ID)
	if err != nil {
		t.Fatalf("CircleAvatarBlobID: %v", err)
	}
	if got != "photo-blob" {
		t.Fatalf("avatar = %q, want photo-blob", got)
	}

	// Повтор того же значения — без новой строки.
	if err := e.ch.PatchCircle(e.ctx, circle.ID, "owner", chronicle.PatchCircleInput{AvatarBlobID: &set}, e.at(2)); err != nil {
		t.Fatalf("PatchCircle repeat: %v", err)
	}

	cleared := ""
	if err := e.ch.PatchCircle(e.ctx, circle.ID, "owner", chronicle.PatchCircleInput{AvatarBlobID: &cleared}, e.at(3)); err != nil {
		t.Fatalf("PatchCircle clear: %v", err)
	}
	got, err = e.ch.CircleAvatarBlobID(e.ctx, circle.ID)
	if err != nil {
		t.Fatalf("CircleAvatarBlobID after clear: %v", err)
	}
	if got != "" {
		t.Fatalf("avatar after clear = %q", got)
	}

	var kinds []string
	rows, err := e.ch.DB().QueryContext(e.ctx, `SELECT event_type FROM events WHERE circle_id = ? AND event_type LIKE 'circle.avatar%' ORDER BY seq`, circle.ID)
	if err != nil {
		t.Fatalf("events: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			t.Fatal(err)
		}
		kinds = append(kinds, k)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(kinds) != 2 || kinds[0] != "circle.avatar_set" || kinds[1] != "circle.avatar_cleared" {
		t.Fatalf("events = %v, want [circle.avatar_set circle.avatar_cleared]", kinds)
	}
}
