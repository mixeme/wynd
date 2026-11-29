//go:build linux

package workshop

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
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

// Проверенный .deb лежит в закрытом каталоге, а не в общем $TMPDIR (C183).
func TestInstallDebUsesPrivateDirectory(t *testing.T) {
	_, err := installDeb(context.Background(), []byte("deb"), "/usr/bin/wynd-workshop",
		func(_ context.Context, name string) error {
			info, statErr := os.Stat(name)
			if statErr != nil {
				return statErr
			}
			if mode := info.Mode().Perm(); mode != 0o600 {
				t.Fatalf("режим файла .deb: %o, ждали 600", mode)
			}
			dir, statErr := os.Stat(filepath.Dir(name))
			if statErr != nil {
				return statErr
			}
			if mode := dir.Mode().Perm(); mode != 0o700 {
				t.Fatalf("режим каталога .deb: %o, ждали 700", mode)
			}
			return nil
		})
	if err != nil {
		t.Fatal(err)
	}
}

// PATH подменяем, а администратору отдаём фиксированные системные пути (C183).
func TestDebInstallCommandIgnoresPathTools(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"pkexec", "dpkg"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", dir)
	cmd, err := debInstallCommand(context.Background(), "/tmp/wynd-workshop.deb")
	if err != nil {
		// В образе без pkexec/dpkg установка честно отказывает — не берёт из PATH.
		if strings.Contains(err.Error(), dir) {
			t.Fatalf("ошибка ссылается на подменённый PATH: %v", err)
		}
		return
	}
	if cmd.Path != pkexecPath || cmd.Args[1] != dpkgPath {
		t.Fatalf("инструменты из PATH: %q %v", cmd.Path, cmd.Args)
	}
}
