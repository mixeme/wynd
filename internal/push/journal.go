package push

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

// Журнал сигналов (план 76, встроенный канал): тот же push.Signal, что у Web
// Push, но пишется на сервер, чтобы встроенный клиент забирал его сам — без
// доставщика и push_server. Курсор клиента — id последнего прочитанного сигнала.
//
// Журнал ведётся рядом с доставкой, а не внутри неё: SendSignal отвечает
// ErrNotConfigured, когда VAPID-ключей нет, — установка без Web Push всё равно
// должна копить сигналы для встроенного канала.

// StoredSignal — сигнал журнала с его курсором.
type StoredSignal struct {
	ID      int64  `json:"id"`
	Signal  Signal `json:"-"`
	Payload string `json:"-"`
}

// AppendSignal пишет сигнал в журнал аккаунта и возвращает его курсор.
// Вызов без VAPID-ключей и без подписок не мешает: журнал ведётся всегда.
func (s *Service) AppendSignal(ctx context.Context, accountID string, sig Signal, now time.Time) (int64, error) {
	if s == nil || s.db == nil || accountID == "" || sig.Type == "" {
		return 0, ErrInvalid
	}
	payload, err := json.Marshal(sig)
	if err != nil {
		return 0, fmt.Errorf("push: marshal signal: %w", err)
	}
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO notify_signals (account_id, payload, created_at) VALUES (?, ?, ?)
	`, accountID, string(payload), xtime.Format(xtime.UTCOrNow(now)))
	if err != nil {
		return 0, fmt.Errorf("push: append signal: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, fmt.Errorf("push: append signal id: %w", err)
	}
	return id, nil
}

// SignalsSince отдаёт сигналы аккаунта с курсором больше since (первые limit).
// limit <= 0 означает разумный максимум пачки.
func (s *Service) SignalsSince(ctx context.Context, accountID string, since int64, limit int) ([]StoredSignal, error) {
	if s == nil || s.db == nil || accountID == "" {
		return nil, ErrInvalid
	}
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, payload FROM notify_signals
		WHERE account_id = ? AND id > ?
		ORDER BY id ASC
		LIMIT ?
	`, accountID, since, limit)
	if err != nil {
		return nil, fmt.Errorf("push: signals since: %w", err)
	}
	defer rows.Close()
	var out []StoredSignal
	for rows.Next() {
		var st StoredSignal
		if err := rows.Scan(&st.ID, &st.Payload); err != nil {
			return nil, fmt.Errorf("push: scan signal: %w", err)
		}
		if err := json.Unmarshal([]byte(st.Payload), &st.Signal); err != nil {
			return nil, fmt.Errorf("push: unmarshal signal: %w", err)
		}
		out = append(out, st)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("push: signals: %w", err)
	}
	return out, nil
}

// LatestSignalID — курсор для первой установки: ставится на текущий максимум,
// чтобы не доставлять пачку старых сигналов (план 76).
func (s *Service) LatestSignalID(ctx context.Context, accountID string) (int64, error) {
	if s == nil || s.db == nil || accountID == "" {
		return 0, ErrInvalid
	}
	var id sql.NullInt64
	if err := s.db.QueryRowContext(ctx, `
		SELECT MAX(id) FROM notify_signals WHERE account_id = ?
	`, accountID).Scan(&id); err != nil {
		return 0, fmt.Errorf("push: latest signal id: %w", err)
	}
	return id.Int64, nil
}

// DeleteSignalsBefore удаляет сигналы старше before (TTL-чистка журнала).
func (s *Service) DeleteSignalsBefore(ctx context.Context, before time.Time) (int64, error) {
	if s == nil || s.db == nil {
		return 0, ErrInvalid
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM notify_signals WHERE created_at < ?`, xtime.Format(before))
	if err != nil {
		return 0, fmt.Errorf("push: delete old signals: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("push: delete old signals rows: %w", err)
	}
	return n, nil
}
