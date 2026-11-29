package workshop

import "testing"

// C70, C188: домен попадает в YAML compose и файлы настройки веб-сервера.
// Буквы и цифры (в том числе не-ASCII) — можно; разделители строк и прочие
// управляющие символы — нет.
func TestNormalizeDomainRejectsControlAndSeparators(t *testing.T) {
	ok := []string{
		"family.example.ru",
		"https://Family.Example.ru/",
		"семейный.пример.рф",
	}
	for _, raw := range ok {
		if got := NormalizeDomain(raw); got == "" {
			t.Fatalf("отвергнут годный домен %q", raw)
		}
	}
	bad := []string{
		"family.example.ru\nserver_name evil",
		"family.example.ru\r.evil",
		"family.exa\u2028mple.ru",
		"family.exa\u2029mple.ru",
		"family.example.ru\ttail",
	}
	for _, raw := range bad {
		if got := NormalizeDomain(raw); got != "" {
			t.Fatalf("принят домен с разделителем %q → %q", raw, got)
		}
	}
}
