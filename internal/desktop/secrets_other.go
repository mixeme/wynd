//go:build !windows && !linux

package desktop

import "errors"

// Окно собирается под Windows и Linux (desktop-reference, «Границы»);
// заглушка нужна остальным платформам. С системным хранилищем вне этих
// платформ сессии остаются в IndexedDB — как в браузере.

// ErrNoSecretStore — системного хранилища на этой платформе нет.
var ErrNoSecretStore = errors.New("system secret store is unavailable")

type NullSecretStore struct{}

func NewNullSecretStore() *NullSecretStore { return &NullSecretStore{} }

// NewSecretStore — платформенная точка сборки.
func NewSecretStore() SecretStore { return NullSecretStore{} }

func (NullSecretStore) Get(origin string) ([]byte, bool) { return nil, false }

// Put отвечает ошибкой, а не успехом: клиент после «успеха» стирал копию из
// IndexedDB, и вход пропадал бы (C175).
func (NullSecretStore) Put(origin string, blob []byte) error { return ErrNoSecretStore }

func (NullSecretStore) Delete(origin string) bool { return false }

func (NullSecretStore) List() []string { return nil }
