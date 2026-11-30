package workshop

import (
	"strings"
	"testing"
)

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
