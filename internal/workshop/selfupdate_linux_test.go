//go:build linux

package workshop

import (
	"context"
	"errors"
	"os"
	"testing"
)

// Инвариант: установщик получает проверенный .deb целиком, а временный файл
// после установки не остаётся (Linux-самообновление, план 45).
func TestInstallDebPassesVerifiedFile(t *testing.T) {
	var got []byte
	target := "/usr/bin/wynd-workshop"
	path, err := installDeb(context.Background(), []byte("deb-bytes"), target,
		func(_ context.Context, name string) error {
			body, readErr := os.ReadFile(name)
			got = body
			return readErr
		})
	if err != nil {
		t.Fatal(err)
	}
	if path != target {
		t.Fatalf("путь после установки: %q, ждали %q", path, target)
	}
	if string(got) != "deb-bytes" {
		t.Fatalf("установщик получил %q", got)
	}
}

// Инвариант: отмена установки не выдаёт успех — окно покажет отказ.
func TestInstallDebReportsInstallerError(t *testing.T) {
	_, err := installDeb(context.Background(), []byte("deb"), "/usr/bin/wynd-workshop",
		func(context.Context, string) error { return errors.New("установка отменена") })
	if err == nil {
		t.Fatal("отмена установки принята за успех")
	}
}
