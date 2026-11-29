//go:build dev || desktop || bindings

package main

import (
	"path/filepath"
	"strings"
	"testing"
)

// Имя круга приходит из архива, то есть от людей круга, и попадает в путь
// сохраняемой части: какие бы знаки там ни были — разделители путей,
// «..», недопустимые в имени файла, — запись обязана остаться внутри
// выбранной папки (аудит 2026-11-29).
func TestSplitFileNameStaysInsideFolder(t *testing.T) {
	dir := filepath.ToSlash(filepath.Join(t.TempDir(), "out"))
	for _, circle := range []string{
		"../../evil", `..\..\evil`, "a/b", `a\b`, "a:b", "a*b?", "a<b>|", ".", "..",
		"  ", " . . ", "конец.", "Семья", ".hidden",
	} {
		name, ok := splitFileName(dir, circle, "2024")
		if !ok {
			continue // пустое имя — отказ без записи
		}
		if strings.ContainsAny(name, `/\`) || strings.Contains(name, ":") ||
			strings.Contains(name, "*") || strings.Contains(name, "?") ||
			strings.Contains(name, "<") || strings.Contains(name, ">") || strings.Contains(name, "|") {
			t.Errorf("%q дало имя с недопустимыми знаками: %q", circle, name)
		}
		out := filepath.ToSlash(filepath.Join(dir, name))
		rel, err := filepath.Rel(dir, out)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			t.Errorf("%q вывело запись из папки: %q (%v)", circle, out, err)
		}
	}
	if _, ok := splitFileName(dir, "  ", "  "); ok {
		t.Fatal("пустое имя принято")
	}
	name, ok := splitFileName(dir, "Семья", "2024")
	if !ok || name != "Семья 2024.zip" {
		t.Fatalf("обычное имя: %q %v", name, ok)
	}
}
