package workshop

import (
	"context"
	"net"
	"strings"
	"testing"
	"time"
)

// Ревью 02.12, № 5: отмена контекста закрывает соединение во время
// рукопожатия, а не ждёт SetDeadline до 120 секунд. Сервер принимает TCP и
// молчит.
func TestDialStopsHandshakeOnContextCancel(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	accepted := make(chan net.Conn, 1)
	go func() {
		if conn, err := ln.Accept(); err == nil {
			accepted <- conn
		}
	}()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		d := Dialer{SSHDir: t.TempDir()}
		_, err := d.Dial(ctx, Access{
			Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port, User: "root", Password: "pw",
		})
		done <- err
	}()
	select {
	case conn := <-accepted:
		defer conn.Close()
	case <-time.After(5 * time.Second):
		t.Fatal("TCP не подключился")
	}

	start := time.Now()
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("рукопожатие не состоялось, а Dial вернул успех")
		}
		if elapsed := time.Since(start); elapsed > 3*time.Second {
			t.Fatalf("отмена ждала рукопожатие %s", elapsed)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Dial не прервался отменой контекста")
	}
}

// C195: буфер команды хранит конец вывода, а не начало. Иначе после сборки
// больше maxCommandOutput окно берёт «последние 256 КБ» из середины журнала:
// конец пропадает, середина задваивается (живой прогон 30.11, журнал 3,7 МБ).
func TestLimitedBufferKeepsTail(t *testing.T) {
	b := &limitedBuffer{max: 8}
	_, _ = b.Write([]byte("1111"))
	_, _ = b.Write([]byte("2222"))
	_, _ = b.Write([]byte("3333"))
	if got := b.String(); got != "22223333" {
		t.Fatalf("got %q, want last 8 bytes", got)
	}
}

func TestLogTailIsEndOfHugeOutput(t *testing.T) {
	const end = "THE-END-OF-BUILD"
	b := &limitedBuffer{max: maxCommandOutput}
	_, _ = b.Write([]byte(strings.Repeat("a", maxCommandOutput)))
	_, _ = b.Write([]byte(end))
	if !strings.HasSuffix(b.String(), end) {
		t.Fatal("buffer lost the end of the output")
	}
	shown := logOutput(b.String())
	if !strings.HasSuffix(shown, end) {
		t.Fatalf("shown tail is not the end of the output: %q", shown[len(shown)-40:])
	}
	if !strings.Contains(shown, "начало вывода не сохранено") {
		t.Fatal("truncated output must be marked")
	}
}
