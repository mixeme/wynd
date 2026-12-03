package chronicle_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
	"gitea.mixdep.ru/mix/wynd/internal/store"
	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

// BenchmarkFeedMetaLongHistory — снимок ленты на длинной служебной истории.
// До ревью 02.12 каждая строка заново читала membership и membership_spans
// (N+1); после — один read scope и фильтр видимости в SQL. Сравнивать на
// одном дереве: `go test ./internal/chronicle -run '^$' -bench FeedMetaLongHistory`.
func BenchmarkFeedMetaLongHistory(b *testing.B) {
	st, err := store.OpenMemory()
	if err != nil {
		b.Fatal(err)
	}
	defer st.Close()
	ch, err := chronicle.New(st)
	if err != nil {
		b.Fatal(err)
	}
	ctx := context.Background()
	base := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	circle, _, _, err := ch.CreateCircle(ctx, chronicle.CreateCircleInput{
		Name:           "Семья",
		OwnerAccountID: "owner",
		OwnerName:      "Аня",
		EditWindow:     chronicle.UnlimitedWindow(),
		Now:            base,
	})
	if err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 1000; i++ {
		_, err := ch.DB().ExecContext(ctx, `
			INSERT INTO events(id, circle_id, event_type, is_service, actor_name, payload, summary, created_at)
			VALUES (?, ?, 'member.joined', 1, 'Боря', '{}', ?, ?)
		`, fmt.Sprintf("bench-%d", i), circle.ID, fmt.Sprintf("участник %d", i),
			xtime.Format(base.Add(time.Duration(i)*time.Minute)))
		if err != nil {
			b.Fatal(err)
		}
	}

	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := ch.FeedMetaForAccount(ctx, circle.ID, "owner"); err != nil {
			b.Fatal(err)
		}
	}
}
