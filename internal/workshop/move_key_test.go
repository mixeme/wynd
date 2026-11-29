package workshop

import (
	"strings"
	"testing"
)

// Ключ для переноса назвал новый сервер, а строка для authorized_keys
// СТАРОГО сервера собирается из него: перевод строки дал бы вторую, не
// ограниченную запись — root на старом (аудит 2026-11-29). Поэтому ключ —
// одна строка заданного вида, без чужих параметров; комментарий ставит
// Мастерская, и по нему же ключ потом убирается.
func TestMovePublicKeyIsOneTypedLine(t *testing.T) {
	// Настоящий ключ Ed25519 — 32 байта, 44 знака base64.
	const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIE4kXQ8Zm0d0F2mY5QlqH"
	if got, ok := movePublicKey(key + " wynd-move\n"); !ok || got != key {
		t.Fatalf("обычный ключ: %q %v", got, ok)
	}
	for _, bad := range []string{
		key + "\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAAAAAAAAAAAAAAAAAAAAA attacker",
		key + "\r\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAAAAAAAAAAAAAAAAAAAAA",
		`command="no-pty" ` + key,
		"ssh-ed25519", "", "ssh-ed25519 не-base64",
		key + ` "comment with space"`,
	} {
		if got, ok := movePublicKey(bad); ok {
			t.Errorf("%q приняли как %q", bad, got)
		}
	}
	line := transferKeyLine("tar -cf - .", key) + " " + moveKeyLabel
	if strings.Count(line, "\n") != 0 || !strings.HasSuffix(line, " "+moveKeyLabel) {
		t.Fatalf("строка ключа: %q", line)
	}
}

func TestHostKeyIsTypedLine(t *testing.T) {
	for _, good := range []string{"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIE4kXQ8Zm0d0F2mY5QlqH", "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmtjbG9VQ1RyU2hHcElYV1FhY2Zq"} {
		if !hostKeyRe.MatchString(good) {
			t.Errorf("%q не прошёл", good)
		}
	}
	for _, bad := range []string{"ssh-ed25519", "ssh-rsa $(id)", "whatever AAAA", "ssh-ed25519 AAAA AAAA"} {
		if hostKeyRe.MatchString(bad) {
			t.Errorf("%q прошёл", bad)
		}
	}
}
