package push

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/store"
)

// Инвариант (C128): мёртвая подписка снимается, даже если бюджет рассылки уже
// исчерпан и контекст отменён. Иначе адрес остаётся в базе, и каждый следующий
// сигнал снова получает 410, а причина удаления нигде не видна.
func TestDropStaleSurvivesCanceledBudget(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc, err := New(st)
	if err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := svc.db.ExecContext(ctx, `
		INSERT INTO accounts (id, email, created_at) VALUES ('acc', 'a@test.local', ?)
	`, now); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.db.ExecContext(ctx, `
		INSERT INTO push_subscriptions (id, account_id, endpoint, p256dh, auth, user_agent, created_at)
		VALUES ('s', 'acc', 'https://push.example/ep', 'p256dh', 'auth', '', ?)
	`, now); err != nil {
		t.Fatal(err)
	}

	canceled, cancel := context.WithCancel(ctx)
	cancel()
	svc.dropStale(canceled, "s", "https://push.example/ep")

	var left int
	if err := svc.db.QueryRowContext(ctx,
		`SELECT count(*) FROM push_subscriptions WHERE id = 's'`).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Fatalf("мёртвая подписка осталась: %d", left)
	}
}

// goneOnDeadlineClient отдаёт 410 и тут же отменяет бюджет рассылки. Так
// выглядел боевой случай 24.11: ответ службы доставки пришёл на исходе
// notifyBudget, а DELETE шёл уже с отменённым контекстом и молча падал —
// подписка жила до перерегистрации с телефона.
type goneOnDeadlineClient struct {
	cancel context.CancelFunc
	calls  int
}

func (c *goneOnDeadlineClient) Do(req *http.Request) (*http.Response, error) {
	c.calls++
	c.cancel()
	return &http.Response{
		StatusCode: http.StatusGone,
		Body:       io.NopCloser(strings.NewReader("")),
		Header:     make(http.Header),
		Request:    req,
	}, nil
}

// Инвариант (C128): даже если бюджет рассылки кончился ровно на ответе 410,
// подписка снимается — снятие не наследует отмену и идёт своим сроком.
func TestSendSignalDropsStaleWhenBudgetEndsOnResponse(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc, err := New(st)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.EnsureKeys(context.Background()); err != nil {
		t.Fatal(err)
	}

	// Настоящая пара ключей подписки: webpush проверяет точку на кривой до
	// вызова клиента.
	deviceKey, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	p256dh := base64.RawURLEncoding.EncodeToString(deviceKey.PublicKey().Bytes())
	authKey := base64.RawURLEncoding.EncodeToString(make([]byte, 16))

	ctx := context.Background()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := svc.db.ExecContext(ctx, `
		INSERT INTO accounts (id, email, created_at) VALUES ('acc', 'a@test.local', ?)
	`, now); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.db.ExecContext(ctx, `
		INSERT INTO push_subscriptions (id, account_id, endpoint, p256dh, auth, user_agent, created_at)
		VALUES ('s', 'acc', 'https://push.example/ep', ?, ?, '', ?)
	`, p256dh, authKey, now); err != nil {
		t.Fatal(err)
	}

	sendCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	client := &goneOnDeadlineClient{cancel: cancel}
	svc.client = client

	if err := svc.SendSignal(sendCtx, "acc", Signal{Type: "post", Count: 1}); err == nil {
		t.Fatal("410 не вернулся ошибкой доставки")
	}
	if client.calls != 1 {
		t.Fatalf("доставок: %d, нужна одна", client.calls)
	}

	var left int
	if err := svc.db.QueryRowContext(ctx,
		`SELECT count(*) FROM push_subscriptions WHERE id = 's'`).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Fatalf("мёртвая подписка осталась после 410 на исходе бюджета: %d", left)
	}
}
