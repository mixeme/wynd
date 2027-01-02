package backup

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/xtime"
	"github.com/mixeme/sqlsnap"
	_ "modernc.org/sqlite"
)

// backupLockName — прежнее имя файла блокировки каталога назначения: старый CLI
// и бинарь на модуле sqlsnap взаимно исключают друг друга на одном каталоге.
const backupLockName = ".wynd-backup.lock"

// Прежние сентинелы пакета сохраняют идентичность ошибок для вызывающих и тестов.
var (
	ErrBadDestination = sqlsnap.ErrBadDestination
	ErrBackupBusy     = sqlsnap.ErrBusy
)

// Backup copies config.json, wynd.db, keys/, and blob files into destDir.
// When incremental is true, only blob files absent from the destination manifest
// are copied; config, database, and keys are always refreshed.
func Backup(dataDir, destDir string, incremental bool) error {
	return run(context.Background(), dataDir, destDir, incremental, true)
}

// BackupNoBlobs — то же без файлов: база снимком, настройки и ключи. Копия
// перед обновлением из Мастерской (план 45, кадр 7б): фото и видео Wynd не
// меняет, их Мастерская кладёт в копию жёсткими ссылками сама. Отметку
// «последний бэкап» такая копия не ставит — она неполная.
func BackupNoBlobs(dataDir, destDir string) error {
	return run(context.Background(), dataDir, destDir, false, false)
}

func run(ctx context.Context, dataDir, destDir string, incremental, blobs bool) error {
	dbPath := filepath.Join(dataDir, "wynd.db")
	return sqlsnap.Snapshot(ctx, sqlsnap.Config{
		DriverName:        "sqlite",
		DBPath:            dbPath,
		BaseDir:           dataDir,
		DestDir:           destDir,
		ExtraPaths:        []string{"config.json", "keys"},
		ImmutableDirs:     []sqlsnap.DirSpec{{Source: "blobs", ExcludeDirs: []string{".uploads"}}},
		SkipImmutableDirs: !blobs,
		Incremental:       incremental,
		LockName:          backupLockName,
		Lease: &sqlsnap.SQLiteTableLease{
			DriverName:    "sqlite",
			DBPath:        dbPath,
			Table:         "blob_backup_leases",
			TTL:           time.Hour,
			RenewInterval: time.Minute,
		},
		Hooks: sqlsnap.Hooks{
			AfterComplete: func(ctx context.Context) error {
				return touchLastBackupAt(ctx, dbPath)
			},
		},
	})
}

// lockDirectory сохраняет внутренний хук для тестов пакета — реализация замка
// живёт в модуле sqlsnap, а не в отдельной копии.
func lockDirectory(dir string) (func(), error) {
	return sqlsnap.LockDirectory(dir, backupLockName)
}

// touchLastBackupAt — Wynd-специфичная отметка последнего полного бэкапа в
// instance_settings; формат времени и допуск старых баз без колонки прежние.
func touchLastBackupAt(ctx context.Context, dbPath string) error {
	dbPath, err := filepath.Abs(dbPath)
	if err != nil {
		return err
	}
	if _, err := os.Stat(dbPath); err != nil {
		return nil
	}
	dsn := "file:" + filepath.ToSlash(dbPath) + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer db.Close()
	now := xtime.Format(time.Now())
	_, err = db.ExecContext(ctx, `UPDATE instance_settings SET last_backup_at = ? WHERE id = 1`, now)
	if err != nil && strings.Contains(err.Error(), "no such column") {
		return nil
	}
	return err
}
