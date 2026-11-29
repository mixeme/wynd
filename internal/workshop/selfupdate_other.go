//go:build !linux

package workshop

import (
	"context"
	"net/http"
	"os"
	"runtime"
)

// detectUpdateKind — вне Linux обновляется сам exe программы.
func detectUpdateKind() (updateKind, string) {
	exe, _ := os.Executable()
	return updateKindFor(runtime.GOOS, "", exe, nil)
}

// applyDeb вне Linux не вызывается: пакетов .deb здесь нет.
func applyDeb(context.Context, *http.Client, SelfUpdate, func(int64, int64)) (string, error) {
	return "", ErrBadSignature
}
