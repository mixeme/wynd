//go:build !windows

package backup

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

// lockDirectory берёт исключительную блокировку каталога назначения на время
// записи. Блокировка ядра снимается при завершении процесса, поэтому аварийный
// выход не оставляет «вечный замок», в отличие от файла-флага с O_EXCL.
func lockDirectory(dir string) (func(), error) {
	path := filepath.Join(dir, backupLockName)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("backup: open destination lock: %w", err)
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		_ = f.Close()
		if errors.Is(err, unix.EWOULDBLOCK) || errors.Is(err, unix.EAGAIN) {
			return nil, ErrBackupBusy
		}
		return nil, fmt.Errorf("backup: lock destination: %w", err)
	}
	return func() {
		_ = unix.Flock(int(f.Fd()), unix.LOCK_UN)
		_ = f.Close()
	}, nil
}
