-- Миграция 0008: индексы для каскада удаления круга и проверки ссылок на блоб (C254).
--
-- Без ведущего индекса по дочернему столбцу внешнего ключа SQLite при каскаде
-- делает полное сканирование таблицы на каждую удаляемую строку родителя:
-- day_covers(post_id) на каждый пост круга, identity_id на каждое лицо и т.д.
-- Те же столбцы blob_id / avatar_blob_id / cover_blob_id проверяются на каждый
-- освобождаемый блоб в IsReferenced и на каждый DELETE FROM blobs через FK
-- pay_requests.blob_id. Только индексы, данные и ограничения не меняются.

CREATE INDEX IF NOT EXISTS idx_day_covers_post ON day_covers (post_id);
CREATE INDEX IF NOT EXISTS idx_day_covers_identity ON day_covers (identity_id);
CREATE INDEX IF NOT EXISTS idx_day_covers_blob ON day_covers (blob_id);
CREATE INDEX IF NOT EXISTS idx_days_cover_blob ON days (cover_blob_id);
CREATE INDEX IF NOT EXISTS idx_identity_names_identity ON identity_names (identity_id);
CREATE INDEX IF NOT EXISTS idx_identity_names_avatar ON identity_names (avatar_blob_id);
CREATE INDEX IF NOT EXISTS idx_circles_avatar ON circles (avatar_blob_id);
CREATE INDEX IF NOT EXISTS idx_posts_identity ON posts (identity_id);
CREATE INDEX IF NOT EXISTS idx_comments_identity ON comments (identity_id);
CREATE INDEX IF NOT EXISTS idx_reactions_identity ON reactions (identity_id);
CREATE INDEX IF NOT EXISTS idx_reactions_circle ON reactions (circle_id);
CREATE INDEX IF NOT EXISTS idx_events_actor_identity ON events (actor_identity_id);
CREATE INDEX IF NOT EXISTS idx_memberships_identity ON memberships (identity_id);
CREATE INDEX IF NOT EXISTS idx_day_titles_identity ON day_titles (identity_id);
CREATE INDEX IF NOT EXISTS idx_pay_requests_blob ON pay_requests (blob_id);
CREATE INDEX IF NOT EXISTS idx_read_cursors_circle ON read_cursors (circle_id);
CREATE INDEX IF NOT EXISTS idx_response_cursors_circle ON response_cursors (circle_id);
CREATE INDEX IF NOT EXISTS idx_circle_pins_circle ON circle_pins (circle_id);
CREATE INDEX IF NOT EXISTS idx_circle_group_items_circle ON circle_group_items (circle_id);
CREATE INDEX IF NOT EXISTS idx_circle_notify_prefs_circle ON circle_notify_prefs (circle_id);
CREATE INDEX IF NOT EXISTS idx_pending_circle_joins_circle ON pending_circle_joins (circle_id);
CREATE INDEX IF NOT EXISTS idx_pending_circle_joins_invite ON pending_circle_joins (invite_id);
CREATE INDEX IF NOT EXISTS idx_quota_requests_circle ON quota_requests (circle_id);
CREATE INDEX IF NOT EXISTS idx_move_snapshots_circle ON move_snapshots (circle_id);
CREATE INDEX IF NOT EXISTS idx_circle_moves_snapshot ON circle_moves (snapshot_id);
