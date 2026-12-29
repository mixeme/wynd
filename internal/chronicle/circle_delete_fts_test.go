package chronicle_test

import (
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

func triggerSQLs(t *testing.T, e *testEnv) map[string]string {
	t.Helper()
	rows, err := e.ch.DB().QueryContext(e.ctx, `SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name IN ('fts_post_delete','fts_comment_delete','fts_media_delete','fts_comment_media_delete','fts_day_delete')`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var name, sql string
		if err := rows.Scan(&name, &sql); err != nil {
			t.Fatal(err)
		}
		out[name] = sql
	}
	return out
}

func ftsMatchCount(t *testing.T, e *testEnv, term string) int {
	t.Helper()
	var n int
	if err := e.ch.DB().QueryRowContext(e.ctx, `SELECT count(*) FROM content_fts WHERE content_fts MATCH ?`, term).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// C254: удаление круга снимает ВСЕ строки content_fts круга (записи, комментарии,
// вложения-файлы, названия дней) и не задевает чужие круги; триггеры FTS остаются
// в схеме с тем же SQL и продолжают работать на оставшихся кругах.
func TestDeleteCircleCleansCircleFTSAndKeepsTriggers(t *testing.T) {
	e := newTestEnv(t)
	c1 := e.createCircle("owner", "Аня", chronicle.DurationWindow(24*time.Hour))
	c2 := e.createCircle("owner", "Аня", chronicle.DurationWindow(24*time.Hour))
	// Названия кругов совпадают — удаляем по id/имени каждого отдельно, c2 не трогаем.
	p1 := e.post(c1.ID, "owner", "запись quuxone про сборку", "2026-08-01", e.at(1))
	p2 := e.post(c2.ID, "owner", "запись corvusword про другой круг", "2026-08-01", e.at(1))
	if _, err := e.ch.CreateComment(e.ctx, chronicle.CommentInput{
		CircleID: c1.ID, AccountID: "owner", PostID: p1.ID, Body: "комментарий commentalpha", Now: e.at(2),
	}); err != nil {
		t.Fatal(err)
	}
	if err := e.ch.SetDayTitle(e.ctx, chronicle.DayTitleInput{
		CircleID: c1.ID, AccountID: "owner", EntryDate: "2026-08-01", Title: "день daytitlebeta", Now: e.at(2),
	}); err != nil {
		t.Fatal(err)
	}
	e.seedBlob("blob-file-1", "owner")
	if _, err := e.ch.DB().ExecContext(e.ctx, `UPDATE blobs SET mime_type = 'application/pdf', original_filename = 'doc.pdf' WHERE id = 'blob-file-1'`); err != nil {
		t.Fatal(err)
	}
	if err := e.ch.AttachMedia(e.ctx, p1.ID, []chronicle.MediaInput{{
		BlobID: "blob-file-1", Kind: chronicle.MediaAttachment,
	}}); err != nil {
		t.Fatalf("AttachMedia file: %v", err)
	}
	_ = p2

	beforeTriggers := triggerSQLs(t, e)
	if len(beforeTriggers) != 5 {
		t.Fatalf("до удаления ожидаются 5 триггеров FTS, получено %d", len(beforeTriggers))
	}
	for _, term := range []string{"quuxone", "commentalpha", "daytitlebeta"} {
		if ftsMatchCount(t, e, term) != 1 {
			t.Fatalf("до удаления FTS должен содержать %s ровно 1 раз", term)
		}
	}

	if _, err := e.ch.DeleteCircle(e.ctx, c1.ID, "owner", c1.Name, e.at(3)); err != nil {
		t.Fatalf("DeleteCircle: %v", err)
	}

	for _, term := range []string{"quuxone", "commentalpha", "daytitlebeta"} {
		if n := ftsMatchCount(t, e, term); n != 0 {
			t.Fatalf("после удаления в FTS осталось %d строк термина %s", n, term)
		}
	}
	if n := ftsMatchCount(t, e, "corvusword"); n != 1 {
		t.Fatalf("FTS другого круга задет: corvusword = %d, ждали 1", n)
	}
	var c1Fts int
	if err := e.ch.DB().QueryRowContext(e.ctx, `SELECT count(*) FROM content_fts WHERE circle_id = ?`, c1.ID).Scan(&c1Fts); err != nil || c1Fts != 0 {
		t.Fatalf("строк content_fts удалённого круга осталось: %d, %v", c1Fts, err)
	}

	afterTriggers := triggerSQLs(t, e)
	if len(afterTriggers) != 5 {
		t.Fatalf("после удаления осталось %d триггеров FTS вместо 5", len(afterTriggers))
	}
	for name, sql := range beforeTriggers {
		if afterTriggers[name] != sql {
			t.Fatalf("SQL триггера %s изменился:\nдо: %s\nпосле: %s", name, sql, afterTriggers[name])
		}
	}

	// Триггеры реально работают: новый пост попадает в FTS и удаляется триггером.
	pNew := e.post(c2.ID, "owner", "новый freshword в другом круге", "2026-08-02", e.at(4))
	if n := ftsMatchCount(t, e, "freshword"); n != 1 {
		t.Fatalf("после пересоздания триггеры не вставили запись в FTS: %d", n)
	}
	if _, err := e.ch.DeletePost(e.ctx, c2.ID, "owner", pNew.ID, e.at(5)); err != nil {
		t.Fatalf("DeletePost: %v", err)
	}
	if n := ftsMatchCount(t, e, "freshword"); n != 0 {
		t.Fatalf("триггер удаления после пересоздания не сработал: осталось %d", n)
	}
}
