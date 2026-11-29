package jobs

import (
	"context"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/store"
	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

// Инвариант (аудит 2026-11-29, № 1): очистка пустой учётки не блокирует
// человека, который вступил в круг между выборкой и записью. Повторное
// условие «нет членства» в самом UPDATE даёт ровно то же состояние, что и
// вступление после SELECT: к моменту записи членство уже есть.
func TestCleanEmptyAccountKeepsNewMember(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	db := st.(*store.SQLite)
	ctx := context.Background()
	old := xtime.Format(time.Now().Add(-48 * time.Hour))

	execInternal(t, db, `INSERT INTO accounts (id, email, created_at) VALUES ('newbie', 'newbie@test.local', ?)`, old)
	execInternal(t, db, `INSERT INTO circles (id, name, owner_account_id, created_at, updated_at)
		VALUES ('c1', 'Test', 'newbie', ?, ?)`, old, old)
	execInternal(t, db, `INSERT INTO identities (id, circle_id, account_id, created_at)
		VALUES ('id1', 'c1', 'newbie', ?)`, old)
	execInternal(t, db, `INSERT INTO memberships (id, circle_id, account_id, identity_id, status, created_at, updated_at)
		VALUES ('m1', 'c1', 'newbie', 'id1', 'active', ?, ?)`, old, old)
	execInternal(t, db, `INSERT INTO sessions (token_hash, account_id, kind, expires_at, created_at)
		VALUES ('h1', 'newbie', 'participant', ?, ?)`, old, old)

	deleted, err := cleanEmptyAccount(ctx, db.DB(), "newbie", xtime.Format(time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	if deleted {
		t.Fatal("учётка с членством не должна очищаться")
	}
	var email string
	var blocked int
	var deletedAt any
	if err := db.DB().QueryRowContext(ctx,
		`SELECT email, blocked, deleted_at FROM accounts WHERE id = 'newbie'`).Scan(&email, &blocked, &deletedAt); err != nil {
		t.Fatal(err)
	}
	if email != "newbie@test.local" || blocked != 0 || deletedAt != nil {
		t.Fatalf("учётка изменена: email=%q blocked=%d deleted_at=%v", email, blocked, deletedAt)
	}
	var sessions int
	if err := db.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sessions WHERE account_id = 'newbie'`).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 1 {
		t.Fatalf("сессии участника отозваны: %d", sessions)
	}
}

// Инвариант: действительно пустая учётка удаляется вместе со своими сессиями,
// повторный вызов ничего не меняет (RowsAffected=0), а сбой отзыва сессий
// откатывает блокировку — учётка не остаётся заблокированной с живым входом.
func TestCleanEmptyAccountAtomic(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	db := st.(*store.SQLite)
	ctx := context.Background()
	old := xtime.Format(time.Now().Add(-48 * time.Hour))

	execInternal(t, db, `INSERT INTO accounts (id, email, created_at) VALUES ('empty', 'empty@test.local', ?)`, old)
	execInternal(t, db, `INSERT INTO accounts (id, email, created_at) VALUES ('broken', 'broken@test.local', ?)`, old)
	execInternal(t, db, `INSERT INTO sessions (token_hash, account_id, kind, expires_at, created_at)
		VALUES ('h-empty', 'empty', 'participant', ?, ?)`, old, old)
	execInternal(t, db, `INSERT INTO sessions (token_hash, account_id, kind, expires_at, created_at)
		VALUES ('h-admin', 'empty', 'admin', ?, ?)`, old, old)

	deletedAt := xtime.Format(time.Now())
	deleted, err := cleanEmptyAccount(ctx, db.DB(), "empty", deletedAt)
	if err != nil {
		t.Fatal(err)
	}
	if !deleted {
		t.Fatal("пустая учётка должна очищаться")
	}
	var blocked int
	var email string
	if err := db.DB().QueryRowContext(ctx,
		`SELECT blocked, email FROM accounts WHERE id = 'empty'`).Scan(&blocked, &email); err != nil {
		t.Fatal(err)
	}
	if blocked != 1 || email != "deleted+empty@wynd.local" {
		t.Fatalf("учётка не заблокирована: blocked=%d email=%q", blocked, email)
	}
	var participant int
	if err := db.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sessions WHERE account_id = 'empty' AND kind = 'participant'`).Scan(&participant); err != nil {
		t.Fatal(err)
	}
	if participant != 0 {
		t.Fatalf("сессии участника остались: %d", participant)
	}
	// Административный вход не относится к очистке пустых участников.
	var admin int
	if err := db.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sessions WHERE account_id = 'empty' AND kind = 'admin'`).Scan(&admin); err != nil {
		t.Fatal(err)
	}
	if admin != 1 {
		t.Fatalf("административный вход затронут: %d", admin)
	}

	deleted, err = cleanEmptyAccount(ctx, db.DB(), "empty", deletedAt)
	if err != nil || deleted {
		t.Fatalf("повторная очистка: deleted=%v err=%v", deleted, err)
	}

	// Отзыв сессий невозможен — транзакция обязана откатить блокировку.
	execInternal(t, db, `DROP TABLE sessions`)
	deleted, err = cleanEmptyAccount(ctx, db.DB(), "broken", deletedAt)
	if err == nil || deleted {
		t.Fatalf("ожидалась ошибка отзыва сессий: deleted=%v err=%v", deleted, err)
	}
	var brokenBlocked int
	var brokenDeleted any
	if err := db.DB().QueryRowContext(ctx,
		`SELECT blocked, deleted_at FROM accounts WHERE id = 'broken'`).Scan(&brokenBlocked, &brokenDeleted); err != nil {
		t.Fatal(err)
	}
	if brokenBlocked != 0 || brokenDeleted != nil {
		t.Fatalf("откат не сработал: blocked=%d deleted_at=%v", brokenBlocked, brokenDeleted)
	}
}

func execInternal(t *testing.T, db *store.SQLite, query string, args ...any) {
	t.Helper()
	if _, err := db.DB().ExecContext(context.Background(), query, args...); err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}
