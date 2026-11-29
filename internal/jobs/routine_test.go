package jobs_test

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/auth"
	"gitea.mixdep.ru/mix/wynd/internal/jobs"
	"gitea.mixdep.ru/mix/wynd/internal/store"
	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

func openDB(t *testing.T) *store.SQLite {
	t.Helper()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st.(*store.SQLite)
}

func insertAccount(t *testing.T, db *store.SQLite, id, email, created string) {
	t.Helper()
	_, err := db.DB().ExecContext(t.Context(), `
		INSERT INTO accounts (id, email, created_at) VALUES (?, ?, ?)
	`, id, email, created)
	if err != nil {
		t.Fatal(err)
	}
}

func TestRunDailyRoutineCleansTargets(t *testing.T) {
	st := openDB(t)
	ctx := context.Background()
	blobsDir := t.TempDir()
	now := time.Date(2026, 8, 30, 12, 0, 0, 0, time.UTC)
	old := now.Add(-48 * time.Hour).Format(time.RFC3339Nano)
	emptyOld := now.Add(-31 * 24 * time.Hour).Format(time.RFC3339Nano)
	soon := now.Add(-time.Hour).Format(time.RFC3339Nano)

	insertAccount(t, st, "admin", auth.AdminSentinelEmail, old)
	insertAccount(t, st, "empty", "empty@test.local", emptyOld)
	insertAccount(t, st, "ex-member", "ex@test.local", emptyOld)
	insertAccount(t, st, "member", "member@test.local", old)

	_, err := st.DB().ExecContext(ctx, `
		INSERT INTO circles (id, name, owner_account_id, created_at, updated_at)
		VALUES ('c1', 'Test', 'member', ?, ?)
	`, old, old)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO identities (id, circle_id, account_id, created_at)
		VALUES ('id1', 'c1', 'member', ?)
	`, old)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO memberships (id, circle_id, account_id, identity_id, status, created_at, updated_at)
		VALUES ('m1', 'c1', 'member', 'id1', 'active', ?, ?)
	`, old, old)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO identities (id, circle_id, account_id, created_at)
		VALUES ('id2', 'c1', NULL, ?)
	`, old)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO memberships (id, circle_id, account_id, identity_id, status, created_at, updated_at)
		VALUES ('m2', 'c1', 'ex-member', 'id2', 'gone', ?, ?)
	`, emptyOld, emptyOld)
	if err != nil {
		t.Fatal(err)
	}

	orphRel := "aa/orphan"
	orphPath := filepath.Join(blobsDir, filepath.FromSlash(orphRel))
	if err := os.MkdirAll(filepath.Dir(orphPath), 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(orphPath, []byte("orphan"), 0o640); err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO blobs (id, account_id, sha256, size_bytes, mime_type, storage_path, status, created_at)
		VALUES ('blob-orphan', 'member', 'deadbeef', 6, 'text/plain', ?, 'complete', ?)
	`, orphRel, old)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO blobs (id, account_id, sha256, size_bytes, mime_type, storage_path, status, created_at)
		VALUES ('blob-fresh', 'member', 'deadbeef', 6, 'text/plain', 'bb/fresh', 'complete', ?)
	`, soon)
	if err != nil {
		t.Fatal(err)
	}

	uploadsDir := filepath.Join(blobsDir, ".uploads")
	if err := os.MkdirAll(uploadsDir, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(uploadsDir, "sess-old.part"), []byte("x"), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(uploadsDir, "sess-new.part"), []byte("y"), 0o640); err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO upload_sessions (id, account_id, expected_size, mime_type, received_bytes, expires_at, created_at)
		VALUES
			('sess-old', 'member', 1, 'text/plain', 0, ?, ?),
			('sess-new', 'member', 1, 'text/plain', 0, ?, ?)
	`, now.Add(-time.Hour).Format(time.RFC3339Nano), old,
		now.Add(time.Hour).Format(time.RFC3339Nano), soon)
	if err != nil {
		t.Fatal(err)
	}

	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO invites (id, token, kind, max_uses, uses, expires_at, created_at)
		VALUES
			('inv-old', 'tok-old', 'single', 1, 0, ?, ?),
			('inv-new', 'tok-new', 'single', 1, 0, ?, ?)
	`, now.Add(-time.Hour).Format(time.RFC3339Nano), old,
		now.Add(time.Hour).Format(time.RFC3339Nano), soon)
	if err != nil {
		t.Fatal(err)
	}

	counts, err := jobs.RunDailyRoutine(ctx, st.DB(), blobsDir, now)
	if err != nil {
		t.Fatal(err)
	}
	if counts.OrphanedBlobs != 1 || counts.AbandonedUploads != 1 || counts.EmptyAccounts != 1 || counts.ExpiredInvites != 1 {
		t.Fatalf("counts: %+v", counts)
	}
	if _, err := os.Stat(orphPath); !os.IsNotExist(err) {
		t.Fatalf("orphan file still exists: %v", err)
	}
	if _, err := os.Stat(filepath.Join(uploadsDir, "sess-old.part")); !os.IsNotExist(err) {
		t.Fatalf("old upload part still exists: %v", err)
	}

	var lastRoutine string
	if err := st.DB().QueryRowContext(ctx, `SELECT last_routine_at FROM instance_settings WHERE id = 1`).Scan(&lastRoutine); err != nil {
		t.Fatal(err)
	}
	if lastRoutine == "" {
		t.Fatal("last_routine_at not updated")
	}

	var emptyDeleted sql.NullString
	if err := st.DB().QueryRowContext(ctx, `SELECT deleted_at FROM accounts WHERE id = 'empty'`).Scan(&emptyDeleted); err != nil {
		t.Fatal(err)
	}
	if !emptyDeleted.Valid || emptyDeleted.String == "" {
		t.Fatal("empty account should be soft-deleted, not removed")
	}

	var exDeleted sql.NullString
	if err := st.DB().QueryRowContext(ctx, `SELECT deleted_at FROM accounts WHERE id = 'ex-member'`).Scan(&exDeleted); err != nil {
		t.Fatal(err)
	}
	if exDeleted.Valid {
		t.Fatal("account with membership history should not be auto-deleted")
	}
}

// Инвариант (TIME-1): метки фиксированной ширины сравниваются как строки в том
// же порядке, что и во времени, поэтому загрузка, истёкшая в начале секунды,
// выметается в её середине — без сдвига границы, который стоял здесь раньше.
func TestRunDailyRoutineExpiresUploadInSameSecond(t *testing.T) {
	st := openDB(t)
	ctx := context.Background()
	now := time.Date(2026, 8, 30, 12, 0, 0, 500000000, time.UTC)
	expires := xtime.Format(time.Date(2026, 8, 30, 12, 0, 0, 0, time.UTC))

	_, err := st.DB().ExecContext(ctx, `
		INSERT INTO accounts (id, email, created_at) VALUES ('member', 'member@test.local', ?)
	`, expires)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().ExecContext(ctx, `
		INSERT INTO upload_sessions (id, account_id, expected_size, mime_type, received_bytes, expires_at, created_at)
		VALUES ('sess-exp', 'member', 1, 'text/plain', 0, ?, ?)
	`, expires, expires)
	if err != nil {
		t.Fatal(err)
	}

	counts, err := jobs.RunDailyRoutine(ctx, st.DB(), t.TempDir(), now)
	if err != nil {
		t.Fatal(err)
	}
	if counts.AbandonedUploads != 1 {
		t.Fatalf("abandoned uploads: %+v", counts)
	}
}

// Инвариант (SEC-9, аудит 2026-09-22): суточная рутина — страховка к уборке
// по месту. Она снимает отложенные вступления с вышедшим сроком и отзывает
// ссылки, чей автор заблокирован или больше не пишет в круг.
func TestRunDailyRoutineClearsStaleJoinsAndInvites(t *testing.T) {
	st := openDB(t)
	ctx := context.Background()
	now := time.Date(2026, 8, 30, 12, 0, 0, 0, time.UTC)
	old := xtime.Format(now.Add(-48 * time.Hour))
	expired := xtime.Format(now.Add(-time.Hour))
	future := xtime.Format(now.Add(48 * time.Hour))

	insertAccount(t, st, "owner", "owner@test.local", old)
	insertAccount(t, st, "blocked", "blocked@test.local", old)
	mustExec(t, st, `UPDATE accounts SET blocked = 1 WHERE id = 'blocked'`)
	mustExec(t, st, `INSERT INTO circles (id, name, owner_account_id, created_at, updated_at)
		VALUES ('c1', 'Семья', 'owner', ?, ?)`, old, old)

	// Ссылка заблокированного и ссылка бывшего участника — обе живые по срокам.
	mustExec(t, st, `INSERT INTO invites (id, token, circle_id, kind, max_uses, uses, expires_at, created_by_account_id, created_at)
		VALUES ('inv-blocked', 'tok-b', 'c1', 'multi', 5, 0, ?, 'blocked', ?)`, future, old)
	mustExec(t, st, `INSERT INTO invites (id, token, circle_id, kind, max_uses, uses, expires_at, created_by_account_id, created_at)
		VALUES ('inv-gone', 'tok-g', 'c1', 'multi', 5, 0, ?, 'owner', ?)`, future, old)

	// Отложенное вступление с вышедшим сроком.
	insertAccount(t, st, "guest", "guest@test.local", old)
	mustExec(t, st, `INSERT INTO pending_circle_joins (account_id, circle_id, created_at, expires_at, invite_id)
		VALUES ('guest', 'c1', ?, ?, 'inv-gone')`, old, expired)

	counts, err := jobs.RunDailyRoutine(ctx, st.DB(), t.TempDir(), now)
	if err != nil {
		t.Fatalf("RunDailyRoutine: %v", err)
	}
	if counts.StaleInvites != 2 {
		t.Fatalf("отозвано ссылок: %d, ожидалось 2 (%+v)", counts.StaleInvites, counts)
	}
	if counts.StalePendingJoins != 1 {
		t.Fatalf("снято вступлений: %d, ожидалось 1", counts.StalePendingJoins)
	}
	var live int
	if err := st.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM invites WHERE revoked_at IS NULL`).Scan(&live); err != nil {
		t.Fatal(err)
	}
	if live != 0 {
		t.Fatalf("живых ссылок осталось %d", live)
	}
	var joins int
	if err := st.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM pending_circle_joins`).Scan(&joins); err != nil {
		t.Fatal(err)
	}
	if joins != 0 {
		t.Fatalf("отложенных вступлений осталось %d", joins)
	}
}

// Инвариант (аудит 2026-11-29, № 4): если файл просроченной загрузки удалить
// не удалось, строка сессии не теряется — иначе обход по префиксам уже не
// узнает этот `.part`, и место останется занятым навсегда. Второй проход
// после устранения причины освобождает и файл, и строку.
func TestRunDailyRoutineRetriesBlockedUpload(t *testing.T) {
	st := openDB(t)
	ctx := context.Background()
	blobsDir := t.TempDir()
	now := time.Date(2026, 8, 30, 12, 0, 0, 0, time.UTC)
	old := xtime.Format(now.Add(-48 * time.Hour))

	insertAccount(t, st, "member", "member@test.local", xtime.Format(now))
	mustExec(t, st, `INSERT INTO upload_sessions (id, account_id, expected_size, mime_type, received_bytes, expires_at, created_at)
		VALUES ('sess-blocked', 'member', 1, 'text/plain', 0, ?, ?)`, xtime.Format(now.Add(-time.Hour)), old)

	uploadsDir := filepath.Join(blobsDir, ".uploads")
	if err := os.MkdirAll(uploadsDir, 0o750); err != nil {
		t.Fatal(err)
	}
	// Непустой каталог на месте `.part`: os.Remove отказывает на всех ОС.
	blocker := filepath.Join(uploadsDir, "sess-blocked.part")
	if err := os.MkdirAll(blocker, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(blocker, "keep"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}

	counts, err := jobs.RunDailyRoutine(ctx, st.DB(), blobsDir, now)
	if err == nil {
		t.Fatal("ожидалась ошибка удаления файла")
	}
	if counts.AbandonedUploads != 0 {
		t.Fatalf("сессия учтена удалённой: %+v", counts)
	}
	var rows int
	if err := st.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM upload_sessions WHERE id = 'sess-blocked'`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 1 {
		t.Fatalf("строка сессии потеряна: %d", rows)
	}

	if err := os.RemoveAll(blocker); err != nil {
		t.Fatal(err)
	}
	counts, err = jobs.RunDailyRoutine(ctx, st.DB(), blobsDir, now)
	if err != nil {
		t.Fatal(err)
	}
	if counts.AbandonedUploads != 1 {
		t.Fatalf("повтор не освободил загрузку: %+v", counts)
	}
	if err := st.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM upload_sessions WHERE id = 'sess-blocked'`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 0 {
		t.Fatalf("строка сессии осталась: %d", rows)
	}
}
