package chronicle

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Серверные задачи оживления из архива (C253). Состояния живут в базе, а не в
// памяти процесса: карточка на «Принять круг» перечитывает их с любого
// устройства, а сборка после перезапуска сервера подхватывается заново.

const (
	ReviveTaskUploading  = "uploading"
	ReviveTaskCollecting = "collecting"
	ReviveTaskDone       = "done"
	ReviveTaskFailed     = "failed"
)

// Сколько держать карточку итога «Готово» и «Не удалось» в списке задач.
// Карточку нельзя закрыть крестиком — она снимается завершением и временем.
const (
	reviveTaskDoneTTL   = 24 * time.Hour
	reviveTaskFailedTTL = 7 * 24 * time.Hour
)

type ReviveTask struct {
	ID                string
	AccountID         string
	Status            string
	CircleName        string
	CircleColor       string
	TotalBytes        int64
	UploadedBytes     int64 // принято в сессиях заливки этой задачи (серверная правда)
	OperationKey      string
	CircleID          string
	ResultPosts       int
	ResultNames       int
	ResultBytes       int64
	ResultVerified    bool
	ResultInvited     int
	ResultNotJoined   int
	ResultAlreadyHere int
	Error             string
	CreatedAt         time.Time
	UpdatedAt         time.Time
	PayloadJSON       string // манифест, таблицы, blob_map и параметры /start (только для воркера)
}

const reviveTaskSelectCols = `t.id, t.account_id, t.status, t.circle_name, t.circle_color,
	t.total_bytes, t.operation_key, t.circle_id, t.result_posts, t.result_names, t.result_bytes,
	t.result_verified, t.result_invited, t.result_not_joined, t.result_already_here, t.error,
	t.created_at, t.updated_at,
	(COALESCE((SELECT SUM(u.received_bytes) FROM upload_sessions u WHERE u.revive_task_id = t.id), 0) +
		COALESCE((SELECT SUM(b.size_bytes) FROM blobs b WHERE b.revive_task_id = t.id AND b.status = 'complete'), 0))`

func scanReviveTask(row interface{ Scan(...any) error }, withPayload bool) (ReviveTask, error) {
	var t ReviveTask
	var created, updated string
	dest := []any{
		&t.ID, &t.AccountID, &t.Status, &t.CircleName, &t.CircleColor,
		&t.TotalBytes, &t.OperationKey, &t.CircleID, &t.ResultPosts, &t.ResultNames, &t.ResultBytes,
		&t.ResultVerified, &t.ResultInvited, &t.ResultNotJoined, &t.ResultAlreadyHere, &t.Error,
		&created, &updated, &t.UploadedBytes,
	}
	if withPayload {
		dest = append(dest, &t.PayloadJSON)
	}
	if err := row.Scan(dest...); err != nil {
		return t, err
	}
	t.CreatedAt = parseTimeOrZero(created)
	t.UpdatedAt = parseTimeOrZero(updated)
	return t, nil
}

func (c *Chronicle) reviveTaskByWhere(ctx context.Context, where string, args ...any) (ReviveTask, error) {
	t, err := scanReviveTask(c.db.QueryRowContext(ctx, `SELECT `+reviveTaskSelectCols+`, t.payload_json FROM revive_tasks t WHERE `+where, args...), true)
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

// CreateReviveTask заводит задачу заливки или возвращает уже активную того же
// круга/ключа операции: повторный тик автозапуска не плодит две задачи.
func (c *Chronicle) CreateReviveTask(ctx context.Context, accountID, circleName, circleColor string, totalBytes int64, operationKey string) (ReviveTask, error) {
	if accountID == "" || circleName == "" || len(circleName) > 200 || totalBytes <= 0 {
		return ReviveTask{}, ErrInvalid
	}
	if operationKey != "" {
		existing, err := scanReviveTask(c.db.QueryRowContext(ctx, `SELECT `+reviveTaskSelectCols+` FROM revive_tasks t
			WHERE t.account_id = ? AND t.operation_key = ? AND t.status IN ('uploading', 'collecting')
			ORDER BY t.created_at LIMIT 1`, accountID, operationKey), false)
		if err == nil {
			return existing, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return ReviveTask{}, err
		}
	}
	now := time.Now().UTC()
	// Уборка старых завершённых карточек этой учётки — попутно с созданием.
	_, _ = c.db.ExecContext(ctx, `DELETE FROM revive_tasks WHERE account_id = ? AND status = 'done' AND updated_at < ?`, accountID, formatTime(now.Add(-reviveTaskDoneTTL)))
	_, _ = c.db.ExecContext(ctx, `DELETE FROM revive_tasks WHERE account_id = ? AND status = 'failed' AND updated_at < ?`, accountID, formatTime(now.Add(-reviveTaskFailedTTL)))

	id, err := newID()
	if err != nil {
		return ReviveTask{}, err
	}
	ts := formatTime(now)
	_, err = c.db.ExecContext(ctx, `INSERT INTO revive_tasks
		(id, account_id, status, circle_name, circle_color, total_bytes, operation_key, created_at, updated_at)
		VALUES (?, ?, 'uploading', ?, ?, ?, ?, ?, ?)`,
		id, accountID, circleName, circleColor, totalBytes, operationKey, ts, ts)
	if err != nil {
		return ReviveTask{}, err
	}
	return c.GetReviveTask(ctx, id, accountID)
}

// ListReviveTasks — задачи карточек на «Принять круг» для учётки: активные,
// неудачные за неделю и «Готово» за сутки. payload_json с таблицами не читается.
func (c *Chronicle) ListReviveTasks(ctx context.Context, accountID string) ([]ReviveTask, error) {
	now := time.Now().UTC()
	rows, err := c.db.QueryContext(ctx, `SELECT `+reviveTaskSelectCols+` FROM revive_tasks t
		WHERE t.account_id = ? AND (
			t.status IN ('uploading', 'collecting', 'failed') OR
			(t.status = 'done' AND t.updated_at >= ?)
		) ORDER BY t.created_at ASC, t.id ASC`, accountID, formatTime(now.Add(-reviveTaskDoneTTL)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ReviveTask{}
	for rows.Next() {
		t, err := scanReviveTask(rows, false)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (c *Chronicle) GetReviveTask(ctx context.Context, id, accountID string) (ReviveTask, error) {
	return c.reviveTaskByWhere(ctx, `t.id = ? AND t.account_id = ?`, id, accountID)
}

// GetReviveTaskInternal — задача по id для фонового воркера (с payload_json).
func (c *Chronicle) GetReviveTaskInternal(ctx context.Context, id string) (ReviveTask, error) {
	return c.reviveTaskByWhere(ctx, `t.id = ?`, id)
}

// HasUploadingReviveTask — можно ли привязать сессию загрузки к этой задаче
// этой учётки (uploading и повтор после failed).
func (c *Chronicle) HasUploadingReviveTask(ctx context.Context, id, accountID string) (bool, error) {
	var n int
	err := c.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM revive_tasks WHERE id = ? AND account_id = ? AND status IN ('uploading', 'failed')`, id, accountID).Scan(&n)
	return n > 0, err
}

// StartReviveTask — атомарный переход в collecting с записанным пакетом для
// воркера. started=false — задача уже собирается или готова: второй воркер не
// нужен, вернётся её текущее состояние.
func (c *Chronicle) StartReviveTask(ctx context.Context, id, accountID, payloadJSON string) (ReviveTask, bool, error) {
	res, err := c.db.ExecContext(ctx, `UPDATE revive_tasks
		SET status = 'collecting', payload_json = ?, error = '', updated_at = ?
		WHERE id = ? AND account_id = ? AND status IN ('uploading', 'failed')`,
		payloadJSON, formatTime(time.Now().UTC()), id, accountID)
	if err != nil {
		return ReviveTask{}, false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return ReviveTask{}, false, err
	}
	t, err := c.GetReviveTask(ctx, id, accountID)
	return t, n > 0, err
}

// FailReviveTask — только из collecting: поздняя ошибка старого прогона не
// перезаписывает новое состояние.
func (c *Chronicle) FailReviveTask(ctx context.Context, id, code string) error {
	_, err := c.db.ExecContext(ctx, `UPDATE revive_tasks
		SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'collecting'`,
		code, formatTime(time.Now().UTC()), id)
	return err
}

// SaveReviveTaskCircleTx — внутри транзакции вставки круга: circle_id и сверка
// записываются атомарно с самим кругом. Если процесс упадёт сразу после
// коммита, перезапуск увидит circle_id и закроет задачу без второго круга.
func SaveReviveTaskCircleTx(ctx context.Context, tx *sql.Tx, taskID, circleID string, posts, names int, bytes int64, verified bool) error {
	_, err := tx.ExecContext(ctx, `UPDATE revive_tasks
		SET circle_id = ?, result_posts = ?, result_names = ?, result_bytes = ?, result_verified = ?
		WHERE id = ?`, circleID, posts, names, bytes, verified, taskID)
	return err
}

// CompleteReviveTask — после вставки круга и рассылки приглашений: финальный
// статус и счётчики приглашений.
func (c *Chronicle) CompleteReviveTask(ctx context.Context, id string, posts, names int, bytes int64, verified bool, invited, notJoined, alreadyHere int) error {
	_, err := c.db.ExecContext(ctx, `UPDATE revive_tasks
		SET status = 'done', result_posts = ?, result_names = ?, result_bytes = ?, result_verified = ?,
			result_invited = ?, result_not_joined = ?, result_already_here = ?, error = '', updated_at = ?
		WHERE id = ? AND status = 'collecting'`,
		posts, names, bytes, verified, invited, notJoined, alreadyHere, formatTime(time.Now().UTC()), id)
	return err
}

// CollectingReviveTasks — задачи, застрявшие в сборе на остановке сервера.
func (c *Chronicle) CollectingReviveTasks(ctx context.Context) ([]ReviveTask, error) {
	rows, err := c.db.QueryContext(ctx, `SELECT `+reviveTaskSelectCols+` FROM revive_tasks t WHERE t.status = 'collecting'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ReviveTask
	for rows.Next() {
		t, err := scanReviveTask(rows, false)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// MarkReviveTaskAlreadyDone — круг уже вставлен до остановки сервера
// (circle_id записан в одной транзакции): закрываем карточку без повторного
// создания круга и без повторной рассылки писем.
func (c *Chronicle) MarkReviveTaskAlreadyDone(ctx context.Context, id string) error {
	_, err := c.db.ExecContext(ctx, `UPDATE revive_tasks
		SET status = 'done', updated_at = ? WHERE id = ? AND status = 'collecting' AND circle_id <> ''`,
		formatTime(time.Now().UTC()), id)
	return err
}
