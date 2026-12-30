package store

import (
	"path/filepath"
	"testing"
)

// Миграция 0008 (C254): база версии 7 с данными поднимается до 8, данные не
// меняются, индексы каскадов появляются, а проверка day_covers по post_id идёт
// через индекс, а не полным сканированием таблицы.
func TestCircleDeleteIndexesMigration0008UpgradesFrom7(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "wynd.db")
	s, err := openSQLite(fileDSN(path), true)
	if err != nil {
		t.Fatalf("openSQLite: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })

	migrations, err := loadMigrations()
	if err != nil {
		t.Fatalf("loadMigrations: %v", err)
	}
	if _, err := s.db.Exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		t.Fatalf("schema_migrations: %v", err)
	}
	for _, m := range migrations {
		if m.version > 7 {
			break
		}
		if err := applyMigration(s.db, m); err != nil {
			t.Fatalf("apply %s: %v", m.name, err)
		}
	}
	if _, err := s.db.Exec(`
		INSERT INTO accounts (id, email, created_at) VALUES ('owner', 'owner@example.com', '2026-01-01T00:00:00Z');
		INSERT INTO circles (id, name, owner_account_id, created_at, updated_at)
		VALUES ('circle', 'Семья', 'owner', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
	`); err != nil {
		t.Fatalf("seed base 7: %v", err)
	}
	if err := migrate(s.db); err != nil {
		t.Fatalf("migrate 7 → 8: %v", err)
	}
	var ver int
	migs, err := loadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&ver); err != nil || ver != migs[len(migs)-1].version {
		t.Fatalf("version after migrate: %d, %v", ver, err)
	}
	var circles int
	if err := s.db.QueryRow(`SELECT count(*) FROM circles WHERE id = 'circle'`).Scan(&circles); err != nil || circles != 1 {
		t.Fatalf("круг потерян: %d, %v", circles, err)
	}

	wantIndexes := []string{
		"idx_day_covers_post", "idx_day_covers_identity", "idx_day_covers_blob",
		"idx_days_cover_blob", "idx_identity_names_identity", "idx_identity_names_avatar",
		"idx_circles_avatar", "idx_posts_identity", "idx_comments_identity",
		"idx_reactions_identity", "idx_reactions_circle", "idx_events_actor_identity",
		"idx_memberships_identity", "idx_day_titles_identity", "idx_pay_requests_blob",
		"idx_read_cursors_circle", "idx_response_cursors_circle", "idx_circle_pins_circle",
		"idx_circle_group_items_circle", "idx_circle_notify_prefs_circle",
		"idx_pending_circle_joins_circle", "idx_pending_circle_joins_invite",
		"idx_quota_requests_circle", "idx_move_snapshots_circle", "idx_circle_moves_snapshot",
	}
	for _, name := range wantIndexes {
		var n int
		if err := s.db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='index' AND name=?`, name).Scan(&n); err != nil || n != 1 {
			t.Fatalf("индекс %s отсутствует: %d, %v", name, n, err)
		}
	}

	rows, err := s.db.Query(`EXPLAIN QUERY PLAN SELECT 1 FROM day_covers WHERE post_id = 'p1'`)
	if err != nil {
		t.Fatalf("explain: %v", err)
	}
	defer rows.Close()
	usedIndex := false
	for rows.Next() {
		var id, parent, notused int
		var detail string
		if err := rows.Scan(&id, &parent, &notused, &detail); err != nil {
			t.Fatal(err)
		}
		if detail == "SCAN day_covers" {
			t.Fatalf("проверка FK day_covers(post_id) всё ещё делает полный скан: %s", detail)
		}
		if detail != "" {
			usedIndex = true
		}
	}
	if !usedIndex {
		t.Fatal("EXPLAIN QUERY PLAN не вернул план запроса")
	}
}
