package chronicle

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// MemberRow is a circle participant for settings UI.
type MemberRow struct {
	AccountID    string           `json:"account_id"`
	IdentityID   string           `json:"identity_id"`
	Name         string           `json:"name"`
	Status       MembershipStatus `json:"status"`
	CanSettings  bool             `json:"can_settings"`
	IsOwner      bool             `json:"is_owner"`
	JoinedAt     time.Time        `json:"joined_at"`
	CanRead      bool             `json:"can_read"`
	CanWrite     bool             `json:"can_write"`
	AvatarBlobID string           `json:"avatar_blob_id,omitempty"`
	// NotJoined — учётка приехала с кругом (оживление, перенос) и на этом
	// сервере ещё не входила: «Ещё не вошли» (6.6).
	NotJoined bool `json:"not_joined,omitempty"`
	// LeftLine — строка, которая встанет в хронологию, если человек выйдет или
	// его исключат («Боб покинул круг»): её называет окно «Исключить».
	LeftLine string `json:"left_line,omitempty"`
}

// MembershipForAccount returns the caller's membership row.
func (c *Chronicle) MembershipForAccount(ctx context.Context, circleID, accountID string) (Membership, error) {
	return c.membership(ctx, c.db, circleID, accountID)
}

// ListMembers returns memberships for a circle (active and left).
//
// Удалённых учёток здесь нет: позвать их нельзя (почта стёрта), права дать
// нечему, а строка в «Вышли» путала с тем же человеком, если он завёл новую
// учётку на ту же почту. Записи удалённой учётки остаются подписаны её именем,
// в журнале — «покинул круг».
func (c *Chronicle) ListMembers(ctx context.Context, circleID, actorAccountID string) ([]MemberRow, error) {
	if err := c.requireReader(ctx, circleID, actorAccountID); err != nil {
		return nil, err
	}
	owner, err := c.circleOwner(ctx, c.db, circleID)
	if err != nil {
		return nil, err
	}
	rows, err := c.db.QueryContext(ctx, `
		SELECT m.account_id, m.identity_id, m.can_settings, m.status, m.created_at,
			COALESCE((SELECT a.last_login_at IS NULL FROM accounts a WHERE a.id = m.account_id), 0)
		FROM memberships m
		WHERE m.circle_id = ?
		  AND NOT EXISTS (
			SELECT 1 FROM accounts a WHERE a.id = m.account_id AND a.deleted_at IS NOT NULL
		  )
		ORDER BY m.created_at
	`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MemberRow
	for rows.Next() {
		var row MemberRow
		var status string
		var created string
		if err := rows.Scan(&row.AccountID, &row.IdentityID, &row.CanSettings, &status, &created, &row.NotJoined); err != nil {
			return nil, err
		}
		row.Status = MembershipStatus(status)
		// Право менять настройки — у того, кто в круге. У вышедшего флаг в
		// строке остаётся, но права за ним нет, и писать его под именем — неправда.
		row.CanSettings = row.CanSettings && row.Status == StatusActive
		row.IsOwner = row.AccountID == owner
		row.JoinedAt, err = parseTime(created)
		if err != nil {
			return nil, err
		}
		row.Name, err = c.identityName(ctx, c.db, row.IdentityID)
		if err != nil {
			return nil, err
		}
		if row.Status == StatusActive {
			row.LeftLine = summaryMemberLeft(c.identityGender(ctx, c.db, row.IdentityID), row.Name)
		}
		row.CanRead, row.CanWrite, err = c.memberAccessNow(ctx, circleID, row.AccountID)
		if err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := c.attachMemberAvatars(ctx, out); err != nil {
		return nil, err
	}
	return out, nil
}

func (c *Chronicle) attachMemberAvatars(ctx context.Context, members []MemberRow) error {
	if len(members) == 0 {
		return nil
	}
	ids := make([]string, len(members))
	for i := range members {
		ids[i] = members[i].IdentityID
	}
	avatars, err := c.IdentityAvatarBlobIDs(ctx, ids)
	if err != nil {
		return err
	}
	for i := range members {
		members[i].AvatarBlobID = avatars[members[i].IdentityID]
	}
	return nil
}

func (c *Chronicle) memberAccessNow(ctx context.Context, circleID, accountID string) (canRead, canWrite bool, err error) {
	if accountID == "" {
		return false, false, nil
	}
	mem, err := c.membership(ctx, c.db, circleID, accountID)
	if err != nil {
		return false, false, err
	}
	if mem.Status == StatusGone {
		return false, false, nil
	}
	spans, err := c.openSpans(ctx, mem.ID)
	if err != nil {
		return false, false, err
	}
	for _, sp := range spans {
		if sp.CanRead {
			canRead = true
		}
		if sp.CanWrite {
			canWrite = true
		}
	}
	return canRead, canWrite, nil
}

// IdentityNameHistory is a past name for an identity.
type IdentityNameHistory struct {
	Name        string    `json:"name"`
	EffectiveAt time.Time `json:"effective_at"`
}

// ListIdentityNames returns name history newest-first (excluding erased).
func (c *Chronicle) ListIdentityNames(ctx context.Context, identityID string) ([]IdentityNameHistory, error) {
	rows, err := c.db.QueryContext(ctx, `
		SELECT name, effective_at FROM identity_names
		WHERE identity_id = ? AND erased_at IS NULL
		ORDER BY effective_at DESC
	`, identityID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []IdentityNameHistory
	for rows.Next() {
		var row IdentityNameHistory
		var effective string
		if err := rows.Scan(&row.Name, &effective); err != nil {
			return nil, err
		}
		row.EffectiveAt, err = parseTime(effective)
		if err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// RenameIdentity sets a new display name for the actor in a circle.
func (c *Chronicle) RenameIdentity(ctx context.Context, circleID, accountID, name string, now time.Time) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return ErrInvalid
	}
	if err := checkLen(name, MaxNameChars); err != nil {
		return err
	}
	mem, err := c.membership(ctx, c.db, circleID, accountID)
	if err != nil {
		return err
	}
	if mem.Status != StatusActive {
		return ErrForbidden
	}
	oldName, err := c.identityName(ctx, c.db, mem.IdentityID)
	if err != nil {
		return err
	}
	if oldName == name {
		return nil
	}

	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if err := c.addIdentityName(ctx, tx, mem.IdentityID, name, now); err != nil {
		return err
	}
	if _, err := c.appendEvent(ctx, tx, appendEventInput{
		circleID:        circleID,
		eventType:       "identity.renamed",
		isService:       true,
		actorIdentityID: mem.IdentityID,
		actorName:       name,
		payload:         map[string]any{"from": oldName, "to": name},
		summary:         summaryIdentityRenamed(oldName, name),
		now:             now,
	}); err != nil {
		return err
	}
	return tx.Commit()
}

// SetCircleName changes the circle title.
func (c *Chronicle) SetCircleName(ctx context.Context, circleID, actorAccountID, name string, now time.Time) error {
	if err := c.RequireSettings(ctx, circleID, actorAccountID); err != nil {
		return err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return ErrInvalid
	}
	if err := checkLen(name, MaxNameChars); err != nil {
		return err
	}
	tx, err := c.beginWrite(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// Членство и имя читаются в той же транзакции, что и запись (QLT-1).
	mem, err := c.membership(ctx, tx, circleID, actorAccountID)
	if err != nil {
		return err
	}
	actorName, err := c.identityName(ctx, tx, mem.IdentityID)
	if err != nil {
		return err
	}
	var oldCircleName string
	if err := tx.QueryRowContext(ctx, `SELECT name FROM circles WHERE id = ?`, circleID).Scan(&oldCircleName); err != nil {
		return fmt.Errorf("read circle name: %w", err)
	}

	updated := formatTime(now)
	if _, err := tx.ExecContext(ctx, `UPDATE circles SET name = ?, updated_at = ? WHERE id = ?`,
		name, updated, circleID); err != nil {
		return fmt.Errorf("update circle name: %w", err)
	}
	if _, err := c.appendEvent(ctx, tx, appendEventInput{
		circleID:        circleID,
		eventType:       "circle.renamed",
		isService:       true,
		actorIdentityID: mem.IdentityID,
		actorName:       actorName,
		payload:         map[string]any{"name": name, "from": oldCircleName},
		summary:         summaryCircleRenamed(oldCircleName, name),
		now:             now,
	}); err != nil {
		return err
	}
	return tx.Commit()
}

// SetCircleColor changes the circle accent color. Служебную строку пишет
// PatchCircle — тот же путь, что у PATCH /circles (C82).
func (c *Chronicle) SetCircleColor(ctx context.Context, circleID, actorAccountID, color string, now time.Time) error {
	return c.PatchCircle(ctx, circleID, actorAccountID, PatchCircleInput{Color: &color}, now)
}

// CircleName returns the circle title.
func (c *Chronicle) CircleName(ctx context.Context, circleID string) (string, error) {
	var name string
	err := c.db.QueryRowContext(ctx, `SELECT name FROM circles WHERE id = ?`, circleID).Scan(&name)
	if err == sql.ErrNoRows {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return name, nil
}

// CircleColor returns the circle accent color token.
func (c *Chronicle) CircleColor(ctx context.Context, circleID string) (string, error) {
	var color string
	err := c.db.QueryRowContext(ctx, `SELECT color FROM circles WHERE id = ?`, circleID).Scan(&color)
	if err == sql.ErrNoRows {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return color, nil
}

// CircleAvatarBlobID returns the circle photo blob id or empty string (C239).
func (c *Chronicle) CircleAvatarBlobID(ctx context.Context, circleID string) (string, error) {
	var blobID sql.NullString
	err := c.db.QueryRowContext(ctx, `SELECT avatar_blob_id FROM circles WHERE id = ?`, circleID).Scan(&blobID)
	if err == sql.ErrNoRows {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if blobID.Valid {
		return blobID.String, nil
	}
	return "", nil
}

// DeleteCircle removes a circle and all its data. Owner only; name must match.
// Возвращает блобы круга: каскад снимает post_media, обложки и лица, а файлы
// освобождает вызывающий после коммита (BLB-4).
func (c *Chronicle) DeleteCircle(ctx context.Context, circleID, ownerAccountID, confirmName string, now time.Time, archived ...ArchiveRemoval) ([]string, error) {
	tx, err := c.beginWrite(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	// Предусловия — в той же транзакции, что и удаление (QLT-1).
	owner, err := c.circleOwner(ctx, tx, circleID)
	if err != nil {
		return nil, err
	}
	if owner != ownerAccountID {
		return nil, ErrForbidden
	}
	if len(archived) > 0 {
		if err := checkArchiveRemoval(ctx, tx, circleID, archived[0]); err != nil {
			return nil, err
		}
	}
	var name string
	err = tx.QueryRowContext(ctx, `SELECT name FROM circles WHERE id = ?`, circleID).Scan(&name)
	if err == sql.ErrNoRows {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(confirmName) != name {
		return nil, ErrInvalid
	}

	blobIDs, err := c.circleBlobIDsTx(ctx, tx, circleID)
	if err != nil {
		return nil, err
	}
	if err := withoutPerRowFTSDelete(ctx, tx, func() error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM circles WHERE id = ?`, circleID); err != nil {
			return err
		}
		// Все строки content_fts круга (записи, комментарии, вложения, заголовки
		// дней) несут его circle_id — снимаются одним проходом вместо скана FTS
		// на каждую удаляемую строку в триггерах (C254).
		_, err := tx.ExecContext(ctx, `DELETE FROM content_fts WHERE circle_id = ?`, circleID)
		return err
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return blobIDs, nil
}

// ftsCircleCascadeTriggers — AFTER DELETE триггеры таблиц круга, которые чистят
// content_fts по UNINDEXED-столбцам (post_id, comment_id, kind, circle_id). В FTS5
// такой DELETE делает полный проход виртуальной таблицы на каждую удаляемую
// строку: на круге в 4 тыс. записей выходит около минуты под блокировкой записи
// всей БД (C254). На время каскада круга они снимаются и чистятся одним запросом.
var ftsCircleCascadeTriggers = []string{
	"fts_post_delete",
	"fts_comment_delete",
	"fts_media_delete",
	"fts_comment_media_delete",
	"fts_day_delete",
}

// withoutPerRowFTSDelete снимает поштучные FTS-триггеры удаления внутри текущей
// транзакции и возвращает их исходный SQL из sqlite_master после body(). Ошибка
// body() или восстановления оставляет транзакцию на откат вызывающему — DDL в
// SQLite транзакционна, поэтому DROP TRIGGER тоже откатывается и триггеры не теряются.
func withoutPerRowFTSDelete(ctx context.Context, tx *sql.Tx, body func() error) error {
	type triggerDef struct{ name, sql string }
	ph := strings.TrimRight(strings.Repeat("?,", len(ftsCircleCascadeTriggers)), ",")
	args := make([]any, len(ftsCircleCascadeTriggers))
	for i, name := range ftsCircleCascadeTriggers {
		args[i] = name
	}
	rows, err := tx.QueryContext(ctx, `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (`+ph+`)`, args...)
	if err != nil {
		return err
	}
	var saved []triggerDef
	for rows.Next() {
		var d triggerDef
		if err := rows.Scan(&d.name, &d.sql); err != nil {
			rows.Close()
			return err
		}
		saved = append(saved, d)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	for _, d := range saved {
		if strings.TrimSpace(d.sql) == "" {
			return fmt.Errorf("chronicle: empty sql for trigger %s", d.name)
		}
		if _, err := tx.ExecContext(ctx, `DROP TRIGGER IF EXISTS "`+strings.ReplaceAll(d.name, `"`, `""`)+`"`); err != nil {
			return err
		}
	}
	if err := body(); err != nil {
		return err
	}
	for _, d := range saved {
		if _, err := tx.ExecContext(ctx, d.sql); err != nil {
			return err
		}
	}
	return nil
}

// circleBlobIDsTx собирает все блобы круга: вложения записей, обложки дней и
// аватары лиц этого круга.
func (c *Chronicle) circleBlobIDsTx(ctx context.Context, tx *sql.Tx, circleID string) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT blob_id FROM post_media
		 WHERE post_id IN (SELECT id FROM posts WHERE circle_id = ?)
		UNION
		SELECT audio_cover_blob_id FROM post_media
		 WHERE audio_cover_blob_id IS NOT NULL AND audio_cover_blob_id != ''
		   AND post_id IN (SELECT id FROM posts WHERE circle_id = ?)
		UNION
		SELECT video_poster_blob_id FROM post_media
		 WHERE video_poster_blob_id IS NOT NULL AND video_poster_blob_id != ''
		   AND post_id IN (SELECT id FROM posts WHERE circle_id = ?)
		UNION
		SELECT blob_id FROM comment_media
		 WHERE comment_id IN (SELECT id FROM comments WHERE circle_id = ?)
		UNION
		SELECT blob_id FROM day_covers WHERE circle_id = ? AND blob_id != ''
		UNION
		SELECT cover_blob_id FROM days WHERE circle_id = ? AND cover_blob_id IS NOT NULL
		UNION
		SELECT avatar_blob_id FROM identity_names
		 WHERE avatar_blob_id IS NOT NULL
		   AND identity_id IN (SELECT id FROM identities WHERE circle_id = ?)
		UNION
		SELECT avatar_blob_id FROM circles
		 WHERE avatar_blob_id IS NOT NULL AND avatar_blob_id != '' AND id = ?
	`, circleID, circleID, circleID, circleID, circleID, circleID, circleID, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// PostAuthorAccountID resolves the post author's account in a circle.
func (c *Chronicle) PostAuthorAccountID(ctx context.Context, circleID, postID string) (string, error) {
	post, err := c.loadPost(ctx, c.db, postID)
	if err != nil {
		return "", err
	}
	if post.CircleID != circleID || post.Deleted {
		return "", ErrInvalid
	}
	var accountID string
	err = c.db.QueryRowContext(ctx, `
		SELECT account_id FROM memberships
		WHERE circle_id = ? AND identity_id = ? AND status = 'active'
	`, circleID, post.IdentityID).Scan(&accountID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return accountID, nil
}
