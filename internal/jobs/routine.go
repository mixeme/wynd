package jobs

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/auth"
	"gitea.mixdep.ru/mix/wynd/internal/blob"
	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

const (
	routineGrace      = 24 * time.Hour
	emptyAccountGrace = 30 * 24 * time.Hour
)

// DailyRoutineCounts reports how many rows each cleanup step removed or updated.
type DailyRoutineCounts struct {
	OrphanedBlobs     int
	AbandonedUploads  int
	EmptyAccounts     int
	ExpiredInvites    int
	ExpiredSessions   int
	ExpiredCodes      int
	OldCodeRequests   int
	StalePendingJoins int
	StaleInvites      int
	NotifySignals     int
}

// RunDailyRoutine performs the daily maintenance pass: orphaned blobs, abandoned
// uploads, empty accounts, expired invites, and records last_routine_at.
func RunDailyRoutine(ctx context.Context, db *sql.DB, blobsDir string, now time.Time) (DailyRoutineCounts, error) {
	if db == nil {
		return DailyRoutineCounts{}, fmt.Errorf("jobs: nil db")
	}
	now = now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	cutoff := xtime.Format(now.Add(-routineGrace))
	emptyCutoff := xtime.Format(now.Add(-emptyAccountGrace))
	nowRaw := xtime.Format(now)
	// Метки фиксированной ширины сравниваются как строки корректно, поэтому
	// сдвиг границы на секунду больше не нужен (TIME-1).
	expireBound := nowRaw

	// Шаги независимы: сбой одного не отменяет остальные, иначе одна
	// застрявшая ошибка навсегда оставляет инстанс без уборки сессий, кодов,
	// инвайтов и загрузок (план 42, REF-3).
	var counts DailyRoutineCounts
	var errs []error
	step := func(n *int, name string, run func() (int, error)) {
		got, err := run()
		*n = got
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
		}
	}

	step(&counts.OrphanedBlobs, "orphaned blobs", func() (int, error) {
		return cleanOrphanedBlobs(ctx, db, blobsDir, cutoff)
	})
	step(&counts.AbandonedUploads, "abandoned uploads", func() (int, error) {
		return cleanAbandonedUploads(ctx, db, blobsDir, expireBound)
	})
	step(&counts.EmptyAccounts, "empty accounts", func() (int, error) {
		return cleanEmptyAccounts(ctx, db, emptyCutoff, now)
	})
	step(&counts.ExpiredInvites, "expired invites", func() (int, error) {
		return revokeExpiredInvites(ctx, db, nowRaw)
	})
	step(&counts.ExpiredSessions, "expired sessions", func() (int, error) {
		return deleteExpired(ctx, db, "sessions", "expires_at", expireBound)
	})
	step(&counts.ExpiredCodes, "expired codes", func() (int, error) {
		return deleteExpired(ctx, db, "pending_codes", "expires_at", expireBound)
	})
	step(&counts.OldCodeRequests, "old code requests", func() (int, error) {
		return deleteExpired(ctx, db, "code_request_log", "requested_at", cutoff)
	})
	// Страховка к уборке по месту (SEC-9): ссылки автора, который больше не
	// пишет в круг, и отложенные вступления с вышедшим сроком.
	step(&counts.StaleInvites, "stale invites", func() (int, error) {
		return revokeInvitesOfDepartedAuthors(ctx, db, nowRaw)
	})
	step(&counts.StalePendingJoins, "stale pending joins", func() (int, error) {
		return cleanStalePendingJoins(ctx, db, expireBound)
	})
	// Журнал встроенного канала (план 76): сигналы старше суток клиенту не
	// нужны — pull забирает их сразу, курсор первой установки ставится на
	// текущий максимум. TTL 24 ч, как в решении плана 76.
	step(&counts.NotifySignals, "notify signals", func() (int, error) {
		return deleteExpired(ctx, db, "notify_signals", "created_at", cutoff)
	})

	// last_routine_at пишется всегда: иначе панель показывает «рутина не
	// выполнялась» при том, что шесть шагов из семи прошли.
	if _, err := db.ExecContext(ctx, `
		UPDATE instance_settings SET last_routine_at = ? WHERE id = 1
	`, nowRaw); err != nil {
		errs = append(errs, fmt.Errorf("update last_routine_at: %w", err))
	}
	return counts, errors.Join(errs...)
}

func cleanOrphanedBlobs(ctx context.Context, db *sql.DB, blobsDir, cutoff string) (int, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT b.id
		FROM blobs b
		WHERE b.status IN ('complete','pending')
		  AND b.created_at < ?
		  AND NOT `+blob.ReferencedPredicate("b.id"), cutoff)
	if err != nil {
		return 0, fmt.Errorf("list orphaned blobs: %w", err)
	}
	defer rows.Close()

	type blobRow struct {
		id string
	}
	var pending []blobRow
	for rows.Next() {
		var row blobRow
		if err := rows.Scan(&row.id); err != nil {
			return 0, err
		}
		pending = append(pending, row)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	if err := rows.Close(); err != nil {
		return 0, err
	}

	// Сначала строка, потом файл: обратный порядок при отказе DELETE
	// (внешний ключ) терял файл безвозвратно (BLB-2).
	n := 0
	var errs []error
	for _, row := range pending {
		deleted, err := blob.DeleteUnreferenced(ctx, db, blobsDir, row.id)
		if err != nil {
			errs = append(errs, fmt.Errorf("delete orphaned blob %s: %w", row.id, err))
			continue
		}
		if deleted {
			n++
		}
	}
	if err := blob.CollectFiles(ctx, db, blobsDir); err != nil {
		errs = append(errs, err)
	}
	return n, errors.Join(errs...)
}

func cleanAbandonedUploads(ctx context.Context, db *sql.DB, blobsDir, nowRaw string) (int, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT id FROM upload_sessions WHERE expires_at < ?
	`, nowRaw)
	if err != nil {
		return 0, fmt.Errorf("list abandoned uploads: %w", err)
	}
	defer rows.Close()

	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return 0, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	if err := rows.Close(); err != nil {
		return 0, err
	}
	var errs []error
	n := 0
	for _, id := range ids {
		if blobsDir != "" {
			err := os.Remove(filepath.Join(blobsDir, ".uploads", id+".part"))
			// Отсутствие файла — уже успешная уборка. Иная ошибка (блокировка
			// файла, отказ диска) не должна терять строку сессии: обход файлов
			// по префиксам такой `.part` не знает, и место осталось бы занято
			// навсегда. Строку удаляем только вместе с файлом (аудит
			// 2026-11-29, № 4).
			if err != nil && !os.IsNotExist(err) {
				errs = append(errs, fmt.Errorf("remove abandoned upload %s: %w", id, err))
				continue
			}
		}
		res, err := db.ExecContext(ctx, `DELETE FROM upload_sessions WHERE id = ? AND expires_at < ?`, id, nowRaw)
		if err != nil {
			errs = append(errs, fmt.Errorf("delete abandoned upload %s: %w", id, err))
			continue
		}
		aff, _ := res.RowsAffected()
		n += int(aff)
	}
	// Server-side imports and atomic content publication have no upload-session
	// row. A crash may leave their private .part files; only stale known prefixes
	// are eligible, never a live chunked upload.
	if blobsDir != "" {
		entries, e := os.ReadDir(filepath.Join(blobsDir, ".uploads"))
		if e != nil && !os.IsNotExist(e) {
			errs = append(errs, e)
		} else {
			now, e := xtime.Parse(nowRaw)
			if e != nil {
				errs = append(errs, e)
			} else {
				for _, entry := range entries {
					name := entry.Name()
					if entry.IsDir() || !strings.HasSuffix(name, ".part") || !(strings.HasPrefix(name, "import-") || strings.HasPrefix(name, "generated-") || strings.HasPrefix(name, "content-")) {
						continue
					}
					info, e := entry.Info()
					if e != nil {
						continue
					}
					if info.ModTime().Before(now.Add(-routineGrace)) {
						if e := os.Remove(filepath.Join(blobsDir, ".uploads", name)); e != nil && !os.IsNotExist(e) {
							errs = append(errs, fmt.Errorf("remove stale part %s: %w", name, e))
						}
					}
				}
			}
		}
	}
	return n, errors.Join(errs...)
}

func cleanEmptyAccounts(ctx context.Context, db *sql.DB, cutoff string, now time.Time) (int, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT id FROM accounts
		WHERE email != ?
		  AND deleted_at IS NULL
		  AND created_at < ?
		  AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.account_id = accounts.id)
	`, auth.AdminSentinelEmail, cutoff)
	if err != nil {
		return 0, fmt.Errorf("list empty accounts: %w", err)
	}
	defer rows.Close()

	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return 0, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	if err := rows.Close(); err != nil {
		return 0, err
	}

	deletedAt := xtime.Format(now)
	n := 0
	for _, id := range ids {
		ok, err := cleanEmptyAccount(ctx, db, id, deletedAt)
		if err != nil {
			return n, err
		}
		if ok {
			n++
		}
	}
	return n, nil
}

// cleanEmptyAccount удаляет одну учётку, отобранную до начала прохода. Между
// выборкой и записью человек мог вступить в круг: условия отбора повторены в
// самом UPDATE, иначе очистка блокировала бы действующего участника (аудит
// 2026-11-29, № 1). Отзыв сессий идёт в той же транзакции: сбой посреди
// обработки не оставляет учётку заблокированной с живым входом.
func cleanEmptyAccount(ctx context.Context, db *sql.DB, id, deletedAt string) (bool, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return false, fmt.Errorf("soft delete empty account %s: begin: %w", id, err)
	}
	defer func() { _ = tx.Rollback() }()

	deletedEmail := fmt.Sprintf("deleted+%s@wynd.local", id)
	res, err := tx.ExecContext(ctx, `
		UPDATE accounts SET deleted_at = ?, blocked = 1, email = ?
		WHERE id = ?
		  AND deleted_at IS NULL
		  AND email != ?
		  AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.account_id = accounts.id)
	`, deletedAt, deletedEmail, id, auth.AdminSentinelEmail)
	if err != nil {
		return false, fmt.Errorf("soft delete empty account %s: %w", id, err)
	}
	aff, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("soft delete empty account %s: %w", id, err)
	}
	if aff == 0 {
		// Учётка уже обработана или успела получить членство — её не трогаем.
		return false, nil
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM sessions WHERE account_id = ? AND kind = ?
	`, id, auth.SessionParticipant); err != nil {
		return false, fmt.Errorf("revoke empty account sessions %s: %w", id, err)
	}
	if err := tx.Commit(); err != nil {
		return false, fmt.Errorf("soft delete empty account %s: commit: %w", id, err)
	}
	return true, nil
}

func revokeExpiredInvites(ctx context.Context, db *sql.DB, nowRaw string) (int, error) {
	res, err := db.ExecContext(ctx, `
		UPDATE invites
		SET revoked_at = ?
		WHERE expires_at < ? AND revoked_at IS NULL
	`, nowRaw, nowRaw)
	if err != nil {
		return 0, fmt.Errorf("revoke expired invites: %w", err)
	}
	aff, _ := res.RowsAffected()
	return int(aff), nil
}

// revokeInvitesOfDepartedAuthors отзывает живые ссылки, чей автор больше не
// действующий участник круга (вышел, исключён, заблокирован, удалён) и
// ссылки на сервер от заблокированных. Уборка идёт и по месту события, но
// один пропущенный отзыв оставлял вечно работающую ссылку (SEC-9).
func revokeInvitesOfDepartedAuthors(ctx context.Context, db *sql.DB, nowRaw string) (int, error) {
	res, err := db.ExecContext(ctx, `
		UPDATE invites SET revoked_at = ?
		WHERE revoked_at IS NULL
		  AND created_by_account_id IS NOT NULL
		  AND (
			EXISTS (
				SELECT 1 FROM accounts a
				WHERE a.id = invites.created_by_account_id
				  AND (a.blocked = 1 OR a.deleted_at IS NOT NULL)
			)
			OR (
				circle_id IS NOT NULL
				AND NOT EXISTS (
					SELECT 1 FROM memberships m
					WHERE m.circle_id = invites.circle_id
					  AND m.account_id = invites.created_by_account_id
					  AND m.status = 'active'
				)
			)
		  )
	`, nowRaw)
	if err != nil {
		return 0, fmt.Errorf("revoke invites of departed authors: %w", err)
	}
	aff, _ := res.RowsAffected()
	return int(aff), nil
}

// cleanStalePendingJoins убирает отложенные вступления с вышедшим сроком и
// те, чья ссылка отозвана: строка pending_circle_joins — это право войти.
func cleanStalePendingJoins(ctx context.Context, db *sql.DB, nowRaw string) (int, error) {
	res, err := db.ExecContext(ctx, `
		DELETE FROM pending_circle_joins
		WHERE expires_at IS NULL
		   OR expires_at < ?
		   OR (invite_id IS NOT NULL AND EXISTS (
			SELECT 1 FROM invites i
			WHERE i.id = pending_circle_joins.invite_id AND i.revoked_at IS NOT NULL
		   ))
	`, nowRaw)
	if err != nil {
		return 0, fmt.Errorf("clean stale pending joins: %w", err)
	}
	aff, _ := res.RowsAffected()
	return int(aff), nil
}

// deleteExpired removes rows whose timestamp column is before the boundary.
// Expired sessions and codes are already rejected on read; purging them keeps
// the tables (and the rate-limit log) from growing without bound.
func deleteExpired(ctx context.Context, db *sql.DB, table, column, before string) (int, error) {
	res, err := db.ExecContext(ctx, `DELETE FROM `+table+` WHERE `+column+` < ?`, before)
	if err != nil {
		return 0, fmt.Errorf("delete expired %s: %w", table, err)
	}
	aff, _ := res.RowsAffected()
	return int(aff), nil
}
