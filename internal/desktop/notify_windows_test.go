//go:build windows

package desktop

import (
	"encoding/binary"
	"os"
	"testing"
)

var pngLayer = []byte{0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0}

// makeIco собирает .ico из слоёв; пустые слои — не PNG.
func makeIco(layers ...[]byte) []byte {
	buf := []byte{0, 0, 1, 0, byte(len(layers)), 0}
	off := 6 + 16*len(layers)
	for _, l := range layers {
		buf = append(buf, 0, 0, 0, 0, 1, 0, 32, 0)
		var hdr [8]byte
		binary.LittleEndian.PutUint32(hdr[0:4], uint32(len(l)))
		binary.LittleEndian.PutUint32(hdr[4:8], uint32(off))
		buf = append(buf, hdr[:]...)
		off += len(l)
	}
	for _, l := range layers {
		buf = append(buf, l...)
	}
	return buf
}

func TestExtractIconPNG(t *testing.T) {
	small := append([]byte(nil), pngLayer...)
	big := append(append([]byte(nil), pngLayer...), 1, 2, 3, 4)
	got, err := extractIconPNG(makeIco(small, big))
	if err != nil {
		t.Fatalf("PNG-слой не найден: %v", err)
	}
	if !bytesEqualPrefix(got, pngLayer) || len(got) != len(big) {
		t.Errorf("взят не самый крупный слой: %d байт", len(got))
	}
	if _, err := extractIconPNG(makeIco([]byte{0, 0, 0, 0, 0, 0, 0, 0})); err == nil {
		t.Error("слой без PNG-подписи принят")
	}
	if _, err := extractIconPNG([]byte("мусор")); err == nil {
		t.Error("не-ICO принят")
	}
}

// Настоящий значок окна обязан содержать PNG-слой: без него уведомления
// молча теряют значок (см. EnsureToastIdentity).
func TestDesktopIconHasPNGLayer(t *testing.T) {
	ico, err := os.ReadFile("../../cmd/wynd-desktop/build/windows/icon.ico")
	if err != nil {
		t.Skipf("значок окна недоступен из этого контура: %v", err)
	}
	if _, err := extractIconPNG(ico); err != nil {
		t.Errorf("в build/windows/icon.ico нет PNG-слоя: %v", err)
	}
}

func bytesEqualPrefix(b, prefix []byte) bool {
	return len(b) >= len(prefix) && string(b[:len(prefix)]) == string(prefix)
}

// Клик по уведомлению обязан открывать окно, а не просто убирать баннер:
// без адреса схемы Windows ничего не запускает. Схема wynd: зарегистрирована
// за этим exe (EnsureInviteScheme), второй запуск показывает окно первого.
func TestToastOpensWindow(t *testing.T) {
	n := toastNotification("Вышла версия 0.5.18", "Нажмите, чтобы открыть Wynd и обновиться.")
	if n.AppID != ToastAppID {
		t.Errorf("AppID = %q, ждём %q", n.AppID, ToastAppID)
	}
	if n.ActivationArguments != ToastShowArgument || ToastShowArgument != "wynd:show" {
		t.Errorf("клик запускает %q, ждём wynd:show", n.ActivationArguments)
	}
	if n.Title != "Вышла версия 0.5.18" || n.Message == "" {
		t.Errorf("заголовок/текст потеряны: %q / %q", n.Title, n.Message)
	}
}
