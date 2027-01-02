package mail

import (
	"bufio"
	"context"
	"net"
	"strings"
	"testing"
	"time"
)

// Внешний релей без STARTTLS: публичный Reason — starttls_required и текст
// содержит "STARTTLS required" (панель показывает метку, лог — причину).
func TestReasonStartTLSRequiredPublic(t *testing.T) {
	ln := plainSMTPFixture(t)
	svc := newMailService(t)
	svc.dial = func(ctx context.Context, addr string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", ln.Addr().String())
	}
	ctx := context.Background()
	if err := svc.SaveConfig(ctx, Config{Host: "relay.example", Port: 587, From: "wynd@example.com"}); err != nil {
		t.Fatal(err)
	}
	err := svc.SendTest(ctx, "admin@example.com")
	if SendReason(err) != ReasonSTARTTLSRequired {
		t.Fatalf("reason = %q (%v), want %q", SendReason(err), err, ReasonSTARTTLSRequired)
	}
	if !strings.Contains(err.Error(), "STARTTLS required") {
		t.Fatalf("err = %v, want STARTTLS required text", err)
	}
}

// Отказ AUTH 535 на локальном релее: публичный Reason — auth.
func TestReasonAuthClassified(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(5 * time.Second))
				r := bufio.NewReader(c)
				_, _ = c.Write([]byte("220 auth.test ESMTP\r\n"))
				for {
					line, err := r.ReadString('\n')
					if err != nil {
						return
					}
					cmd := strings.ToUpper(strings.TrimSpace(line))
					switch {
					case strings.HasPrefix(cmd, "EHLO"):
						_, _ = c.Write([]byte("250-auth.test\r\n250 AUTH PLAIN LOGIN\r\n"))
					case strings.HasPrefix(cmd, "AUTH"):
						// Ответ на AUTH PLAIN <initial-response>: после первой строки
						// сервер должен получить ещё один пакет или сразу ответить 535.
						// go-mail PlainAuth отправляет одну строку — сразу отказываем.
						_, _ = c.Write([]byte("535 5.7.8 Authentication credentials invalid\r\n"))
					case strings.HasPrefix(cmd, "QUIT"):
						_, _ = c.Write([]byte("221 Bye\r\n"))
						return
					default:
						_, _ = c.Write([]byte("250 OK\r\n"))
					}
				}
			}(conn)
		}
	}()

	svc := newMailService(t)
	host, port := splitFixtureAddr(t, ln)
	ctx := context.Background()
	if err := svc.SaveConfig(ctx, Config{
		Host: host, Port: port, Username: "user", Password: "wrong", From: "wynd@example.com",
	}); err != nil {
		t.Fatal(err)
	}
	err = svc.SendTest(ctx, "admin@example.com")
	if SendReason(err) != ReasonAuth {
		t.Fatalf("reason = %q (%v), want %q", SendReason(err), err, ReasonAuth)
	}
}

// Порт 465 (implicit TLS) против открытого SMTP-баннера: сбой TLS-рукопожатия
// классифицируется как ReasonTLS, а не protocol/dial.
func TestReasonImplicitTLSHandshakeClassified(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
		_, _ = conn.Write([]byte("220 plain.test ESMTP\r\n"))
		buf := make([]byte, 512)
		_, _ = conn.Read(buf)
	}()

	svc := newMailService(t)
	svc.dial = func(ctx context.Context, addr string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", ln.Addr().String())
	}
	ctx := context.Background()
	if err := svc.SaveConfig(ctx, Config{Host: "127.0.0.1", Port: 465, From: "wynd@example.com"}); err != nil {
		t.Fatal(err)
	}
	err = svc.SendTest(ctx, "admin@example.com")
	if SendReason(err) != ReasonTLS {
		t.Fatalf("reason = %q (%v), want %q", SendReason(err), err, ReasonTLS)
	}
}
