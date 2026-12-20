package auth

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
	"gitea.mixdep.ru/mix/wynd/internal/store"
	"gitea.mixdep.ru/mix/wynd/internal/version"
)

const (
	codeTTL         = 15 * time.Minute
	codeMaxAttempts = 3
	// Скользящий срок сессии (план 72): expires_at = последняя активность
	// + срок. Активное устройство живёт, покинутое — истекает через срок.
	sessionTTL      = 90 * 24 * time.Hour
	adminSessionTTL = 8 * time.Hour
	// Порог записи активности: чаще раза в час last_seen_at и expires_at
	// не переписываются (каждый запрос писать — лишняя нагрузка на базу).
	sessionTouchEvery = time.Hour
	ipRateLimit       = 10
	ipRateLimitWindow = time.Hour
	emailRateLimit    = 5
)

// CodeDelivery sends login codes. On loopback without SMTP codes are logged.
type CodeDelivery interface {
	SendCode(ctx context.Context, email, code string) error
}

// LogCodes prints codes to the standard logger and optionally appends to File.
type LogCodes struct {
	Logger *log.Logger
	File   string
}

// SendCode writes the login code to the log (and to File, when set) instead of mailing it: the loopback fallback.
// Код и email не пишутся в лог: любой с доступом к журналам мог бы войти под чужой учётной записью.
// Пишется только факт отправки — достаточно для аудита, секрет не попадает в файлы логов.
func (l LogCodes) SendCode(_ context.Context, _, _ string) error {
	logger := l.Logger
	if logger == nil {
		logger = log.Default()
	}
	logger.Print("auth code delivered")
	if l.File == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(l.File), 0o700); err != nil {
		return fmt.Errorf("auth code log dir: %w", err)
	}
	f, err := os.OpenFile(l.File, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("auth code log file: %w", err)
	}
	defer func() { _ = f.Close() }()
	if _, err := fmt.Fprintf(f, "%s auth code delivered\n", time.Now().UTC().Format(time.RFC3339)); err != nil {
		return fmt.Errorf("auth code log write: %w", err)
	}
	return nil
}

// Service handles accounts, invites, codes and sessions.
type Service struct {
	db        *sql.DB
	chronicle *chronicle.Chronicle
	mailer    CodeDelivery
	version   string
	loopback  bool

	loginLimiter *failLimiter
	// Ввод кода: свой потолок неудач на адрес. Без него знающий чужую почту
	// сжигал три попытки её кода сколько угодно раз (аудит 2026-09-22, SEC-8).
	verifyLimiter *failLimiter

	// Запись активности сессий (план 72): порог sessionTouchEvery держим
	// в памяти процесса — карту можно чистить при перезапуске без вреда.
	touchMu   sync.Mutex
	touchSeen map[string]time.Time

	// Источник времени для проверок сроков: сессии, коды, приглашения,
	// подписки. nil — реальное UTC; тесты подставляют управляемые часы,
	// чтобы сроки не зависели от календаря машины.
	now func() time.Time
}

// nowUTC — время для проверок сроков: подставленные часы или реальное UTC.
// Отдельный метод, чтобы литеральная сборка Service в белоящичных тестах
// оставалась валидной без часов.
func (s *Service) nowUTC() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now().UTC()
}

// UseClock подменяет источник времени — для тестов: срок сессии и порог
// записи активности перестают зависеть от реального календаря машины.
func (s *Service) UseClock(now func() time.Time) { s.now = now }

// New wraps a migrated SQLite store.
func New(st store.Store, ch *chronicle.Chronicle, mailer CodeDelivery, loopback bool) (*Service, error) {
	s, ok := st.(*store.SQLite)
	if !ok {
		return nil, fmt.Errorf("auth: store must be *store.SQLite")
	}
	db := s.DB()
	if db == nil {
		return nil, fmt.Errorf("auth: closed store")
	}
	if mailer == nil {
		mailer = LogCodes{}
	}
	return &Service{
		db:            db,
		chronicle:     ch,
		mailer:        mailer,
		version:       version.String(),
		loopback:      loopback,
		touchSeen:     map[string]time.Time{},
		loginLimiter:  newFailLimiter(),
		verifyLimiter: newFailLimiterWith(verifyFailWindow, verifyMaxFails, verifyLockout),
	}, nil
}

// SetLoopback updates whether this process treats the instance as loopback.
func (s *Service) SetLoopback(v bool) {
	s.loopback = v
}

// DB exposes the underlying connection for tests.
func (s *Service) DB() *sql.DB {
	return s.db
}

// Instance returns the public instance info: name, registration mode, bootstrapped flag.
func (s *Service) Instance(ctx context.Context) (InstanceInfo, error) {
	mode, name, bootstrapped, err := s.loadInstance(ctx)
	if err != nil {
		return InstanceInfo{}, err
	}
	erasure, err := s.NameErasureAllowed(ctx)
	if err != nil {
		return InstanceInfo{}, err
	}
	return InstanceInfo{
		AllowNameErasure: erasure,
		Name:             name,
		Version:          s.version,
		RegistrationMode: mode,
		Loopback:         s.loopback,
		Bootstrapped:     bootstrapped,
	}, nil
}
