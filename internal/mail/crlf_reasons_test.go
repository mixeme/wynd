package mail_test

import (
	"context"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/mail"
	"gitea.mixdep.ru/mix/wynd/internal/store"
)

// CRLF-вход не должен давать двойные CR (\r\r\n) в теле письма и после
// декодирования quoted-printable должен совпадать с исходным текстом.
func TestSendNormalizesCRLFWithoutDoubleCR(t *testing.T) {
	addr, received := startFakeSMTP(t)
	host, port, _ := net.SplitHostPort(addr)

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc, err := mail.New(st, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := svc.SaveConfig(ctx, mail.Config{Host: host, Port: atoi(port), From: "wynd@example.com"}); err != nil {
		t.Fatal(err)
	}

	body := "Первая\r\nВторая\nТретья\rЧетвёртая"
	if err := svc.SendPlain(ctx, "bob@example.com", "Тема", body); err != nil {
		t.Fatal(err)
	}

	select {
	case raw := <-received:
		if strings.Contains(raw, "\r\r\n") {
			t.Fatalf("в письме найдено двойное CR перед LF: %q", raw)
		}
		want := "Первая\r\nВторая\r\nТретья\r\nЧетвёртая"
		if got := plainText(t, raw); got != want {
			t.Fatalf("тело plain после QP = %q, want %q", got, want)
		}
		if !strings.Contains(raw, "Content-Transfer-Encoding: quoted-printable") {
			t.Fatalf("нет quoted-printable заголовка: %q", raw)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for smtp message")
	}
}

func TestSendReasonDialClassified(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_ = ln.Close()
	host, portStr, _ := net.SplitHostPort(ln.Addr().String())
	port, err := strconv.Atoi(portStr)
	if err != nil {
		t.Fatal(err)
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc, err := mail.New(st, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.SaveConfig(context.Background(), mail.Config{Host: host, Port: port, From: "wynd@example.com"}); err != nil {
		t.Fatal(err)
	}
	err = svc.SendTest(context.Background(), "admin@example.com")
	if mail.SendReason(err) != mail.ReasonDial {
		t.Fatalf("reason = %q (%v), want %q", mail.SendReason(err), err, mail.ReasonDial)
	}
}
