package chronicle

import (
	"context"
	"database/sql"
	"time"

)

// MemberProfile — данные участника круга для оверлейной карточки профиля.
// email показывается всем участникам круга (решение владельца; аудит
// 2026-09-22 скрывал почту даже от владельца — отменяется для кругов).
type MemberProfile struct {
	IdentityID   string    `json:"identity_id"`
	Name         string    `json:"name"`
	Email        string    `json:"email,omitempty"`
	AvatarBlobID string    `json:"avatar_blob_id,omitempty"`
	CoverBlobID  string    `json:"cover_blob_id,omitempty"`
	JoinedAt     time.Time `json:"joined_at"`
	PostCount    int       `json:"post_count"`
	LastPostAt   time.Time `json:"last_post_at,omitempty"`
	IsSelf       bool      `json:"is_self"`
}

// MemberProfile читает профиль участника в круге. Читать может любой,
// у кого есть право читать круг (requireReader).
func (c *Chronicle) MemberProfile(ctx context.Context, circleID, actorAccountID, identityID string) (MemberProfile, error) {
	if err := c.requireReader(ctx, circleID, actorAccountID); err != nil {
		return MemberProfile{}, err
	}

	var profile MemberProfile
	profile.IdentityID = identityID

	// Запись членства: email аккаунта и дата вступления.
	var accountID string
	var created string
	var email sql.NullString
	err := c.db.QueryRowContext(ctx, `
		SELECT m.account_id, m.created_at, a.email
		FROM memberships m
		JOIN accounts a ON a.id = m.account_id
		WHERE m.circle_id = ? AND m.identity_id = ? AND a.deleted_at IS NULL
	`, circleID, identityID).Scan(&accountID, &created, &email)
	switch {
	case err == sql.ErrNoRows:
		return MemberProfile{}, ErrNotFound
	case err != nil:
		return MemberProfile{}, err
	}
	if email.Valid {
		profile.Email = email.String
	}
	profile.JoinedAt, err = parseTime(created)
	if err != nil {
		return MemberProfile{}, err
	}

	profile.Name, err = c.identityName(ctx, c.db, identityID)
	if err != nil {
		return MemberProfile{}, err
	}

	avatarID, err := c.ResolveIdentityAvatar(ctx, identityID)
	if err != nil {
		return MemberProfile{}, err
	}
	profile.AvatarBlobID = avatarID
	profile.CoverBlobID, err = c.resolveIdentityCover(ctx, identityID)
	if err != nil {
		return MemberProfile{}, err
	}

	profile.PostCount, profile.LastPostAt, err = c.postCountAndLast(ctx, circleID, identityID)
	if err != nil {
		return MemberProfile{}, err
	}
	if profile.LastPostAt.IsZero() {
		profile.LastPostAt = profile.JoinedAt
	}

	mem, err := c.membership(ctx, c.db, circleID, accountID)
	if err != nil && err != ErrNotFound {
		return MemberProfile{}, err
	}
	profile.IsSelf = err == nil && mem.AccountID == actorAccountID

	return profile, nil
}

// resolveIdentityCover читает обложку лица из последней неудалённой строки имени.
func (c *Chronicle) resolveIdentityCover(ctx context.Context, identityID string) (string, error) {
	var blobID sql.NullString
	err := c.db.QueryRowContext(ctx, `
		SELECT cover_blob_id FROM identity_names
		WHERE identity_id = ? AND erased_at IS NULL
		ORDER BY effective_at DESC LIMIT 1
	`, identityID).Scan(&blobID)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !blobID.Valid || blobID.String == "" {
		return "", nil
	}
	return blobID.String, nil
}

// postCountAndLast считает записи лица в круге и дату последней.
func (c *Chronicle) postCountAndLast(ctx context.Context, circleID, identityID string) (int, time.Time, error) {
	var count int
	var last string
	err := c.db.QueryRowContext(ctx, `
		SELECT COUNT(*), MAX(created_at) FROM posts
		WHERE circle_id = ? AND identity_id = ? AND deleted = 0
	`, circleID, identityID).Scan(&count, &last)
	if err != nil {
		return 0, time.Time{}, err
	}
	if last == "" {
		return count, time.Time{}, nil
	}
	t, err := parseTime(last)
	return count, t, err
}

// SetIdentityCover ставит/снимает обложку лица в круге (только своё лицо).
// Обложка — лично в круге: меняется этой карточкой, не пишет строку в ленту.
func (c *Chronicle) SetIdentityCover(ctx context.Context, circleID, accountID, blobID string, now time.Time) error {
	mem, err := c.membership(ctx, c.db, circleID, accountID)
	if err != nil {
		return err
	}
	if mem.Status != StatusActive {
		return ErrForbidden
	}
	nameRowID, err := c.currentIdentityNameRowID(ctx, mem.IdentityID)
	if err != nil {
		return err
	}
	if _, err := c.db.ExecContext(ctx, `
		UPDATE identity_names SET cover_blob_id = ? WHERE id = ?
	`, coalesceBlank(blobID), nameRowID); err != nil {
		return err
	}
	return nil
}

func coalesceBlank(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (c *Chronicle) currentIdentityNameRowID(ctx context.Context, identityID string) (string, error) {
	var id string
	err := c.db.QueryRowContext(ctx, `
		SELECT id FROM identity_names
		WHERE identity_id = ? AND erased_at IS NULL
		ORDER BY effective_at DESC LIMIT 1
	`, identityID).Scan(&id)
	if err != nil {
		return "", err
	}
	return id, nil
}

// xtime импортирован, но не используется пока — убираем ниже.
