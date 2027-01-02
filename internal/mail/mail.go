package mail

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"errors"
	"fmt"
	"html"
	"log"
	"mime"
	"net"
	netmail "net/mail"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	gomail "github.com/wneessen/go-mail"

	"gitea.mixdep.ru/mix/wynd/internal/auth"
	"gitea.mixdep.ru/mix/wynd/internal/store"
	"gitea.mixdep.ru/mix/wynd/internal/xtime"
)

// Config is instance SMTP settings.
type Config struct {
	Host       string     `json:"host"`
	Port       int        `json:"port"`
	Username   string     `json:"username"`
	Password   string     `json:"password"`
	From       string     `json:"from"`
	TestSentAt *time.Time `json:"test_sent_at,omitempty"`
	LastError  string     `json:"last_error,omitempty"`
}

const defaultSendTimeout = 15 * time.Second

// sendTimeout bounds one SMTP conversation. Tests may shorten it.
var sendTimeout = defaultSendTimeout

// Service sends email via SMTP or falls back to logging on loopback.
type Service struct {
	db *sql.DB
	// loopback меняется из обработчика панели, а читается при каждой
	// отправке: обычное поле здесь было гонкой данных (QLT-4).
	loopback atomic.Bool
	fallback auth.CodeDelivery
	dial     func(ctx context.Context, addr string) (net.Conn, error)
}

// New wraps a migrated SQLite store.
func New(st store.Store, loopback bool, fallback auth.CodeDelivery) (*Service, error) {
	s, ok := st.(*store.SQLite)
	if !ok {
		return nil, fmt.Errorf("mail: store must be *store.SQLite")
	}
	db := s.DB()
	if db == nil {
		return nil, fmt.Errorf("mail: closed store")
	}
	if fallback == nil {
		fallback = auth.LogCodes{Logger: log.Default()}
	}
	svc := &Service{
		db:       db,
		fallback: fallback,
		dial:     defaultDial,
	}
	svc.loopback.Store(loopback)
	return svc, nil
}

// SetLoopback updates whether this process treats the instance as loopback.
func (s *Service) SetLoopback(v bool) {
	s.loopback.Store(v)
}

// DB exposes the underlying connection for tests.
func (s *Service) DB() *sql.DB {
	return s.db
}

// LoadConfig reads SMTP settings from instance_settings.
func (s *Service) LoadConfig(ctx context.Context) (Config, error) {
	var cfg Config
	var testSent sql.NullString
	err := s.db.QueryRowContext(ctx, `
		SELECT smtp_host, smtp_port, smtp_username, smtp_password, smtp_from, smtp_test_sent_at, smtp_last_error
		FROM instance_settings WHERE id = 1
	`).Scan(&cfg.Host, &cfg.Port, &cfg.Username, &cfg.Password, &cfg.From, &testSent, &cfg.LastError)
	if err != nil {
		return Config{}, fmt.Errorf("mail: load config: %w", err)
	}
	if testSent.Valid && testSent.String != "" {
		t, err := xtime.Parse(testSent.String)
		if err != nil {
			return Config{}, fmt.Errorf("mail: parse test_sent_at: %w", err)
		}
		cfg.TestSentAt = &t
	}
	return cfg, nil
}

// execer is *sql.DB or *sql.Tx: SaveConfig и SaveConfigTx пишут одинаково.
type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// SaveConfig persists SMTP settings (test_sent_at is unchanged).
func (s *Service) SaveConfig(ctx context.Context, cfg Config) error {
	return saveConfig(ctx, s.db, cfg)
}

// SaveConfigTx persists SMTP settings inside a caller's transaction, so the
// relay is stored together with the rest of a multi-step change (bootstrap).
func (s *Service) SaveConfigTx(ctx context.Context, tx *sql.Tx, cfg Config) error {
	return saveConfig(ctx, tx, cfg)
}

func saveConfig(ctx context.Context, db execer, cfg Config) error {
	if strings.TrimSpace(cfg.Host) == "" || strings.TrimSpace(cfg.From) == "" {
		return ErrInvalid
	}
	if cfg.Port <= 0 {
		cfg.Port = 587
	}
	_, err := db.ExecContext(ctx, `
		UPDATE instance_settings
		SET smtp_host = ?, smtp_port = ?, smtp_username = ?, smtp_password = ?, smtp_from = ?
		WHERE id = 1
	`, strings.TrimSpace(cfg.Host), cfg.Port, cfg.Username, cfg.Password, strings.TrimSpace(cfg.From))
	if err != nil {
		return fmt.Errorf("mail: save config: %w", err)
	}
	return nil
}

// Configured reports whether SMTP is ready to send.
func (s *Service) Configured(ctx context.Context) (bool, error) {
	cfg, err := s.LoadConfig(ctx)
	if err != nil {
		return false, err
	}
	return configured(cfg), nil
}

func configured(cfg Config) bool {
	return strings.TrimSpace(cfg.Host) != "" && strings.TrimSpace(cfg.From) != "" && cfg.Port > 0
}

// SendCode implements auth.CodeDelivery.
func (s *Service) SendCode(ctx context.Context, email, code string) error {
	email = strings.TrimSpace(email)
	if email == "" || len(code) != 6 {
		return ErrInvalid
	}
	cfg, err := s.LoadConfig(ctx)
	if err != nil {
		return err
	}
	if !configured(cfg) {
		if s.loopback.Load() {
			return s.fallback.SendCode(ctx, email, code)
		}
		return ErrNotConfigured
	}
	// Письмо говорит, что это и почему пришло: короткое безличное «Ваш код:
	// 276012» Gmail относил в спам. Кода в теме нет: тема видна в
	// уведомлении на заблокированном экране.
	where := "в Wynd"
	if server := s.instanceName(ctx); server != "" {
		where = fmt.Sprintf("в Wynd на сервере «%s»", server)
	}
	subject := "Код входа в Wynd"
	body := fmt.Sprintf("Здравствуйте!\n\nКод для входа %s:\n\n%s\n\n"+
		"Код действует 15 минут. Введите его на экране входа.\n\n"+
		"Если вы не запрашивали код, ничего делать не нужно: без него никто не войдёт.", where, code)
	return s.sendMessage(ctx, cfg, email, subject, body)
}

// SendTest sends a verification email and records smtp_test_sent_at.
func (s *Service) SendTest(ctx context.Context, to string) error {
	to = strings.TrimSpace(to)
	if to == "" {
		return ErrInvalid
	}
	cfg, err := s.LoadConfig(ctx)
	if err != nil {
		return err
	}
	if !configured(cfg) {
		return ErrNotConfigured
	}
	subject := "Проверка почты Wynd"
	body := "Это проверочное письмо от сервера Wynd."
	err = s.sendMessage(ctx, cfg, to, subject, body)
	if recErr := s.recordSMTPTest(ctx, err); recErr != nil && err == nil {
		return recErr
	}
	return err
}

func (s *Service) recordSMTPTest(ctx context.Context, sendErr error) error {
	now := xtime.Format(time.Now())
	errText := ""
	if sendErr != nil {
		errText = sendErr.Error()
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE instance_settings SET smtp_test_sent_at = ?, smtp_last_error = ? WHERE id = 1
	`, now, errText)
	if err != nil {
		return fmt.Errorf("mail: record test: %w", err)
	}
	return nil
}

// SendPlain sends a plain-text email when SMTP is configured.
func (s *Service) SendPlain(ctx context.Context, to, subject, body string) error {
	to = strings.TrimSpace(to)
	if to == "" || strings.TrimSpace(subject) == "" {
		return ErrInvalid
	}
	cfg, err := s.LoadConfig(ctx)
	if err != nil {
		return err
	}
	if !configured(cfg) {
		return ErrNotConfigured
	}
	return s.sendMessage(ctx, cfg, to, subject, body)
}

// Probe dials the relay, upgrades TLS, authenticates, and quits.
// It does not send a message and does not persist settings.
func (s *Service) Probe(ctx context.Context, cfg Config) error {
	if strings.TrimSpace(cfg.Host) == "" {
		return ErrNotConfigured
	}
	ctx, cancel := context.WithTimeout(ctx, sendTimeout)
	defer cancel()
	client, addr, err := s.goMailClient(cfg)
	if err != nil {
		return sendErr(ReasonProtocol, err)
	}
	smtpClient, err := client.DialToSMTPClientWithContext(ctx)
	if err != nil {
		return classifyDialError(err, addr)
	}
	defer smtpClient.Close()
	if err := smtpClient.Quit(); err != nil {
		return sendErr(ReasonProtocol, err)
	}
	return nil
}

func (s *Service) sendMessage(ctx context.Context, cfg Config, to, subject, body string) error {
	ctx, cancel := context.WithTimeout(ctx, sendTimeout)
	defer cancel()

	from := envelopeAddress(cfg.From)
	rcpt := envelopeAddress(to)
	if from == "" || rcpt == "" {
		return ErrInvalid
	}

	msg := newMessage(withSenderName(cfg.From, s.instanceName(ctx)), to, subject, body)
	client, addr, err := s.goMailClient(cfg)
	if err != nil {
		return sendErr(ReasonProtocol, err)
	}
	smtpClient, err := client.DialToSMTPClientWithContext(ctx)
	if err != nil {
		return classifyDialError(err, addr)
	}
	defer smtpClient.Close()

	sendErrRaw := client.SendWithSMTPClient(smtpClient, msg)
	quitErr := smtpClient.Quit()
	if sendErrRaw != nil {
		return sendErr(ReasonProtocol, sendErrRaw)
	}
	if quitErr != nil {
		return sendErr(ReasonProtocol, quitErr)
	}
	return nil
}

// stageError помечает сбой установки TCP-соединения или implicit TLS внутри
// DialContextFunc go-mail: go-mail оборачивает ошибки этих этапов общим текстом,
// поэтому точную причину передаём своим типом ошибки.
type stageError struct {
	reason string
	err    error
}

func (e *stageError) Error() string { return e.err.Error() }
func (e *stageError) Unwrap() error { return e.err }

func (s *Service) goMailClient(cfg Config) (*gomail.Client, string, error) {
	host := strings.TrimSpace(cfg.Host)
	port := cfg.Port
	if port <= 0 {
		port = 587
	}
	addr := net.JoinHostPort(host, strconv.Itoa(port))
	tlsCfg := &tls.Config{ServerName: host}

	opts := []gomail.Option{
		gomail.WithPort(port),
		gomail.WithTimeout(sendTimeout),
		gomail.WithTLSConfig(tlsCfg),
		gomail.WithDialContextFunc(func(ctx context.Context, _, _ string) (net.Conn, error) {
			conn, err := s.dial(ctx, addr)
			if err != nil {
				return nil, &stageError{reason: ReasonDial, err: err}
			}
			if useImplicitTLS(port) {
				tc := tls.Client(conn, tlsCfg)
				if err := tc.HandshakeContext(ctx); err != nil {
					_ = conn.Close()
					return nil, &stageError{reason: ReasonTLS, err: err}
				}
				return tc, nil
			}
			return conn, nil
		}),
	}

	if useImplicitTLS(port) {
		// implicit TLS (465): сокет уже обёрнут в TLS нашим dialer, повторный
		// STARTTLS go-mail не должен запрашивать.
		opts = append(opts, gomail.WithSSL(), gomail.WithTLSPolicy(gomail.TLSMandatory))
	} else if isLoopbackHost(host) {
		// Локальный релей на той же машине — открытый канал допустим, но если
		// STARTTLS объявлен, пользуемся им.
		opts = append(opts, gomail.WithTLSPolicy(gomail.TLSOpportunistic))
	} else {
		// Посредник может вырезать 250-STARTTLS из ответа, и письмо с кодом
		// входа уйдёт открытым текстом. Молча так не делаем (SEC-5).
		opts = append(opts, gomail.WithTLSPolicy(gomail.TLSMandatory))
	}

	if strings.TrimSpace(cfg.Username) != "" {
		opts = append(opts,
			gomail.WithUsername(cfg.Username),
			gomail.WithPassword(cfg.Password),
			gomail.WithOpportunisticSMTPAuth(gomail.SMTPAuthPlain, gomail.SMTPAuthLogin),
		)
	}

	client, err := gomail.NewClient(host, opts...)
	if err != nil {
		return nil, addr, err
	}
	return client, addr, nil
}

func classifyDialError(err error, addr string) error {
	if err == nil {
		return nil
	}
	var se *stageError
	if errors.As(err, &se) {
		return sendErr(se.reason, se.err)
	}
	var notTLS *tls.RecordHeaderError
	var certErr *tls.CertificateVerificationError
	var unknownAuth x509.UnknownAuthorityError
	var hostErr x509.HostnameError
	msg := err.Error()
	switch {
	case strings.Contains(msg, "does not support STARTTLS"):
		return sendErr(ReasonSTARTTLSRequired, fmt.Errorf("STARTTLS required by %s: %w", addr, err))
	case errors.Is(err, gomail.ErrPlainAuthNotSupported),
		errors.Is(err, gomail.ErrLoginAuthNotSupported),
		errors.Is(err, gomail.ErrNoSupportedAuthDiscovered),
		strings.Contains(msg, "SMTP AUTH"),
		strings.Contains(msg, "SMTP auth"):
		return sendErr(ReasonAuth, err)
	case errors.As(err, &notTLS), errors.As(err, &certErr),
		errors.As(err, &unknownAuth), errors.As(err, &hostErr),
		strings.Contains(strings.ToLower(msg), "tls:"),
		strings.Contains(msg, "STARTTLS"):
		return sendErr(ReasonTLS, err)
	default:
		return sendErr(ReasonProtocol, err)
	}
}

func useImplicitTLS(port int) bool {
	return port == 465
}

func isLoopbackHost(host string) bool {
	host = strings.TrimSpace(host)
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	return ip != nil && ip.IsLoopback()
}

// headerSafe убирает CR и LF из значения заголовка: без этого адрес или тема
// с переводом строки дописывают в письмо свои заголовки (инъекция).
func headerSafe(v string) string {
	if !strings.ContainsAny(v, "\r\n") {
		return v
	}
	r := strings.NewReplacer("\r\n", " ", "\r", " ", "\n", " ")
	return strings.TrimSpace(r.Replace(v))
}

func envelopeAddress(from string) string {
	from = strings.TrimSpace(from)
	i := strings.LastIndex(from, "<")
	if i >= 0 {
		j := strings.LastIndex(from, ">")
		if j > i {
			return strings.TrimSpace(from[i+1 : j])
		}
	}
	return from
}

func formatAddressHeader(from string) string {
	from = strings.TrimSpace(from)
	addr := envelopeAddress(from)
	name := ""
	if i := strings.LastIndex(from, "<"); i > 0 {
		name = strings.Trim(strings.TrimSpace(from[:i]), `"`)
	}
	return (&netmail.Address{Name: name, Address: addr}).String()
}

func encodeHeader(s string) string {
	for _, r := range s {
		if r > 127 {
			return mime.QEncoding.Encode("UTF-8", s)
		}
	}
	return s
}

func newMessage(from, to, subject, body string) *gomail.Msg {
	from = headerSafe(from)
	to = headerSafe(to)
	subject = headerSafe(subject)

	msg := gomail.NewMsg(
		gomail.WithCharset(gomail.CharsetUTF8),
		gomail.WithEncoding(gomail.EncodingQP),
		gomail.WithNoDefaultUserAgent(),
	)
	fromAddr, err := netmail.ParseAddress(formatAddressHeader(from))
	if err != nil {
		fromAddr = &netmail.Address{Address: envelopeAddress(from)}
	}
	msg.SetAddrHeaderFromMailAddress(gomail.HeaderFrom, fromAddr)
	msg.SetAddrHeaderFromMailAddress(gomail.HeaderEnvelopeFrom, &netmail.Address{Address: envelopeAddress(from)})
	msg.SetAddrHeaderFromMailAddress(gomail.HeaderTo, &netmail.Address{Address: envelopeAddress(to)})
	msg.SetGenHeaderPreformatted(gomail.HeaderSubject, encodeHeader(subject))
	msg.SetGenHeaderPreformatted(gomail.Header("Auto-Submitted"), "auto-generated")

	// go-mail кодирует тело в quoted-printable штатным писателем stdlib, который
	// переводит LF в CRLF. Вход нормализуем к LF, чтобы CRLF-вход не превращался
	// в лишние \r или \r\r\n, а содержимое частей при декодировании совпадало
	// с исходным текстом.
	msg.SetBodyString(gomail.TypeTextPlain, normalizeNewlines(body), gomail.WithPartEncoding(gomail.EncodingQP))
	msg.AddAlternativeString(gomail.TypeTextHTML, normalizeNewlines(htmlBody(subject, body)), gomail.WithPartEncoding(gomail.EncodingQP))
	return msg
}

func normalizeNewlines(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.ReplaceAll(s, "\r", "\n")
}

func buildMessage(from, to, subject, body string) []byte {
	var buf bytes.Buffer
	_, _ = newMessage(from, to, subject, body).WriteTo(&buf)
	return buf.Bytes()
}

// instanceName — имя сервера из панели: подпись отправителя и текст письма.
func (s *Service) instanceName(ctx context.Context) string {
	var name string
	if err := s.db.QueryRowContext(ctx, `SELECT name FROM instance_settings WHERE id = 1`).Scan(&name); err != nil {
		return ""
	}
	return serverLabel(name)
}

// serverLabel — имя сервера для письма. Сервер, названный как сам продукт,
// имени не добавляет: «Wynd · Wynd» и «в Wynd на сервере «Wynd»» читаются
// как незаполненный шаблон.
func serverLabel(name string) string {
	name = strings.TrimSpace(name)
	if strings.EqualFold(name, "Wynd") {
		return ""
	}
	return name
}

// withSenderName даёт отправителю имя, если в настройках только адрес:
// безымянный noreply@ с цифрами в теле похож на фишинг.
func withSenderName(from, server string) string {
	from = strings.TrimSpace(from)
	if strings.Contains(from, "<") {
		return from
	}
	name := "Wynd"
	if server != "" {
		name = "Wynd · " + server
	}
	return fmt.Sprintf("%s <%s>", name, from)
}

// htmlBody — то же письмо простым HTML: абзацы, шестизначный код крупно.
func htmlBody(subject, body string) string {
	var b strings.Builder
	b.WriteString(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>`)
	b.WriteString(html.EscapeString(subject))
	b.WriteString(`</title></head><body style="margin:0;padding:24px;background:#f4f0e9;color:#2b2724;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.5">`)
	b.WriteString(`<div style="max-width:480px;margin:0 auto">`)
	for _, para := range strings.Split(strings.TrimSpace(body), "\n\n") {
		para = strings.TrimSpace(para)
		if para == "" {
			continue
		}
		if isCode(para) {
			b.WriteString(`<p style="font-size:28px;font-weight:600;letter-spacing:4px;margin:16px 0">`)
			b.WriteString(para)
			b.WriteString("</p>")
			continue
		}
		// overflow-wrap: длинная ссылка переносится, а не уходит за край экрана телефона.
		b.WriteString(`<p style="margin:0 0 12px;overflow-wrap:anywhere;word-break:break-word">`)
		b.WriteString(strings.ReplaceAll(linkify(para), "\n", "<br>"))
		b.WriteString("</p>")
	}
	b.WriteString("</div></body></html>")
	return b.String()
}

// linkRe — адрес ссылки в тексте письма: до первого пробела или перевода строки.
var linkRe = regexp.MustCompile(`https?://[^\s]+`)

// linkify в абзаце HTML-части превращает ссылки из текста в <a>: URL,
// оставленный простым текстом, кто-то прочтёт, а нажать в клиенте нельзя.
// Точка и прочие знаки, прилипшие в конце предложения, в адрес не идут:
// они остаются текстом после ссылки.
func linkify(para string) string {
	var b strings.Builder
	rest := para
	for {
		m := linkRe.FindStringIndex(rest)
		if m == nil {
			b.WriteString(html.EscapeString(rest))
			return b.String()
		}
		b.WriteString(html.EscapeString(rest[:m[0]]))
		link := strings.TrimRight(rest[m[0]:m[1]], ".,;:!?")
		b.WriteString(`<a href="`)
		b.WriteString(html.EscapeString(link))
		b.WriteString(`">`)
		b.WriteString(html.EscapeString(link))
		b.WriteString(`</a>`)
		rest = rest[m[0]+len(link):]
	}
}

func isCode(s string) bool {
	if len(s) != 6 {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func defaultDial(ctx context.Context, addr string) (net.Conn, error) {
	var d net.Dialer
	return d.DialContext(ctx, "tcp", addr)
}
