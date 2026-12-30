-- Миграция 0009: серверные задачи оживления круга из архива (C253).
--
-- Просьба места и заливка блобов идут с устройства, сборка и сверка круга из
-- уже залитых блобов — фоновая задача сервера вне контекста HTTP-запроса.
-- Сессии заливки помечаются revive_task_id, чтобы карточка видела серверный
-- объём принятых байт. Служебная таблица: таблицы круга и их триггеры не
-- меняются.

CREATE TABLE IF NOT EXISTS revive_tasks (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('uploading', 'collecting', 'done', 'failed')),
    circle_name TEXT NOT NULL,
    circle_color TEXT NOT NULL DEFAULT '',
    total_bytes INTEGER NOT NULL CHECK (total_bytes > 0),
    operation_key TEXT NOT NULL DEFAULT '',
    circle_id TEXT NOT NULL DEFAULT '',
    result_posts INTEGER NOT NULL DEFAULT 0,
    result_names INTEGER NOT NULL DEFAULT 0,
    result_bytes INTEGER NOT NULL DEFAULT 0,
    result_verified INTEGER NOT NULL DEFAULT 0,
    result_invited INTEGER NOT NULL DEFAULT 0,
    result_not_joined INTEGER NOT NULL DEFAULT 0,
    result_already_here INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_revive_tasks_account ON revive_tasks (account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_revive_tasks_status ON revive_tasks (status);

ALTER TABLE upload_sessions ADD COLUMN revive_task_id TEXT REFERENCES revive_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_upload_sessions_revive_task ON upload_sessions (revive_task_id);

ALTER TABLE blobs ADD COLUMN revive_task_id TEXT REFERENCES revive_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_blobs_revive_task ON blobs (revive_task_id);
