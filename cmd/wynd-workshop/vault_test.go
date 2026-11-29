//go:build dev || desktop || bindings

package main

import (
	"errors"
	"testing"
	"time"
)

func withFastKeyring(t *testing.T) {
	t.Helper()
	oldWait, oldRetry := keyringWait, keyringRetry
	keyringWait, keyringRetry = 20*time.Millisecond, time.Minute
	keyringAllow()
	t.Cleanup(func() {
		keyringWait, keyringRetry = oldWait, oldRetry
		keyringAllow()
	})
}

func TestCallKeyringGivesUpAndThenSkips(t *testing.T) {
	withFastKeyring(t)
	block := make(chan struct{})
	t.Cleanup(func() { close(block) })

	start := time.Now()
	_, err := callKeyring(func() (string, error) {
		<-block
		return "", nil
	})
	if !errors.Is(err, errKeyringUnavailable) {
		t.Fatalf("timeout error = %v, want unavailable", err)
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("call keyring waited %v", elapsed)
	}

	called := false
	if _, err := callKeyring(func() (string, error) { called = true; return "pw", nil }); !errors.Is(err, errKeyringUnavailable) {
		t.Fatalf("second call error = %v, want unavailable", err)
	}
	if called {
		t.Fatal("vault touched again during cooldown")
	}
}

func TestCallKeyringReturnsValue(t *testing.T) {
	withFastKeyring(t)
	got, err := callKeyring(func() (string, error) { return "pw", nil })
	if err != nil || got != "pw" {
		t.Fatalf("call keyring = %q, %v", got, err)
	}
}

func TestCallKeyringReturnsError(t *testing.T) {
	withFastKeyring(t)
	want := errors.New("boom")
	if _, err := callKeyring(func() (string, error) { return "", want }); !errors.Is(err, want) {
		t.Fatalf("call keyring error = %v, want %v", err, want)
	}
}
