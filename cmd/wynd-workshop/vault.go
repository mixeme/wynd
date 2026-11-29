//go:build dev || desktop || bindings

package main

import (
	"errors"
	"sync"
	"time"

	"github.com/zalando/go-keyring"
)

// keyringService — имя, под которым пароли серверов видны в связке ключей
// системы (Диспетчер учётных данных Windows, Secret Service в Linux).
const keyringService = "Wynd Installer"

// keyringWait — сколько окно ждёт связку ключей. Без сеансовой шины D-Bus
// Secret Service отвечает только через 120 с, а удаление сервера и открытие
// формы не должны стоять всё это время (C167).
var keyringWait = 2 * time.Second

// keyringRetry — пауза перед новой попыткой, когда связка не ответила: иначе
// каждое следующее обращение снова ждало бы свой срок.
var keyringRetry = time.Minute

var errKeyringUnavailable = errors.New("связка ключей недоступна")

// keyringGuard общий для всех профилей: недоступность связки — свойство
// системы, а не отдельного мастера.
var keyringGuard struct {
	mu      sync.Mutex
	retryAt time.Time
}

func keyringReady() bool {
	keyringGuard.mu.Lock()
	defer keyringGuard.mu.Unlock()
	return !time.Now().Before(keyringGuard.retryAt)
}

func keyringCoolDown() {
	keyringGuard.mu.Lock()
	keyringGuard.retryAt = time.Now().Add(keyringRetry)
	keyringGuard.mu.Unlock()
}

// keyringAllow снимает паузу — для тестов и после успешного ответа.
func keyringAllow() {
	keyringGuard.mu.Lock()
	keyringGuard.retryAt = time.Time{}
	keyringGuard.mu.Unlock()
}

// callKeyring выполняет обращение к связке с ограничением ожидания: зависший
// вызов не держит окно. Результат опоздавшего вызова не нужен.
func callKeyring[T any](f func() (T, error)) (T, error) {
	var zero T
	if !keyringReady() {
		return zero, errKeyringUnavailable
	}
	type result struct {
		value T
		err   error
	}
	done := make(chan result, 1)
	go func() {
		value, err := f()
		done <- result{value: value, err: err}
	}()
	timer := time.NewTimer(keyringWait)
	defer timer.Stop()
	select {
	case r := <-done:
		return r.value, r.err
	case <-timer.C:
		keyringCoolDown()
		return zero, errKeyringUnavailable
	}
}

// keyringVault хранит пароль от сервера в системной связке ключей. В файлы
// приложения пароль не попадает.
type keyringVault struct{}

func vaultKey(host, user string) string { return user + "@" + host }

func (keyringVault) Get(host, user string) (string, bool) {
	password, err := callKeyring(func() (string, error) {
		return keyring.Get(keyringService, vaultKey(host, user))
	})
	return password, err == nil && password != ""
}

func (keyringVault) Set(host, user, password string) error {
	_, err := callKeyring(func() (struct{}, error) {
		return struct{}{}, keyring.Set(keyringService, vaultKey(host, user), password)
	})
	return err
}

func (keyringVault) Delete(host, user string) error {
	_, err := callKeyring(func() (struct{}, error) {
		err := keyring.Delete(keyringService, vaultKey(host, user))
		if err == keyring.ErrNotFound {
			err = nil
		}
		return struct{}{}, err
	})
	return err
}
