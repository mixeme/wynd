package backup_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/backup"
	"gitea.mixdep.ru/mix/wynd/internal/store"
)

// Инвариант (аудит 2026-11-29, № 2): второй прогон в тот же каталог
// отказывается, а не делит `.vacuum`/`.part` с первым; после освобождения
// блокировки каталог снова принимает копию.
func TestBackupRefusesConcurrentRun(t *testing.T) {
	dataDir := seedDataDir(t)
	destDir := t.TempDir()

	unlock, err := backup.LockDirectoryForTest(destDir)
	if err != nil {
		t.Fatal(err)
	}
	err = backup.Backup(dataDir, destDir, false)
	unlock()
	if !errors.Is(err, backup.ErrBackupBusy) {
		t.Fatalf("параллельный прогон: %v, ожидалось ErrBackupBusy", err)
	}
	if _, statErr := os.Stat(filepath.Join(destDir, "wynd.db")); !os.IsNotExist(statErr) {
		t.Fatalf("отказавшийся прогон изменил каталог: %v", statErr)
	}

	if err := backup.Backup(dataDir, destDir, false); err != nil {
		t.Fatalf("после освобождения блокировки: %v", err)
	}
	if _, err := os.Stat(filepath.Join(destDir, "wynd.db")); err != nil {
		t.Fatal(err)
	}
}

// Инвариант (аудит 2026-11-29, № 2): сбой нового снимка не удаляет прежнюю
// базу. Раньше destPath удалялся до переименования; теперь публикация — одно
// переименование поверх файла.
func TestBackupKeepsPreviousDatabaseOnSnapshotFailure(t *testing.T) {
	dataDir := seedDataDir(t)
	destDir := t.TempDir()
	if err := backup.Backup(dataDir, destDir, false); err != nil {
		t.Fatal(err)
	}

	// Каталог на месте `.vacuum` заставляет VACUUM INTO завершиться ошибкой.
	blocker := filepath.Join(destDir, "wynd.db.vacuum")
	if err := os.MkdirAll(blocker, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(blocker, "keep"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := backup.Backup(dataDir, destDir, false); err == nil {
		t.Fatal("ожидалась ошибка снимка")
	}

	st, err := store.Open(filepath.Join(destDir, "wynd.db"))
	if err != nil {
		t.Fatalf("прежняя база не открывается: %v", err)
	}
	defer st.Close()
	var n int
	if err := st.(*store.SQLite).DB().QueryRow(`SELECT COUNT(*) FROM accounts`).Scan(&n); err != nil {
		t.Fatalf("прежняя база повреждена: %v", err)
	}
}