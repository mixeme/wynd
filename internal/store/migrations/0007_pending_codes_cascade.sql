-- Миграция 0007: pending_codes.invite_id — ON DELETE CASCADE (C229/C231 хвост).
--
-- Ревью 20.12: FK pending_codes.invite_id REFERENCES invites(id) без
-- ON DELETE CASCADE срывал DeleteCircle: при удалении круга (и его
-- приглашений) SQLite не мог удалить запись invites, потому что
-- pending_codes ссылалась на неё. Исправление — каскад.
--
-- SQLite не умеет ALTER TABLE ADD CONSTRAINT, поэтому таблица пересоздаётся
-- (паттерн 0005/0006). Данные pending_codes — временные коды, теряются
-- при пересборке; это допустимо: они живут минуты.
PRAGMA foreign_keys = OFF;

CREATE TABLE pending_codes_new (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    client_ip TEXT NOT NULL,
    flow TEXT NOT NULL CHECK (flow IN ('login', 'register', 'invite', 'email_change')),
    invite_id TEXT REFERENCES invites(id) ON DELETE CASCADE,
    invite_name TEXT,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

INSERT INTO pending_codes_new
    (id, email, code_hash, attempts, client_ip, flow, invite_id, invite_name, account_id, expires_at, created_at)
SELECT id, email, code_hash, attempts, client_ip, flow, invite_id, invite_name, account_id, expires_at, created_at
FROM pending_codes;

DROP TABLE pending_codes;
ALTER TABLE pending_codes_new RENAME TO pending_codes;

CREATE INDEX IF NOT EXISTS idx_pending_codes_email ON pending_codes (email, created_at);
CREATE INDEX IF NOT EXISTS idx_pending_codes_account ON pending_codes (account_id) WHERE account_id IS NOT NULL;

PRAGMA foreign_keys = ON;