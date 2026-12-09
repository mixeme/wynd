package push_test

import (
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/push"
)

func TestJournalAppendAndSince(t *testing.T) {
	svc := newPushService(t)
	ctx := t.Context()
	now := time.Now().UTC()

	// Журнал ведётся и без VAPID-ключей и без подписок: встроенный канал не
	// зависит от Web Push.
	id1, err := svc.AppendSignal(ctx, "acc", push.Signal{Type: "post", CircleID: "c1"}, now)
	if err != nil {
		t.Fatalf("append 1: %v", err)
	}
	id2, err := svc.AppendSignal(ctx, "acc", push.Signal{Type: "comment", CircleID: "c1", PostID: "p1"}, now)
	if err != nil {
		t.Fatalf("append 2: %v", err)
	}
	if id2 <= id1 {
		t.Fatalf("cursor not growing: %d then %d", id1, id2)
	}

	got, err := svc.SignalsSince(ctx, "acc", 0, 0)
	if err != nil {
		t.Fatalf("since 0: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("want 2 signals, got %d", len(got))
	}
	if got[0].ID != id1 || got[0].Signal.Type != "post" {
		t.Fatalf("first signal: id %d type %q", got[0].ID, got[0].Signal.Type)
	}
	if got[1].ID != id2 || got[1].Signal.PostID != "p1" {
		t.Fatalf("second signal: id %d post %q", got[1].ID, got[1].Signal.PostID)
	}

	// Курсор: только сигналы после id1.
	after, err := svc.SignalsSince(ctx, "acc", id1, 0)
	if err != nil {
		t.Fatalf("since id1: %v", err)
	}
	if len(after) != 1 || after[0].ID != id2 {
		t.Fatalf("after id1: want only %d, got %d", id2, len(after))
	}

	// Чужой аккаунт своего не видит.
	other, err := svc.SignalsSince(ctx, "bob", 0, 0)
	if err != nil {
		t.Fatalf("since bob: %v", err)
	}
	if len(other) != 0 {
		t.Fatalf("bob sees %d signals, want 0", len(other))
	}
}

func TestJournalLatestSignalID(t *testing.T) {
	svc := newPushService(t)
	ctx := t.Context()
	now := time.Now().UTC()

	// Пустой журнал — максимум 0: первая установка ставит курсор на 0.
	latest, err := svc.LatestSignalID(ctx, "acc")
	if err != nil {
		t.Fatalf("latest empty: %v", err)
	}
	if latest != 0 {
		t.Fatalf("latest empty: got %d, want 0", latest)
	}

	id, err := svc.AppendSignal(ctx, "acc", push.Signal{Type: "post"}, now)
	if err != nil {
		t.Fatal(err)
	}
	latest, err = svc.LatestSignalID(ctx, "acc")
	if err != nil {
		t.Fatalf("latest: %v", err)
	}
	if latest != id {
		t.Fatalf("latest: got %d, want %d", latest, id)
	}
}

func TestJournalDeleteBefore(t *testing.T) {
	svc := newPushService(t)
	ctx := t.Context()
	now := time.Now().UTC()

	if _, err := svc.AppendSignal(ctx, "acc", push.Signal{Type: "post"}, now); err != nil {
		t.Fatal(err)
	}
	// Граница позже сигнала — сигнал удаляется.
	n, err := svc.DeleteSignalsBefore(ctx, now.Add(time.Hour))
	if err != nil {
		t.Fatalf("delete before: %v", err)
	}
	if n != 1 {
		t.Fatalf("deleted %d, want 1", n)
	}
	got, err := svc.SignalsSince(ctx, "acc", 0, 0)
	if err != nil {
		t.Fatalf("since after delete: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("after delete: %d signals left, want 0", len(got))
	}
}

func TestJournalRejectsInvalid(t *testing.T) {
	svc := newPushService(t)
	ctx := t.Context()
	now := time.Now().UTC()

	if _, err := svc.AppendSignal(ctx, "", push.Signal{Type: "post"}, now); err == nil {
		t.Fatal("append empty account: want error")
	}
	if _, err := svc.AppendSignal(ctx, "acc", push.Signal{Type: ""}, now); err == nil {
		t.Fatal("append empty type: want error")
	}
}
