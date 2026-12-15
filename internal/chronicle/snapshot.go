package chronicle

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"time"
)

// CircleSummary is a circle row for the participant list.
type CircleSummary struct {
	ID             string
	Name           string
	Color          string
	AvatarBlobID   string
	Status         MembershipStatus
	Unread      int
	LastReadSeq int64
	LastSummary string
	LastAt      *time.Time
}

type lastVisibleEvent struct {
	summary string
	at      time.Time
}

// ListAccountCircles returns circles the account belongs to with unread counts.
func (c *Chronicle) ListAccountCircles(ctx context.Context, accountID string) ([]CircleSummary, error) {
	rows, err := c.db.QueryContext(ctx, `
		SELECT c.id, c.name, c.color, c.avatar_blob_id, m.status
		FROM memberships m
		JOIN circles c ON c.id = m.circle_id
		WHERE m.account_id = ?
		ORDER BY c.name
	`, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CircleSummary
	for rows.Next() {
		var s CircleSummary
		var status string
		var avatar sql.NullString
		if err := rows.Scan(&s.ID, &s.Name, &s.Color, &avatar, &status); err != nil {
			return nil, err
		}
		s.Status = MembershipStatus(status)
		if avatar.Valid {
			s.AvatarBlobID = avatar.String
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, nil
	}

	cursors, err := c.batchReadCursors(ctx, accountID)
	if err != nil {
		return nil, err
	}
	unread, err := c.batchUnreadPostCounts(ctx, accountID)
	if err != nil {
		return nil, err
	}
	lastEvents, err := c.batchLastVisibleEvents(ctx, accountID)
	if err != nil {
		return nil, err
	}

	for i := range out {
		id := out[i].ID
		out[i].LastReadSeq = cursors[id]
		out[i].Unread = unread[id]
		if ev, ok := lastEvents[id]; ok {
			out[i].LastSummary = ev.summary
			at := ev.at
			out[i].LastAt = &at
		}
	}
	return out, nil
}

func (c *Chronicle) batchReadCursors(ctx context.Context, accountID string) (map[string]int64, error) {
	rows, err := c.db.QueryContext(ctx, `
		SELECT circle_id, last_read_seq FROM read_cursors
		WHERE account_id = ?
	`, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]int64)
	for rows.Next() {
		var circleID string
		var seq int64
		if err := rows.Scan(&circleID, &seq); err != nil {
			return nil, err
		}
		out[circleID] = seq
	}
	return out, rows.Err()
}

func (c *Chronicle) batchUnreadPostCounts(ctx context.Context, accountID string) (map[string]int, error) {
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT p.circle_id, COUNT(*)
		FROM posts p
		JOIN memberships m ON m.circle_id = p.circle_id AND m.account_id = ?
		LEFT JOIN read_cursors rc ON rc.account_id = m.account_id AND rc.circle_id = p.circle_id
		WHERE p.deleted = 0
		  AND p.event_seq > COALESCE(rc.last_read_seq, 0)
		  AND %s
		GROUP BY p.circle_id
	`, sqlVisibleAtMembership("p.created_at")), accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]int)
	for rows.Next() {
		var circleID string
		var n int
		if err := rows.Scan(&circleID, &n); err != nil {
			return nil, err
		}
		out[circleID] = n
	}
	return out, rows.Err()
}

func (c *Chronicle) batchLastVisibleEvents(ctx context.Context, accountID string) (map[string]lastVisibleEvent, error) {
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT circle_id, summary, created_at FROM (
			SELECT e.circle_id, e.summary, e.created_at,
				ROW_NUMBER() OVER (PARTITION BY e.circle_id ORDER BY e.seq DESC) AS rn
			FROM events e
			JOIN memberships m ON m.circle_id = e.circle_id AND m.account_id = ?
			WHERE e.summary != ''
			  AND %s
		) t
		WHERE rn = 1
	`, sqlEventVisibleAtMembership("e.created_at")), accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]lastVisibleEvent)
	for rows.Next() {
		var circleID, summary, created string
		if err := rows.Scan(&circleID, &summary, &created); err != nil {
			return nil, err
		}
		at, err := parseTime(created)
		if err != nil {
			return nil, fmt.Errorf("last visible event created_at: %w", err)
		}
		out[circleID] = lastVisibleEvent{summary: summary, at: at}
	}
	return out, rows.Err()
}

// FeedPost is a post with nested comments and reactions for snapshot APIs.
type FeedPost struct {
	Post      Post
	Media     []PostMedia
	Comments  []Comment
	Reactions []Reaction
}

// FeedSnapshot returns visible posts ordered by created_at descending.
func (c *Chronicle) FeedSnapshot(ctx context.Context, circleID, accountID string) ([]FeedPost, error) {
	posts, _, err := c.FeedPage(ctx, circleID, accountID, nil)
	return posts, err
}

// GridItem is a photo or video tile for the grid view.
// BlobID — сам файл. У ролика плитку рисует PosterBlobID — JPEG его кадра;
// пусто — ролик отправлен без кадра, и клиент качать его ради плитки не должен.
type GridItem struct {
	PostID       string
	BlobID       string
	EntryDate    string
	CreatedAt    time.Time
	IsCover      bool
	Kind         string
	PosterBlobID string
	// DurationMs — длительность ролика для угла плитки (4.16а); 0 — не знаем.
	DurationMs int64
}

// GridSnapshot returns visible photo media ordered by post created_at descending.
func (c *Chronicle) GridSnapshot(ctx context.Context, circleID, accountID string) ([]GridItem, error) {
	items, _, err := c.GridPage(ctx, circleID, accountID, nil)
	return items, err
}

// MapPin is a geotagged media point for the map view.
type MapPin struct {
	PostID     string
	BlobID     string
	EntryDate  string
	CreatedAt  time.Time
	GeoLat     float64
	GeoLng     float64
	AuthorName string
	Body       string
}

// MapSnapshot returns visible geotagged media ordered by post created_at descending.
func (c *Chronicle) MapSnapshot(ctx context.Context, circleID, accountID string) ([]MapPin, error) {
	pins, _, err := c.MapPage(ctx, circleID, accountID, nil)
	return pins, err
}

// DaySummary is a day projection row visible to the account.
type DaySummary struct {
	Day       Day
	PostCount int
	// Запасная обложка, если обложку дня не выбирали, и число фото дня (C17).
	FallbackCoverBlobID string
	PhotoCount          int
	// Обложка дня (выбранная или запасная) — ролик: CoverIsVideo, а
	// CoverImageBlobID — JPEG его кадра, если отправитель его приложил.
	CoverIsVideo     bool
	CoverImageBlobID string
}

// DaysSnapshot returns days with at least one visible post, ordered by entry_date descending.
//
// Три запроса на весь экран, а не 3N+1 (REF-6, CHR-2): дни, счёт видимых
// записей по дням и сроки правки названия и обложки. Прежний обход считал
// записи дня по одной и на каждую спрашивал CanReadEvent отдельным запросом,
// то есть стоил тем дороже, чем длиннее круг.
func (c *Chronicle) DaysSnapshot(ctx context.Context, circleID, accountID string) ([]DaySummary, error) {
	if err := c.requireReader(ctx, circleID, accountID); err != nil {
		return nil, err
	}
	counts, err := c.visiblePostCountsByDay(ctx, circleID, accountID)
	if err != nil {
		return nil, err
	}
	if len(counts) == 0 {
		return nil, nil
	}
	fallbackCovers, photoCounts, err := c.dayMediaFacts(ctx, circleID, accountID)
	if err != nil {
		return nil, err
	}
	posters, err := c.videoPosters(ctx, circleID)
	if err != nil {
		return nil, err
	}

	// Название и обложка дня — сказанное в свой момент: их видит тот, кто
	// тогда был в круге. День виден по своей записи, но название, данное до
	// вступления, новичку не показывается (как запись до вступления).
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT d.circle_id, d.entry_date,
		  CASE WHEN t.event_seq IS NOT NULL AND %s THEN d.title END,
		  CASE WHEN dc.event_seq IS NOT NULL AND cp.deleted = 0 AND %s AND %s THEN d.cover_post_id END,
		  CASE WHEN dc.event_seq IS NOT NULL AND cp.deleted = 0 AND %s AND %s THEN d.cover_blob_id END
		FROM days d
		JOIN memberships m ON m.circle_id = d.circle_id AND m.account_id = ?
		LEFT JOIN day_titles t ON t.event_seq = d.title_event_seq
		LEFT JOIN day_covers dc ON dc.event_seq = d.cover_event_seq
		LEFT JOIN posts cp ON cp.id = d.cover_post_id
		WHERE d.circle_id = ?
		ORDER BY d.entry_date DESC
	`, sqlVisibleAtMembership("t.created_at"),
		sqlVisibleAtMembership("dc.created_at"), sqlVisibleAtMembership("cp.created_at"),
		sqlVisibleAtMembership("dc.created_at"), sqlVisibleAtMembership("cp.created_at"),
	), accountID, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DaySummary
	for rows.Next() {
		var d Day
		var title, coverPost, coverBlob sql.NullString
		if err := rows.Scan(&d.CircleID, &d.EntryDate, &title, &coverPost, &coverBlob); err != nil {
			return nil, err
		}
		count := counts[d.EntryDate]
		if count == 0 {
			continue
		}
		if title.Valid {
			d.Title = title.String
		}
		if coverPost.Valid {
			d.CoverPostID = coverPost.String
		}
		fileID := ""
		if coverBlob.Valid {
			d.CoverBlobID = coverBlob.String
			fileID = coverBlob.String
		} else {
			fileID = fallbackCovers[d.EntryDate]
		}
		// Обложкой остаётся сам ролик — его и выбирали; рисует её кадр.
		image, isVideo := posters[fileID]
		out = append(out, DaySummary{
			Day: d, PostCount: count,
			FallbackCoverBlobID: fallbackCovers[d.EntryDate],
			PhotoCount:          photoCounts[d.EntryDate],
			CoverIsVideo:        isVideo,
			CoverImageBlobID:    image,
		})
	}
	return out, rows.Err()
}

// visiblePostCountsByDay считает видимые записи сразу по всем дням круга.
func (c *Chronicle) visiblePostCountsByDay(ctx context.Context, circleID, accountID string) (map[string]int, error) {
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT p.entry_date, COUNT(*)
		FROM posts p
		JOIN memberships m ON m.circle_id = p.circle_id AND m.account_id = ?
		WHERE p.circle_id = ? AND p.deleted = 0
		  AND %s
		GROUP BY p.entry_date
	`, sqlVisibleAtMembership("p.created_at")), accountID, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]int)
	for rows.Next() {
		var date string
		var n int
		if err := rows.Scan(&date, &n); err != nil {
			return nil, err
		}
		out[date] = n
	}
	return out, rows.Err()
}

// dayMediaFacts — запасная обложка и число фото каждого дня по видимым
// участнику записям (план 46, C17). Обложка — из первой по времени записи
// дня, где есть фото, видео или обложка звука: отмеченная обложка записи,
// иначе первое фото, иначе первое видео, иначе обложка звука.
func (c *Chronicle) dayMediaFacts(ctx context.Context, circleID, accountID string) (covers map[string]string, photos map[string]int, err error) {
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT p.entry_date, p.id, pm.kind, pm.blob_id, pm.is_cover, COALESCE(pm.audio_cover_blob_id, '')
		FROM posts p
		JOIN memberships m ON m.circle_id = p.circle_id AND m.account_id = ?
		JOIN post_media pm ON pm.post_id = p.id
		WHERE p.circle_id = ? AND p.deleted = 0
		  AND (pm.kind IN ('photo', 'video') OR COALESCE(pm.audio_cover_blob_id, '') != '')
		  AND %s
		ORDER BY p.entry_date, p.created_at, p.id, pm.sort_order
	`, sqlVisibleAtMembership("p.created_at")), accountID, circleID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	covers = make(map[string]string)
	photos = make(map[string]int)
	// Кандидаты первой записи дня с медиа: ранг меньше — лучше.
	type pick struct {
		postID string
		blob   string
		rank   int
	}
	best := make(map[string]pick)
	for rows.Next() {
		var date, postID, kind, blob, audioCover string
		var isCover bool
		if err := rows.Scan(&date, &postID, &kind, &blob, &isCover, &audioCover); err != nil {
			return nil, nil, err
		}
		if kind == string(MediaPhoto) {
			photos[date]++
		}
		var cand pick
		switch {
		case (kind == string(MediaPhoto) || kind == string(MediaVideo)) && isCover:
			cand = pick{postID, blob, 0}
		case kind == string(MediaPhoto):
			cand = pick{postID, blob, 1}
		case kind == string(MediaVideo):
			cand = pick{postID, blob, 2}
		default:
			cand = pick{postID, audioCover, 3}
		}
		cur, ok := best[date]
		if !ok || (cur.postID == postID && cand.rank < cur.rank) {
			best[date] = cand
		}
	}
	for date, b := range best {
		covers[date] = b.blob
	}
	return covers, photos, rows.Err()
}

// videoPosters — ролики круга: блоб ролика → JPEG его кадра, пусто — без кадра.
func (c *Chronicle) videoPosters(ctx context.Context, circleID string) (map[string]string, error) {
	rows, err := c.db.QueryContext(ctx, `
		SELECT pm.blob_id, COALESCE(pm.video_poster_blob_id, '')
		FROM post_media pm
		JOIN posts p ON p.id = pm.post_id
		WHERE p.circle_id = ? AND p.deleted = 0 AND pm.kind = 'video'
	`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]string)
	for rows.Next() {
		var blob, poster string
		if err := rows.Scan(&blob, &poster); err != nil {
			return nil, err
		}
		out[blob] = poster
	}
	return out, rows.Err()
}

// DayPostsSnapshot returns visible posts for a day ordered by captured_at then created_at.
func (c *Chronicle) DayPostsSnapshot(ctx context.Context, circleID, accountID, entryDate string) ([]FeedPost, error) {
	if err := c.requireReader(ctx, circleID, accountID); err != nil {
		return nil, err
	}
	scope, err := c.newReadScope(ctx, circleID, accountID)
	if err != nil {
		return nil, err
	}
	ids, err := c.visiblePostIDs(ctx, circleID, accountID, "entry_date = ?", "datetime(COALESCE(captured_at, created_at)) ASC", SnapshotPostLimit, entryDate)
	if err != nil {
		return nil, err
	}
	return c.buildFeedPosts(ctx, ids, circleID, scope)
}

// RequireReader checks that account may read content in the circle.
func (c *Chronicle) RequireReader(ctx context.Context, circleID, accountID string) error {
	return c.requireReader(ctx, circleID, accountID)
}

func scanCommentRow(rows *sql.Rows) (Comment, error) {
	var cm Comment
	var body sql.NullString
	var ew sql.NullInt64
	var until sql.NullString
	var deleted int
	var created string
	err := rows.Scan(&cm.ID, &cm.CircleID, &cm.PostID, &cm.EventSeq, &cm.IdentityID, &cm.AuthorName, &body,
		&created, &ew, &until, &deleted)
	if err != nil {
		return Comment{}, err
	}
	if body.Valid {
		cm.Body = body.String
	}
	cm.CreatedAt, _ = parseTime(created)
	cm.EditWindow, _ = editWindowFromSQL(ew)
	cm.EditableUntil, _ = parseEditableUntil(until)
	cm.Deleted = deleted == 1
	return cm, nil
}

func scanReactionRow(rows *sql.Rows) (Reaction, error) {
	var rx Reaction
	var ew sql.NullInt64
	var until sql.NullString
	var deleted int
	var created string
	err := rows.Scan(&rx.ID, &rx.CircleID, &rx.PostID, &rx.EventSeq, &rx.IdentityID, &rx.AuthorName, &rx.Emoji,
		&created, &ew, &until, &deleted)
	if err != nil {
		return Reaction{}, err
	}
	rx.CreatedAt, _ = parseTime(created)
	rx.EditWindow, _ = editWindowFromSQL(ew)
	rx.EditableUntil, _ = parseEditableUntil(until)
	rx.Deleted = deleted == 1
	return rx, nil
}

type FeedEventSummary struct {
	Seq       int64
	Summary   string
	CreatedAt time.Time
	// Day — открытка дня (3.20): у записей «назвали день» и «выбрали обложку».
	Day *FeedDayCard
	// Identity event fields (82): kind of service event, actor identity at the time,
	// actor name at the time, and raw payload for photo resolution.
	EventType        string
	ActorIdentityID  string
	ActorName        string
	Payload          string
}

// FeedDayCard — день, каким он стал после этой записи журнала: название и
// обложка вместе, если оба есть, что бы из двух ни меняли (3.21).
type FeedDayCard struct {
	EntryDate        string
	Title            string
	CoverBlobID      string
	CoverIsVideo     bool
	CoverImageBlobID string
	// Caption — что сделали: «Мама назвала день и выбрала обложку».
	Caption string
}

// dayCardMergeWindow — назвали день и выбрали обложку «разом»: соседние
// записи одного человека за один день в этих пределах идут одной открыткой,
// сколько бы раз подряд он ни менял название и обложку.
const dayCardMergeWindow = 10 * time.Minute

type FeedMeta struct {
	Events          []FeedEventSummary
	VisibleFrom     *time.Time
	CircleStartedAt time.Time
}

// FeedMetaForAccount returns the feed frame for a reader: visible service events and the visibility bounds.
func (c *Chronicle) FeedMetaForAccount(ctx context.Context, circleID, accountID string) (FeedMeta, error) {
	if err := c.requireReader(ctx, circleID, accountID); err != nil {
		return FeedMeta{}, err
	}
	// Одна загрузка отрезков видимости на весь снимок: раньше каждая строка
	// служебной истории заново читала membership и membership_spans (ревью
	// 02.12, № 4).
	scope, err := c.newReadScope(ctx, circleID, accountID)
	if err != nil {
		return FeedMeta{}, err
	}
	events, err := c.feedServiceEvents(ctx, circleID, accountID, scope)
	if err != nil {
		return FeedMeta{}, err
	}
	visibleFrom, circleStartedAt, err := c.feedVisibilityBounds(ctx, circleID, scope)
	if err != nil {
		return FeedMeta{}, err
	}
	return FeedMeta{
		Events:          events,
		VisibleFrom:     visibleFrom,
		CircleStartedAt: circleStartedAt,
	}, nil
}

func (c *Chronicle) feedServiceEvents(ctx context.Context, circleID, accountID string,
	scope *readScope) ([]FeedEventSummary, error) {
	// Видимость — в SQL, а не проверкой каждой строки: стоимость растёт с
	// числом видимых событий, а не со всей историей круга. Граница ended_at
	// включительная, как у CanReadServiceEvent.
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT e.seq, e.summary, e.created_at, e.event_type,
		  COALESCE(e.actor_identity_id, ''), e.actor_name, e.payload,
		  COALESCE(json_extract(e.payload, '$.entry_date'), '')
		FROM events e
		WHERE e.circle_id = ? AND e.summary != ''
		  AND (e.is_service = 1 OR e.event_type IN ('day.titled', 'day.cover_set', 'day.title_cleared', 'day.cover_cleared'))
		  AND %s
		ORDER BY e.seq DESC
	`, sqlServiceVisibleAt("e.created_at")), circleID, circleID, accountID)
	if err != nil {
		return nil, err
	}
	var visible []feedEventRow
	hasDay := false
	for rows.Next() {
		var ev feedEventRow
		var created string
		if err := rows.Scan(&ev.Seq, &ev.Summary, &created, &ev.eventType,
			&ev.actorID, &ev.actorName, &ev.payload, &ev.entryDate); err != nil {
			rows.Close()
			return nil, err
		}
		ev.CreatedAt, _ = parseTime(created)
		hasDay = hasDay || ev.isDaySet()
		visible = append(visible, ev)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if hasDay {
		if visible, err = c.attachDayCards(ctx, circleID, accountID, scope, visible); err != nil {
			return nil, err
		}
	}
	out := make([]FeedEventSummary, len(visible))
	for i, ev := range visible {
		out[i] = ev.FeedEventSummary
		out[i].EventType = ev.eventType
		out[i].ActorIdentityID = ev.actorID
		out[i].ActorName = ev.actorName
		out[i].Payload = ev.payload
	}
	return out, nil
}

type feedEventRow struct {
	FeedEventSummary
	eventType string
	actorID   string
	actorName string
	payload   string
	entryDate string
}

func (ev feedEventRow) isDaySet() bool {
	return ev.eventType == "day.titled" || ev.eventType == "day.cover_set"
}

func (ev feedEventRow) isDaySaid() bool {
	return ev.isDaySet() || ev.eventType == "day.title_cleared" || ev.eventType == "day.cover_cleared"
}

// daySaidRow — строка истории названия или обложки дня. Пустое значение —
// «убрали».
type daySaidRow struct {
	seq       int64
	value     string
	createdAt time.Time
	// postAt — когда появилась запись, чей файл выбран обложкой.
	postAt time.Time
}

// daySaidAsOf — последняя строка истории не позже seq (rows — по возрастанию seq).
func daySaidAsOf(rows []daySaidRow, seq int64) (daySaidRow, bool) {
	i := sort.Search(len(rows), func(i int) bool { return rows[i].seq > seq })
	if i == 0 {
		return daySaidRow{}, false
	}
	return rows[i-1], true
}

// attachDayCards кладёт в записи «назвали день» и «выбрали обложку» открытку
// дня и склеивает сделанное разом в одну (events — от новых к старым).
func (c *Chronicle) attachDayCards(ctx context.Context, circleID, accountID string,
	scope *readScope, events []feedEventRow) ([]feedEventRow, error) {
	titles, err := c.daySaidHistory(ctx, `
		SELECT entry_date, event_seq, title, created_at, created_at FROM day_titles
		WHERE circle_id = ? ORDER BY event_seq
	`, circleID)
	if err != nil {
		return nil, err
	}
	covers, err := c.daySaidHistory(ctx, `
		SELECT dc.entry_date, dc.event_seq, dc.blob_id, dc.created_at, p.created_at
		FROM day_covers dc
		JOIN posts p ON p.id = dc.post_id AND p.deleted = 0
		WHERE dc.circle_id = ? ORDER BY dc.event_seq
	`, circleID)
	if err != nil {
		return nil, err
	}
	posters, err := c.videoPosters(ctx, circleID)
	if err != nil {
		return nil, err
	}
	// Обложку не выбирали — в открытке та же фотография, что у дня на «Днях»
	// (кадр 3.22, решение владельца 2026-10-13, план 46, C34).
	fallbackCovers, _, err := c.dayMediaFacts(ctx, circleID, accountID)
	if err != nil {
		return nil, err
	}
	// Название и обложка — сказанное в свой момент: данное до вступления
	// новичку не показывается, как и в «Днях». Отрезки уже прочитаны один раз
	// на снимок (ревью 02.12, № 4).
	canRead := scope.canRead
	genders := make(map[string]Gender)
	gender := func(identityID string) Gender {
		if identityID == "" {
			return GenderNone
		}
		g, ok := genders[identityID]
		if !ok {
			g = c.identityGender(ctx, c.db, identityID)
			genders[identityID] = g
		}
		return g
	}

	// Сосед по истории дня: следующая (более старая) запись о том же дне.
	// Один проход по датам вместо поиска вперёд на каждую запись.
	nextOlder := make([]int, len(events))
	for i := range nextOlder {
		nextOlder[i] = -1
	}
	nextForDate := make(map[string]int)
	for i := len(events) - 1; i >= 0; i-- {
		if !events[i].isDaySaid() || events[i].entryDate == "" {
			continue
		}
		if next, ok := nextForDate[events[i].entryDate]; ok {
			nextOlder[i] = next
		}
		nextForDate[events[i].entryDate] = i
	}

	merged := make(map[int]bool)
	out := make([]feedEventRow, 0, len(events))
	for i, ev := range events {
		if merged[i] {
			continue
		}
		if !ev.isDaySet() || ev.entryDate == "" {
			out = append(out, ev)
			continue
		}
		titled := ev.eventType == "day.titled"
		cover := !titled
		// Цепочка: каждая более старая запись — не дальше окна от соседней.
		for last, j := i, nextOlder[i]; j >= 0 && !merged[j]; last, j = j, nextOlder[j] {
			prev := events[j]
			if !prev.isDaySet() || prev.actorID != ev.actorID ||
				events[last].CreatedAt.Sub(prev.CreatedAt) > dayCardMergeWindow {
				break
			}
			merged[j] = true
			if prev.eventType == "day.titled" {
				titled = true
			} else {
				cover = true
			}
		}
		card := &FeedDayCard{
			EntryDate: ev.entryDate,
			Caption:   captionDayCard(gender(ev.actorID), ev.actorName, titled, cover),
		}
		if t, ok := daySaidAsOf(titles[ev.entryDate], ev.Seq); ok && t.value != "" {
			if canRead(t.createdAt) {
				card.Title = t.value
			}
		}
		if cv, ok := daySaidAsOf(covers[ev.entryDate], ev.Seq); ok && cv.value != "" {
			if canRead(cv.createdAt) && canRead(cv.postAt) {
				card.CoverBlobID = cv.value
				card.CoverImageBlobID, card.CoverIsVideo = posters[cv.value]
			}
		}
		if card.CoverBlobID == "" {
			if fb := fallbackCovers[ev.entryDate]; fb != "" {
				card.CoverBlobID = fb
				card.CoverImageBlobID, card.CoverIsVideo = posters[fb]
			}
		}
		ev.Day = card
		out = append(out, ev)
	}
	return out, nil
}

func (c *Chronicle) daySaidHistory(ctx context.Context, query, circleID string) (map[string][]daySaidRow, error) {
	rows, err := c.db.QueryContext(ctx, query, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string][]daySaidRow)
	for rows.Next() {
		var date, created, postCreated string
		var r daySaidRow
		if err := rows.Scan(&date, &r.seq, &r.value, &created, &postCreated); err != nil {
			return nil, err
		}
		r.createdAt, _ = parseTime(created)
		r.postAt, _ = parseTime(postCreated)
		out[date] = append(out[date], r)
	}
	return out, rows.Err()
}

func (c *Chronicle) feedVisibilityBounds(ctx context.Context, circleID string, scope *readScope) (*time.Time, time.Time, error) {
	var created string
	err := c.db.QueryRowContext(ctx, `SELECT created_at FROM circles WHERE id = ?`, circleID).Scan(&created)
	if err == sql.ErrNoRows {
		return nil, time.Time{}, ErrNotFound
	}
	if err != nil {
		return nil, time.Time{}, err
	}
	circleStartedAt, _ := parseTime(created)

	var earliest *time.Time
	for _, sp := range scope.spans {
		if !sp.CanRead {
			continue
		}
		if earliest == nil || sp.StartedAt.Before(*earliest) {
			t := sp.StartedAt
			earliest = &t
		}
	}
	if earliest == nil || !earliest.After(circleStartedAt) {
		return nil, circleStartedAt, nil
	}
	return earliest, circleStartedAt, nil
}
