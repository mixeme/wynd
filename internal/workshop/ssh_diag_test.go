package workshop

import (
	"strings"
	"testing"
	"unicode/utf8"
)

// До проверки отпечатка причину отказа называет сервер: в окно она не идёт,
// а начало сообщения ограничено (C189).
func TestShortPeerMessageHidesServerReason(t *testing.T) {
	msg := shortPeerMessage("ssh: handshake failed: ssh: disconnect, reason 2: <b>чужой текст</b>")
	if strings.Contains(msg, "reason") || strings.Contains(msg, "чужой текст") {
		t.Fatalf("текст сервера в сообщении: %q", msg)
	}
	long := shortPeerMessage(strings.Repeat("я", 500))
	if utf8.RuneCountInString(long) > 201 {
		t.Fatalf("сообщение не обрезано: %d знаков", utf8.RuneCountInString(long))
	}
	if got := shortPeerMessage("ssh: disconnect, reason 2: x"); got != "сервер закрыл соединение" {
		t.Fatalf("пустой остаток: %q", got)
	}
}

// Осмотр без последней метки — оборванный вывод, а не пустой сервер (C189).
func TestInspectionCompleteRequiresMarker(t *testing.T) {
	if !inspectionComplete("## os\nLinux\n## done\n") {
		t.Fatal("метка конца не найдена")
	}
	if inspectionComplete("## os\nLinux\n") {
		t.Fatal("оборванный осмотр принят за полный")
	}
}
