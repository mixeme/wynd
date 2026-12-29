package blob

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

// ServeInfo is returned for blob download handlers.
type ServeInfo struct {
	Path        string
	MimeType    string
	SizeBytes   int64
	Filename    string
	Disposition string // always "attachment"
}

// OpenBlob returns file path and headers for serving.
func (s *Store) OpenBlob(ctx context.Context, blobID string) (ServeInfo, error) {
	var rel, mime string
	var size int64
	var originalFilename sql.NullString
	err := s.db.QueryRowContext(ctx, `
		SELECT storage_path, mime_type, size_bytes, original_filename FROM blobs
		WHERE id = ? AND status = 'complete' AND storage_path<>''
	`, blobID).Scan(&rel, &mime, &size, &originalFilename)
	if err == sql.ErrNoRows {
		return ServeInfo{}, ErrNotFound
	}
	if err != nil {
		return ServeInfo{}, err
	}
	path, err := diskPath(s.dir, rel)
	if err != nil {
		return ServeInfo{}, ErrNotFound
	}
	if st, err := os.Stat(path); err != nil || !st.Mode().IsRegular() || st.Size() != size {
		return ServeInfo{}, ErrNotFound
	}
	filename := blobID
	if originalFilename.Valid && originalFilename.String != "" {
		filename = originalFilename.String
	}
	if ext, ok := executableExtension(mime); ok {
		mime = "application/octet-stream"
		if filename == blobID {
			filename += ext
		}
	}
	return ServeInfo{
		Path: path, MimeType: mime, SizeBytes: size,
		Filename: filename, Disposition: "attachment",
	}, nil
}

func executableExtension(mime string) (string, bool) {
	m := strings.ToLower(strings.TrimSpace(mime))
	if i := strings.Index(m, ";"); i >= 0 {
		m = strings.TrimSpace(m[:i])
	}
	switch m {
	case "image/svg+xml", "image/svg":
		return ".svg", true
	case "text/html", "application/xhtml+xml":
		return ".html", true
	case "text/javascript", "application/javascript", "application/x-javascript":
		return ".js", true
	case "text/xml", "application/xml", "text/xsl", "application/xslt+xml":
		// XML с xhtml-namespace браузер отрисовывает как документ со
		// скриптами (аудит 2026-09-22).
		return ".xml", true
	}
	return "", false
}

// CanAccessBlob checks read permission via ownership or circle post reference.
func (s *Store) CanAccessBlob(ctx context.Context, accountID, blobID string) (bool, error) {
	var owner string
	err := s.db.QueryRowContext(ctx, `
		SELECT account_id FROM blobs WHERE id = ? AND status = 'complete' AND storage_path<>''
	`, blobID).Scan(&owner)
	if err == sql.ErrNoRows {
		return false, ErrNotFound
	}
	if err != nil {
		return false, err
	}
	if owner == accountID {
		return true, nil
	}
	var n int
	now := xtime.Format(time.Now().UTC())
	err = s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM post_media pm
		JOIN posts p ON p.id = pm.post_id AND p.deleted = 0
		JOIN memberships m ON m.circle_id = p.circle_id AND m.account_id = ?
		JOIN membership_spans ms ON ms.membership_id = m.id AND ms.can_read = 1
		WHERE (pm.blob_id = ? OR pm.audio_cover_blob_id = ? OR pm.video_poster_blob_id = ?)
		  AND p.created_at >= ms.started_at
		  AND (ms.ended_at IS NULL OR p.created_at < ms.ended_at)
	`, accountID, blobID, blobID, blobID).Scan(&n)
	if err != nil {
		return false, err
	}
	if n > 0 {
		return true, nil
	}
	// Вложение комментария видит тот, кто видит и запись, и сам комментарий.
	err = s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM comment_media cmm
		JOIN comments c ON c.id = cmm.comment_id AND c.deleted = 0
		JOIN posts p ON p.id = c.post_id AND p.deleted = 0
		JOIN memberships m ON m.circle_id = p.circle_id AND m.account_id = ?
		JOIN membership_spans ms ON ms.membership_id = m.id AND ms.can_read = 1
		WHERE cmm.blob_id = ?
		  AND p.created_at >= ms.started_at
		  AND (ms.ended_at IS NULL OR p.created_at < ms.ended_at)
		  AND EXISTS (
		    SELECT 1 FROM membership_spans cs
		    WHERE cs.membership_id = m.id AND cs.can_read = 1
		      AND c.created_at >= cs.started_at
		      AND (cs.ended_at IS NULL OR c.created_at < cs.ended_at)
		  )
	`, accountID, blobID).Scan(&n)
	if err != nil {
		return false, err
	}
	if n > 0 {
		return true, nil
	}
	err = s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM circles c
		JOIN memberships m ON m.circle_id = c.id AND m.account_id = ?
		JOIN membership_spans ms ON ms.membership_id = m.id AND ms.can_read = 1
		WHERE c.avatar_blob_id = ?
		  AND ms.started_at <= ?
		  AND (ms.ended_at IS NULL OR ms.ended_at > ?)
	`, accountID, blobID, now, now).Scan(&n)
	if err != nil {
		return false, err
	}
	if n > 0 {
		return true, nil
	}
	err = s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM identity_names inm
		JOIN identities ident ON ident.id = inm.identity_id
		JOIN memberships m ON m.circle_id = ident.circle_id AND m.account_id = ?
		JOIN membership_spans ms ON ms.membership_id = m.id AND ms.can_read = 1
		WHERE inm.avatar_blob_id = ? AND inm.erased_at IS NULL
		  AND (ms.ended_at IS NULL OR ident.created_at < ms.ended_at)
	`, accountID, blobID).Scan(&n)
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

// ReleaseBlobs освобождает блобы после удаления строк, на них ссылающихся.
// Перед удалением строк blobs в каждой пачке повторно проверяются ссылки
// (BLB-2: сначала строка, потом файл), пути ставятся в очередь blob_file_gc,
// а физический сбор CollectFiles запускается один раз после всех пачек, а не
// на каждый блоб (C254: на 4 тыс. блобов прежний цикл делал тысячи отдельных
// транзакций и проходов CollectFiles и шёл минуты, запирая запись БД).
func (s *Store) ReleaseBlobs(ctx context.Context, blobIDs []string) error {
	const chunkSize = 256
	releasedAny := false
	for start := 0; start < len(blobIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(blobIDs) {
			end = len(blobIDs)
		}
		chunk := uniqueNonEmptyIDs(blobIDs[start:end])
		if len(chunk) == 0 {
			continue
		}
		if err := s.releaseBlobChunk(ctx, chunk); err != nil {
			return err
		}
		releasedAny = true
	}
	if !releasedAny {
		return nil
	}
	return CollectFiles(ctx, s.db, s.dir)
}

// releaseBlobChunk снимает строки неиспользуемых блобов пачки и отделяет файлы
// у тех, чья строка blobs ещё держится платёжным аудитом (повторяет DetachFile).
func (s *Store) releaseBlobChunk(ctx context.Context, ids []string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	inPh := strings.TrimRight(strings.Repeat("?,", len(ids)), ",")
	inArgs := make([]any, len(ids))
	for i, id := range ids {
		inArgs[i] = id
	}

	// Те, на которые больше нет ни одной ссылки (post_media, аватары, дни, оплата…).
	rows, err := tx.QueryContext(ctx, `SELECT b.id FROM blobs b WHERE b.id IN (`+inPh+`) AND NOT `+referencedPredicate("b.id", false), inArgs...)
	if err != nil {
		return fmt.Errorf("release blobs: list unreferenced: %w", err)
	}
	var unrefIDs []string
	seenUnref := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		unrefIDs = append(unrefIDs, id)
		seenUnref[id] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	if len(unrefIDs) > 0 {
		uPh, uArgs := idInClause(unrefIDs)
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO blob_file_gc SELECT storage_path FROM blobs WHERE storage_path<>'' AND id IN (`+uPh+`)`, uArgs...); err != nil {
			return fmt.Errorf("release blobs: queue files: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM blobs WHERE id IN (`+uPh+`)`, uArgs...); err != nil {
			return fmt.Errorf("release blobs: delete rows: %w", err)
		}
	}

	// Ссылка осталась (например, строка pay_requests на снимок оплаты): если нужна
	// только как запись аудита и файл нигде не используется — отцепляем файл.
	var neededIDs []string
	for _, id := range ids {
		if !seenUnref[id] {
			neededIDs = append(neededIDs, id)
		}
	}
	if len(neededIDs) > 0 {
		nPh, nArgs := idInClause(neededIDs)
		rows, err := tx.QueryContext(ctx, `SELECT b.id FROM blobs b WHERE b.id IN (`+nPh+`) AND NOT `+referencedPredicate("b.id", true), nArgs...)
		if err != nil {
			return fmt.Errorf("release blobs: list file-unneeded: %w", err)
		}
		var detachIDs []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			detachIDs = append(detachIDs, id)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		if len(detachIDs) > 0 {
			dPh, dArgs := idInClause(detachIDs)
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO blob_file_gc SELECT storage_path FROM blobs WHERE storage_path<>'' AND id IN (`+dPh+`)`, dArgs...); err != nil {
				return fmt.Errorf("release blobs: queue detach: %w", err)
			}
			if _, err := tx.ExecContext(ctx, `UPDATE blobs SET storage_path='', content_sha256=NULL WHERE id IN (`+dPh+`)`, dArgs...); err != nil {
				return fmt.Errorf("release blobs: detach rows: %w", err)
			}
		}
	}

	return tx.Commit()
}

func idInClause(ids []string) (string, []any) {
	ph := strings.TrimRight(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	return ph, args
}

func uniqueNonEmptyIDs(ids []string) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}
