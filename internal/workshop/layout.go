package workshop

import (
	"fmt"
	"path"
	"regexp"
	"strings"
	"unicode"
)

// Layout — размещение установки Wynd на сервере: корень и всё, что от него
// зависит (план «другой каталог установки Docker», проба 2026-11-12).
//
// Один объект на операцию, а не глобальная переменная: обновление или удаление
// профиля не должны уметь уйти в папку другой установки из-за общего
// состояния. Сейчас Мастерская работает с DefaultLayout(); произвольный корень
// проверяется тестами проб, пока поле в окне не добавлено.
type Layout struct {
	root string
}

// DefaultInstallRoot — каталог установки по умолчанию: тот же, что у ручной
// установки по deploy/docker и у прежних версий Мастерской.
const DefaultInstallRoot = "/opt/wynd"

// DefaultLayout — размещение по умолчанию (/opt/wynd).
func DefaultLayout() Layout {
	return Layout{root: DefaultInstallRoot}
}

// NewLayout проверяет корень каталога установки и возвращает размещение.
//
// Принимается абсолютный путь, не корень файловой системы и не системный
// каталог целиком: каталог установки Мастерская создаёт и, при удалении,
// стирает целиком, поэтому «/» и «/etc» здесь означали бы уничтожение
// сервера. Пробелы, кавычки и нелатинский текст в именах допустимы — в
// командах путь подставляется через shellRoot и экранируется.
func NewLayout(root string) (Layout, error) {
	raw := strings.TrimSpace(root)
	if raw == "" {
		return Layout{}, fmt.Errorf("каталог установки не указан")
	}
	if !strings.HasPrefix(raw, "/") {
		return Layout{}, fmt.Errorf("каталог установки должен быть абсолютным: %q", root)
	}
	// Управляющие символы ломают команды и журнал (C274: все IsControl, как в
	// validRemoteDirectoryName и аудите 12.12, а не только NUL/CR/LF/табуляция).
	if strings.IndexFunc(raw, unicode.IsControl) >= 0 {
		return Layout{}, fmt.Errorf("в каталоге установки недопустимый символ: %q", root)
	}
	// Сегменты «..» нормализует path.Clean, а ниже проверяется уже очищенный
	// путь (/ и systemRoots) — см. TestLayoutCleansRoot. Подстрока «..» в имени
	// папки (/opt/wynd..bak) законна и не отклоняется (C274).
	clean := path.Clean(raw)
	if clean == "/" {
		return Layout{}, fmt.Errorf("корень файловой системы каталогом установки быть не может")
	}
	// Системные каталоги целиком: их содержимое принадлежит серверу, а не
	// Wynd. Глубже (/etc/wynd, /var/lib/wynd) — уже папка установки.
	if systemRoots[clean] {
		return Layout{}, fmt.Errorf("%s — системный каталог, выберите папку внутри него или свой путь", clean)
	}
	return Layout{root: clean}, nil
}

// systemRoots — каталоги, которые целиком каталогом установки не принимаются.
var systemRoots = map[string]bool{
	"/bin": true, "/boot": true, "/dev": true, "/etc": true, "/home": true,
	"/lib": true, "/lib32": true, "/lib64": true, "/media": true, "/mnt": true,
	"/opt": true, "/proc": true, "/root": true, "/run": true, "/sbin": true,
	"/srv": true, "/sys": true, "/tmp": true, "/usr": true, "/var": true,
}

// base — корень с значением по умолчанию: нулевое размещение (Run без
// явного layout в тестах и старых путях) значит /opt/wynd.
func (l Layout) base() string {
	if l.root == "" {
		return DefaultInstallRoot
	}
	return l.root
}

// Root — корень установки (без кавычек).
func (l Layout) Root() string { return l.base() }

var plainPath = regexp.MustCompile(`^[A-Za-z0-9/._-]+$`)

// shellRoot — корень для подстановки в команду оболочки. Обычный путь идёт
// как есть (так же, как раньше писалось /opt/wynd); с пробелами, кавычками
// или нелатинскими буквами — экранируется целиком.
func (l Layout) shellRoot() string {
	root := l.base()
	if plainPath.MatchString(root) {
		return root
	}
	return shQuote(root)
}

// ShellRoot — корень для подстановки в команду: экранированный, если нужно.
func (l Layout) ShellRoot() string { return l.shellRoot() }

// ShellPath — путь для подстановки в команду: обычный идёт как есть, с
// пробелами, кавычками или нелатинскими буквами — экранируется целиком.
// Им пользуются все места, где путь попадает в скрипт.
func ShellPath(p string) string {
	if plainPath.MatchString(p) {
		return p
	}
	return shQuote(p)
}

// Data — данные Wynd (база и файлы), рядом с настройкой, не томом Docker.
func (l Layout) Data() string { return path.Join(l.base(), "data") }

// Caddy — данные своего Caddy.
func (l Layout) Caddy() string { return path.Join(l.base(), "caddy") }

// Acme — сертификаты и служебные файлы ACME своего прокси.
func (l Layout) Acme() string { return path.Join(l.base(), "acme") }

// Compose — файл compose.yaml установки.
func (l Layout) Compose() string { return path.Join(l.base(), "compose.yaml") }

// InstallIdentity — пометка «эта папка и есть наша установка»: устройство и
// inode корня, снятые при установке. Перед удалением с данными они сверяются,
// чтобы подменённая точка монтирования не увела очистку в другую папку
// (находка живых проверок 16.11).
func (l Layout) InstallIdentity() string { return path.Join(l.base(), ".wynd-install") }

// Caddyfile — настройка своего Caddy.
func (l Layout) Caddyfile() string { return path.Join(l.base(), "Caddyfile") }

// Backups — копии данных, которые Мастерская делает на сервере.
func (l Layout) Backups() string { return path.Join(l.base(), "backups") }

// StoppedMark — пометка «сайт остановлен Мастерской».
func (l Layout) StoppedMark() string { return path.Join(l.base(), ".workshop-stopped") }

// UpdateMark — пометка начатого обновления.
func (l Layout) UpdateMark() string { return path.Join(l.base(), ".workshop-update") }

// MoveMark — пометка начатого переезда.
func (l Layout) MoveMark() string { return path.Join(l.base(), ".workshop-move") }

// RunningFilter — docker ps по контейнеру Wynd этой установки.
func (l Layout) RunningFilter() string {
	return "docker ps -q --filter label=com.docker.compose.project.working_dir=" +
		l.shellRoot() + " --filter label=com.docker.compose.service=wynd 2>/dev/null"
}

// ContainerFilter — любой контейнер Wynd этой установки, включая остановленный.
func (l Layout) ContainerFilter() string {
	return "docker ps -aq --filter label=com.docker.compose.project.working_dir=" +
		l.shellRoot() + " --filter label=com.docker.compose.service=wynd 2>/dev/null"
}

// defaultProjectName follows Compose's normalization of the directory base.
// Installations that already have a valid derived name retain it.
func (l Layout) defaultProjectName() string {
	name := strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + ('a' - 'A')
		}
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' || r == '_' {
			return r
		}
		return -1
	}, path.Base(l.Root()))
	return strings.TrimLeft(name, "-_")
}

func (l Layout) projectName() string {
	if name := l.defaultProjectName(); name != "" {
		return name
	}
	// Different roots can have the same non-Latin base name. Give a fresh
	// installation its own project; the explicit name travels in compose.yaml.
	return "wynd-" + sum(l.Root())[:16]
}

var generatedProjectName = regexp.MustCompile(`^name: (wynd-[0-9a-f]{16})\r?\n`)

func (l Layout) installedProjectName(compose string) string {
	if l.defaultProjectName() == "" && strings.Contains(compose, installMark) {
		if match := generatedProjectName.FindStringSubmatch(compose); match != nil {
			return match[1]
		}
	}
	return l.projectName()
}

// ComposeCommand — начало команды docker compose в этом каталоге.
func (l Layout) ComposeCommand() string {
	return "cd " + l.shellRoot() + " && docker compose "
}

// StateScript — что стоит на сервере: состояние, пометки, свободное место.
func (l Layout) StateScript() string {
	return `cd ` + l.shellRoot() + ` 2>/dev/null || { echo '@none'; exit 0; }
test -f compose.yaml || { echo '@none'; exit 0; }
echo "@image $(sed -n 's/^[[:space:]]*image:[[:space:]]*\([^[:space:]]*wynd:[^[:space:]]*\)[[:space:]]*$/\1/p' compose.yaml | head -n 1)"
echo "@url $(sed -n 's/^[[:space:]]*WYND_PUBLIC_URL:[[:space:]]*//p' compose.yaml | head -n 1)"
echo "@running $(` + l.RunningFilter() + ` | head -n 1)"
echo "@container $(` + l.ContainerFilter() + ` | head -n 1)"
echo "@stopped $(cat ` + ShellPath(l.StoppedMark()) + ` 2>/dev/null)"
echo "@update $(cat ` + ShellPath(l.UpdateMark()) + ` 2>/dev/null)"
echo "@move $(cat ` + ShellPath(l.MoveMark()) + ` 2>/dev/null)"
if [ -e push.json ] || [ -L push.json ]; then echo '@push'; fi
echo "@pushserver $(sed -n 's/^[[:space:]]*WYND_PUSH_SERVER:[[:space:]]*//p' push.yaml 2>/dev/null | head -n 1)"
echo "@free $(df -Pk ` + l.shellRoot() + ` | tail -n 1)"`
}

// BackupListScript — файлы установки для копии на компьютер, кроме копий и
// живой базы; база приходит из снимка.
// SnapshotDir — снимок базы, сделанный на сервере перед копией.
func (l Layout) SnapshotDir() string { return path.Join(l.Data(), ".workshop-backup") }

// BackupListScript — файлы установки для копии на компьютер, кроме копий и
// живой базы; база приходит из снимка. Служебный файл блокировки копии Wynd
// (.wynd-backup.lock) исключён и в папке установки, и в снимке: он
// транзитный, исчезает к моменту скачивания, и cat по нему ронял всю копию
// под «Связь прервалась».
func (l Layout) BackupListScript() string {
	return `cd ` + l.shellRoot() + ` && find . \( -path ./backups -o -path ./data/backups -o -path ./data/.workshop-copy -o -path ./data/.workshop-backup -o -path ./src \) -prune -o -type f ! -name '.wynd-backup.lock' ! -path './data/wynd.db*' -printf '%s\t%P\n'
cd ` + ShellPath(l.SnapshotDir()) + ` && find . -type f ! -name '.wynd-backup.lock' -printf '%s\tdata/%P\n'`
}
