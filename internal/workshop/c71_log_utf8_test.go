package workshop

import (
	"strings"
	"testing"
	"unicode/utf8"
)

// Порции журнала сборки (256 КБ) читаются по байтам: начало порции может
// попасть на середину кириллического или четырёхбайтового символа. Проверяем,
// что выравнивание начала к целому символу даёт точную склейку без потерь
// и дублей за весь путь обратной догрузки от конца файла до нуля.
func TestBuildLogChunkUTF8SeamReassembly(t *testing.T) {
	var b strings.Builder
	for i := 0; i < 5000; i++ {
		b.WriteString("#42 RUN echo «Привет, Wynd» — проверка порций ✅\n")
	}
	full := []byte(b.String())

	if text, off := trimLogChunkStart(full, 0, 0); off != 0 || text != string(full) {
		t.Fatalf("чтение с начала файла изменилось: off=%d", off)
	}

	// Реальный путь окна: от конца файла назад порциями по 256 КБ.
	var pieces []string
	start := int64(len(full))
	for start > 0 {
		origOff := max(int64(0), start-(256<<10))
		readStart := max(int64(0), origOff-3)
		raw := full[readStart:start]
		text, off := trimLogChunkStart(raw, readStart, origOff)
		if !utf8.ValidString(text) {
			t.Fatalf("порция невалидна как UTF-8 при origOff=%d", origOff)
		}
		pieces = append(pieces, text)
		start = off
	}
	if start != 0 {
		t.Fatalf("обратная догрузка не дошла до нуля: start=%d", start)
	}
	var joined strings.Builder
	for i := len(pieces) - 1; i >= 0; i-- {
		joined.WriteString(pieces[i])
	}
	if joined.String() != string(full) {
		t.Fatalf("склейка порций разошлась с файлом: got %d байт, want %d байт", joined.Len(), len(full))
	}
}

func TestTailUTF8Boundary(t *testing.T) {
	s := []byte(strings.Repeat("Я", 300)) // каждая буква — 2 байта
	// max=601 отсекал бы начало со второго байта первой буквы окна.
	got := tailUTF8(s, 601)
	if !utf8.Valid(got) {
		t.Fatalf("tailUTF8 вернул невалидный UTF-8")
	}
	if string(got) != string(s) {
		t.Fatalf("хвост меньше max не должен обрезаться: got %d байт", len(got))
	}
	// max=599: окно из 599 байт начинается со второго байта «Я», значит первый
	// целый символ окна начинается через 1 байт — остаётся ровно 299 букв.
	got = tailUTF8(s, 599)
	if !utf8.Valid(got) || string(got) != strings.Repeat("Я", 299) {
		t.Fatalf("неверная граница хвоста: валидно=%v, букв=%d", utf8.Valid(got), len(got)/2)
	}
	if got := tailUTF8([]byte("abc"), 10); string(got) != "abc" {
		t.Fatalf("короткий текст изменён: %q", got)
	}
}
