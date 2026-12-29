package chronicle

import (
	"context"
	"errors"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/store"
)

// Инвариант C254: если каскад удаления круга упал внутри тела без поштучных
// FTS-триггеров, откат транзакции восстанавливает ВСЕ триггеры байт-в-байт.
func TestWithoutPerRowFTSDeleteRollbackRestoresTriggers(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	db := st.(*store.SQLite).DB()
	ctx := context.Background()

	querySQL := func() map[string]string {
		rows, err := db.QueryContext(ctx, `SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name IN ('fts_post_delete','fts_comment_delete','fts_media_delete','fts_comment_media_delete','fts_day_delete') ORDER BY name`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]string{}
		for rows.Next() {
			var n, s string
			if err := rows.Scan(&n, &s); err != nil {
				t.Fatal(err)
			}
			out[n] = s
		}
		return out
	}
	before := querySQL()
	if len(before) != 5 {
		t.Fatalf("до теста 5 триггеров, получено %d", len(before))
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	sentinel := errors.New("injected cascade failure")
	err = withoutPerRowFTSDelete(ctx, tx, func() error {
		// Внутри тела все 5 триггеров действительно сняты.
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('fts_post_delete','fts_comment_delete','fts_media_delete','fts_comment_media_delete','fts_day_delete')`).Scan(&n); err != nil {
			return err
		}
		if n != 0 {
			return errors.New("триггеры не сняты внутри тела")
		}
		return sentinel
	})
	if !errors.Is(err, sentinel) {
		t.Fatalf("ожидалась ошибка тела, получено %v", err)
	}
	_ = tx.Rollback()

	after := querySQL()
	if len(after) != 5 {
		t.Fatalf("после отката триггеров %d вместо 5", len(after))
	}
	for name, s := range before {
		if after[name] != s {
			t.Fatalf("после отката SQL триггера %s не совпал", name)
		}
	}
}
