-- Схема 4 (план 76, встроенный канал): журнал сигналов уведомлений.
-- Тот же push.Signal, что у Web Push, но пишется на сервер: встроенный
-- клиент забирает его сам (pull — GET /api/v1/notify/pending, FGS —
-- GET /api/v1/notify/stream) и не зависит от доставщика и push_server.
-- payload — сериализованный Signal; курсор клиента — id последнего
-- прочитанного сигнала. TTL 24 ч чистит jobs (routine).
CREATE TABLE IF NOT EXISTS notify_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notify_signals_account ON notify_signals (account_id, id);
