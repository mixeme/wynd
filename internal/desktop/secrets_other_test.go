//go:build !windows && !linux

package desktop

import (
	"errors"
	"testing"
)

// C175: заглушка не должна отвечать успехом, иначе клиент после «успешной»
// записи стирал копию из IndexedDB и вход пропадал.
func TestNullSecretStorePutFails(t *testing.T) {
	store := NullSecretStore{}
	err := store.Put("https://home.example.org", []byte(`{"token":"x"}`))
	if !errors.Is(err, ErrNoSecretStore) {
		t.Fatalf("Put = %v, want ErrNoSecretStore", err)
	}
	if _, ok := store.Get("https://home.example.org"); ok {
		t.Fatal("заглушка что-то сохранила")
	}
}
