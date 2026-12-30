package store

import (
	"path/filepath"
	"testing"
)

// Миграция 0007 (FK pending_codes.invite_id → ON DELETE CASCADE) не должна
// зависеть от свежей установки: база 6 с уже висящим кодом входа по приглашению
// переводится, данные pending_codes сохраняются и затем удаляются каскадом вместе
// с приглашением. Без каскада DELETE FROM circles отказывается на FK.
func TestPendingCodesInviteCascadeOnDeleteCircle(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "wynd.db")
	s, err := openSQLite(fileDSN(path), true)
	if err != nil {
		t.Fatalf("openSQLite: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if err := migrate(s.db); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	if _, err := s.db.Exec(`
		INSERT INTO accounts (id, email, created_at) VALUES ('owner', 'owner@example.com', '2026-01-01T00:00:00Z');
		INSERT INTO circles (id, name, owner_account_id, created_at, updated_at)
		VALUES ('circle', 'Семья', 'owner', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
		INSERT INTO invites (id, token, circle_id, kind, max_uses, uses, expires_at, created_at)
		VALUES ('inv1', 'token1', 'circle', 'single', 1, 0, '2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z');
		INSERT INTO pending_codes (id, email, code_hash, attempts, client_ip, flow, invite_id, invite_name, account_id, expires_at, created_at)
		VALUES ('pc1', 'guest@example.com', 'hash', 0, '127.0.0.1', 'invite', 'inv1', 'Семья', NULL, '2026-01-03T00:00:00Z', '2026-01-01T00:00:00Z');
	`); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if _, err := s.db.Exec(`DELETE FROM circles WHERE id = 'circle'`); err != nil {
		t.Fatalf("удаление круга с висящим кодом по приглашению: %v", err)
	}
	var left int
	if err := s.db.QueryRow(`SELECT count(*) FROM invites WHERE id = 'inv1'`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("приглашение не удалось: %d, %v", left, err)
	}
	if err := s.db.QueryRow(`SELECT count(*) FROM pending_codes WHERE id = 'pc1'`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("pending_code не удалён каскадом: %d, %v", left, err)
	}
}

// Та же миграция на базе 6: схема поднимается, код входа по приглашению
// сохраняется и каскадом удаляется вместе с кругом.
func TestPendingCodesMigration0007UpgradesFrom6(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "wynd.db")
	s, err := openSQLite(fileDSN(path), true)
	if err != nil {
		t.Fatalf("openSQLite: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })

	// База 6: все миграции до 0007 включительно, отметки — как у рабочего сервера.
	migrations, err := loadMigrations()
	if err != nil {
		t.Fatalf("loadMigrations: %v", err)
	}
	if _, err := s.db.Exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		t.Fatalf("schema_migrations: %v", err)
	}
	for _, m := range migrations {
		if m.version > 6 {
			break
		}
		if err := applyMigration(s.db, m); err != nil {
			t.Fatalf("apply %s: %v", m.name, err)
		}
	}
	var six int
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&six); err != nil {
		t.Fatal(err)
	}
	if six != 6 {
		t.Fatalf("база должна быть 6, получено %d", six)
	}
	if _, err := s.db.Exec(`
		INSERT INTO accounts (id, email, created_at) VALUES ('owner', 'owner@example.com', '2026-01-01T00:00:00Z');
		INSERT INTO circles (id, name, owner_account_id, created_at, updated_at)
		VALUES ('circle', 'Семья', 'owner', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
		INSERT INTO invites (id, token, circle_id, kind, max_uses, uses, expires_at, created_at)
		VALUES ('inv1', 'token1', 'circle', 'single', 1, 0, '2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z');
		INSERT INTO pending_codes (id, email, code_hash, attempts, client_ip, flow, invite_id, invite_name, account_id, expires_at, created_at)
		VALUES ('pc1', 'guest@example.com', 'hash', 0, '127.0.0.1', 'invite', 'inv1', 'Семья', NULL, '2026-01-03T00:00:00Z', '2026-01-01T00:00:00Z');
	`); err != nil {
		t.Fatalf("seed на базе 6: %v", err)
	}
	if _, err := s.db.Exec(`DELETE FROM circles WHERE id = 'circle'`); err == nil {
		t.Fatal("на базе 6 удаление круга с висящим кодом по приглашению не должно проходить")
	}

	if err := migrate(s.db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	var latestVer int
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&latestVer); err != nil {
		t.Fatal(err)
	}
	migs, err := loadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if latestVer != migs[len(migs)-1].version {
		t.Fatalf("схема: %d, ждали вершину %d", latestVer, migs[len(migs)-1].version)
	}
	if _, err := s.db.Exec(`DELETE FROM circles WHERE id = 'circle'`); err != nil {
		t.Fatalf("после 0007 удаление круга: %v", err)
	}
	var left int
	if err := s.db.QueryRow(`SELECT count(*) FROM pending_codes WHERE id = 'pc1'`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("pending_code не удалён: %d, %v", left, err)
	}
}
