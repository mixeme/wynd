package workshop

import (
	"strings"
	"testing"
	"time"
)

// Проба параметризованного размещения (план «другой каталог установки Docker»,
// шаг 1): пути и команды собираются из проверенного корня, а не из константы
// пакета. Для /opt/wynd вывод обязан совпадать с прежним байт в байт — иначе
// проба меняет поведение Мастерской на живых серверах.

func TestDefaultLayoutMatchesCurrentPaths(t *testing.T) {
	l := DefaultLayout()
	cases := []struct {
		name string
		got  string
		want string
	}{
		{"root", l.Root(), "/opt/wynd"},
		{"default_root", DefaultInstallRoot, "/opt/wynd"},
		{"data", l.Data(), dataDir},
		{"caddy", l.Caddy(), caddyDir},
		{"compose", l.Compose(), composePath},
		{"caddyfile", l.Caddyfile(), installDir + "/Caddyfile"},
		{"backups", l.Backups(), backupsDir},
		{"stopped", l.StoppedMark(), stoppedMark},
		{"update", l.UpdateMark(), updateMark},
		{"move", l.MoveMark(), moveMark},
		{"acme", l.Acme(), acmeRoot},
		{"snapshot", l.SnapshotDir(), snapshotDir},
		{"running", l.RunningFilter(), wyndRunning},
		{"composeCmd", l.ComposeCommand(), "cd " + installDir + " && docker compose "},
	}
	for _, c := range cases {
		if c.got != c.want {
			t.Errorf("%s: получено %q, ожидалось %q", c.name, c.got, c.want)
		}
	}
}

// Скрипты состояния и списка копии для стандартного каталога.
func TestLayoutScriptsMatchPrevious(t *testing.T) {
	wantState := `cd ` + installDir + ` 2>/dev/null || { echo '@none'; exit 0; }
test -f compose.yaml || { echo '@none'; exit 0; }
echo "@image $(sed -n 's/^[[:space:]]*image:[[:space:]]*\([^[:space:]]*wynd:[^[:space:]]*\)[[:space:]]*$/\1/p' compose.yaml | head -n 1)"
echo "@url $(sed -n 's/^[[:space:]]*WYND_PUBLIC_URL:[[:space:]]*//p' compose.yaml | head -n 1)"
echo "@running $(` + wyndRunning + ` | head -n 1)"
echo "@container $(docker ps -aq --filter label=com.docker.compose.project.working_dir=` + installDir + ` --filter label=com.docker.compose.service=wynd 2>/dev/null | head -n 1)"
echo "@stopped $(cat ` + stoppedMark + ` 2>/dev/null)"
echo "@update $(cat ` + updateMark + ` 2>/dev/null)"
echo "@move $(cat ` + moveMark + ` 2>/dev/null)"
if [ -e push.json ] || [ -L push.json ]; then echo '@push'; fi
echo "@pushserver $(sed -n 's/^[[:space:]]*WYND_PUSH_SERVER:[[:space:]]*//p' push.yaml 2>/dev/null | head -n 1)"
echo "@free $(df -Pk ` + installDir + ` | tail -n 1)"`
	if got := DefaultLayout().StateScript(); got != wantState {
		t.Fatalf("скрипт состояния изменился:\n%s", got)
	}

	wantList := `cd ` + installDir + ` && find . \( -path ./backups -o -path ./data/backups -o -path ./data/.workshop-copy -o -path ./data/.workshop-backup -o -path ./src \) -prune -o -type f ! -name '.wynd-backup.lock' ! -path './data/wynd.db*' -printf '%s\t%P\n'
cd ` + snapshotDir + ` && find . -type f ! -name '.wynd-backup.lock' -printf '%s\tdata/%P\n'`
	if got := DefaultLayout().BackupListScript(); got != wantList {
		t.Fatalf("список копии изменился:\n%s", got)
	}
}

func TestLayoutCustomRoot(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatalf("каталог не принят: %v", err)
	}
	if l.Root() != "/srv/wynd" || l.Data() != "/srv/wynd/data" ||
		l.Compose() != "/srv/wynd/compose.yaml" || l.Caddyfile() != "/srv/wynd/Caddyfile" ||
		l.Backups() != "/srv/wynd/backups" || l.Acme() != "/srv/wynd/acme" {
		t.Fatalf("пути не от корня: %+v", l)
	}
	// Фильтр контейнера — по своей папке, а не по /opt/wynd: иначе обновление
	// чужой установки задело бы нашу.
	if strings.Contains(l.RunningFilter(), "/opt/wynd") || !strings.Contains(l.RunningFilter(), "working_dir=/srv/wynd") {
		t.Fatalf("фильтр контейнера: %s", l.RunningFilter())
	}
	if !strings.Contains(l.StateScript(), "cd /srv/wynd 2>/dev/null") ||
		strings.Contains(l.StateScript(), "/opt/wynd") {
		t.Fatalf("скрипт состояния: %s", l.StateScript())
	}
	if !strings.Contains(l.BackupListScript(), "cd /srv/wynd &&") {
		t.Fatalf("список копии: %s", l.BackupListScript())
	}
}

func TestLayoutQuotesUnsafeRoot(t *testing.T) {
	l, err := NewLayout("/srv/Мой wynd'ы")
	if err != nil {
		t.Fatalf("каталог с пробелом и нелатинским именем отклонён: %v", err)
	}
	cmd := l.ComposeCommand()
	if !strings.HasPrefix(cmd, "cd '") {
		t.Fatalf("путь не экранирован: %s", cmd)
	}
	// Экранирование одинарной кавычки — штатное для оболочки.
	if !strings.Contains(cmd, `'\''`) {
		t.Fatalf("кавычка в пути не экранирована: %s", cmd)
	}
	// Кавычки появляются только там, где нужны: обычный путь идёт как есть.
	if got := DefaultLayout().ComposeCommand(); got != "cd /opt/wynd && docker compose " {
		t.Fatalf("обычный путь изменился: %s", got)
	}
}

func TestLayoutRejectsDangerousRoots(t *testing.T) {
	bad := []string{
		"", "   ", "opt/wynd", "./wynd", "../wynd",
		"/", "/etc", "/usr", "/var", "/opt", "/srv", "/tmp",
		"/opt/wynd/../../etc", "/srv/wynd\nrm -rf /", "/srv/wynd\x00",
	}
	for _, root := range bad {
		if _, err := NewLayout(root); err == nil {
			t.Errorf("%q принят, а не должен", root)
		}
	}
	good := []string{"/opt/wynd", "/srv/wynd", "/mnt/storage/wynd", "/opt/wynd2", "/srv/Мой wynd"}
	for _, root := range good {
		if _, err := NewLayout(root); err != nil {
			t.Errorf("%q отклонён: %v", root, err)
		}
	}
}

// Установка с заданным каталогом: файлы настройки ложатся в него, а не в
// /opt/wynd; негодный каталог даёт отказ до первого изменения сервера.
func TestInstallFilesAtCustomRoot(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	files, dirs := installFilesAt(l, Spec{Domain: "example.org", Version: "0.52.2", Root: "/srv/wynd"})
	if len(files) != 2 || files[0].path != "/srv/wynd/compose.yaml" || files[1].path != "/srv/wynd/Caddyfile" {
		t.Fatalf("файлы настройки: %+v", files)
	}
	if !strings.Contains(dirs, "mkdir -p /srv/wynd/data") ||
		!strings.Contains(dirs, "/srv/wynd/caddy/data /srv/wynd/caddy/config") ||
		strings.Contains(dirs, "/opt/wynd") {
		t.Fatalf("папки: %s", dirs)
	}
	// Заданный корень в файле compose — тот же адрес, что и в шаге.
	if !strings.Contains(files[0].content, "example.org") {
		t.Fatalf("compose без адреса: %s", files[0].content)
	}
}

func TestLayoutOfSpec(t *testing.T) {
	if l, err := layoutOf(Spec{}); err != nil || l.Root() != "/opt/wynd" {
		t.Fatalf("пустой каталог: %+v, %v", l, err)
	}
	if l, err := layoutOf(Spec{Root: "/srv/wynd"}); err != nil || l.Root() != "/srv/wynd" {
		t.Fatalf("свой каталог: %+v, %v", l, err)
	}
	if _, err := layoutOf(Spec{Root: "/var"}); err == nil {
		t.Fatal("системный каталог принят")
	}
}

// Негодный каталог — единственный шаг с понятным отказом, а не падение и не
// молчаливая установка в /opt/wynd.
func TestStepsRefuseBadRoot(t *testing.T) {
	list := steps(Spec{Domain: "example.org", Version: "0.52.2", Root: "/etc"})
	if len(list) != 1 || list[0].id != "root" || list[0].title != "Каталог установки" {
		t.Fatalf("шаги при негодном каталоге: %+v", list)
	}
	ok := steps(Spec{Domain: "example.org", Version: "0.52.2", Root: "/srv/wynd"})
	if len(ok) < 3 || ok[0].id == "root" {
		t.Fatalf("свой каталог отвергнут: %+v", ok)
	}
}

func TestRollbackRefusesBadRoot(t *testing.T) {
	if _, _, err := Rollback(t.Context(), nil, Spec{Root: "/"}, true); err == nil {
		t.Fatal("откат с корнем / не отклонён")
	}
}

// Хвостовой слэш убирается; путь с «..», который после очистки безопасен,
// принимается очищенным.
func TestLayoutCleansRoot(t *testing.T) {
	l, err := NewLayout("/srv/wynd/")
	if err != nil {
		t.Fatal(err)
	}
	if l.Root() != "/srv/wynd" {
		t.Fatalf("корень не очищен: %q", l.Root())
	}
	if _, err := NewLayout("/srv/wynd/../wynd2"); err != nil {
		t.Fatalf("чистый путь с .. отклонён: %v", err)
	}
}

// Осмотр узнаёт свою установку в своём каталоге: скрипт не ссылается на
// /opt/wynd, а разбор не считает её чужой (план «другой каталог»).
func TestInspectAtCustomRoot(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	script := inspectScriptAt(l)
	if strings.Contains(script, "/opt/wynd") {
		t.Fatalf("осмотр смотрит в /opt/wynd: %s", script)
	}
	if !strings.Contains(script, "ls -d /srv/wynd/compose.yaml") ||
		!strings.Contains(script, "working_dir=/srv/wynd") {
		t.Fatalf("осмотр не смотрит в свой каталог: %s", script)
	}
	rep := ParseInspectionAt("## wynd\n/srv/wynd/compose.yaml\n## wyndup\nabc\n", "root", time.Now().UTC(), l)
	for _, f := range rep.Findings {
		if f.ID == "wyndelse" {
			t.Fatalf("своя установка принята за чужую: %+v", f)
		}
	}
	// Другой каталог при том же выводе — про оставленные данные в нём не
	// говорят: своя установка узнаётся по своему пути compose.yaml.
	other, _ := NewLayout("/opt/wynd")
	rep = ParseInspectionAt("## wynd\n/srv/wynd/compose.yaml\n## wyndup\n\n", "root", time.Now().UTC(), other)
	for _, f := range rep.Findings {
		if f.ID == "wynd" && strings.Contains(f.Text, "данные на месте") {
			t.Fatalf("данные чужой папки приняты за свои: %+v", f)
		}
	}
}

// Осмотр называет каталог только у узнанной установки: окно удаления берёт
// его оттуда, а на чистом сервере каталог ещё выбирают (C130).
func TestInspectionNamesKnownRoot(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	rep := ParseInspectionAt("## wynd\n/srv/wynd/compose.yaml\n## wyndup\nabc\n", "root", time.Now().UTC(), l)
	if rep.Root != "/srv/wynd" {
		t.Fatalf("каталог установки в отчёте: %q, хочу /srv/wynd", rep.Root)
	}
	clean := ParseInspectionAt("", "root", time.Now().UTC(), l)
	if clean.Root != "" {
		t.Fatalf("на чистом сервере назван каталог: %q", clean.Root)
	}
}

// Каталог установки проверяется до записи: ссылка и чужая непустая папка —
// отказ, своя установка (compose.yaml на месте) проходит. Проверка — на том же
// пути, что и запись. Решение — по коду выхода: stderr сервера (sudo,
// профиль оболочки) подмешивается к stdout, сравнение целой строки от такого
// шума отказало бы открыто (аудит 2026-11-29).
func TestPlaceScript(t *testing.T) {
	def := placeScript(DefaultLayout())
	if !strings.Contains(def, "root=/opt/wynd") ||
		!strings.Contains(def, `[ -L "$root" ]`) ||
		!strings.Contains(def, `[ ! -f "$root/compose.yaml" ]`) ||
		!strings.Contains(def, "'@symlink'; exit 3") || !strings.Contains(def, "'@foreign'; exit 4") ||
		!strings.Contains(def, "'@othercompose'; exit 5") {
		t.Fatalf("проверка каталога по умолчанию: %s", def)
	}
	l, err := NewLayout("/srv/Мой wynd")
	if err != nil {
		t.Fatal(err)
	}
	custom := placeScript(l)
	if !strings.Contains(custom, `root='/srv/Мой wynd'`) {
		t.Fatalf("путь с пробелом не экранирован: %s", custom)
	}
}

// Чужая установка узнаётся не по одному наличию compose.yaml: без нашего
// признака она «своей» не считается, и отказ говорит об этом прямо. Шум
// сервера в выводе не отменяет отказ, и неизвестный ответ — тоже отказ.
func TestPlacementRefusal(t *testing.T) {
	cases := map[int]struct{ marker, want string }{
		3: {placeSymlink, "ссылка"},
		4: {placeForeign, "другие файлы"},
		5: {placeOtherCompose, "свой compose.yaml"},
	}
	for code, c := range cases {
		r := placementRefusal(ExecResult{Output: c.marker + "\n" + "посторонний шум", Code: code}, "/srv/wynd")
		if r == nil || !strings.Contains(r.Message, c.want) {
			t.Fatalf("%d: %+v", code, r)
		}
	}
	for _, res := range []ExecResult{
		{Output: placeFree, Code: 0},
		{Output: "sudo: unable to resolve host хост\n" + placeFree, Code: 0},
	} {
		if r := placementRefusal(res, "/srv/wynd"); r != nil {
			t.Fatalf("свободный каталог отклонён: %+v", r)
		}
	}
	for _, res := range []ExecResult{{Output: "что-то", Code: 1}, {Output: "", Code: 255}, {}} {
		if r := placementRefusal(res, "/srv/wynd"); r == nil {
			t.Fatalf("неизвестный ответ пропущен: %+v", res)
		}
	}
	script := placeScript(DefaultLayout())
	if !strings.Contains(script, `grep -qF 'установщик Wynd'`) || !strings.Contains(script, placeOtherCompose) {
		t.Fatalf("проверка подписи compose: %s", script)
	}
}

// Признак «наш» обязан оставаться в обоих вариантах compose.yaml: по нему
// проверка каталога отличает свою установку от чужой.
func TestComposeCarriesInstallMark(t *testing.T) {
	spec := Spec{Domain: "example.org", Version: "0.52.2"}
	if !strings.Contains(ComposeFile(spec), installMark) {
		t.Fatal("свой Caddy: compose без признака Мастерской")
	}
	spec.Proxy = ProxyCaddy
	if !strings.Contains(ComposeFile(spec), installMark) {
		t.Fatal("за чужим веб-сервером: compose без признака Мастерской")
	}
}

func TestComposeProjectNameForNonLatinDirectory(t *testing.T) {
	for _, root := range []string{"/opt/тест каталог", "/srv/другой каталог", "/opt/---___"} {
		layout, err := NewLayout(root)
		if err != nil {
			t.Fatal(err)
		}
		name := layout.projectName()
		if !strings.HasPrefix(name, "wynd-") || layout.defaultProjectName() != "" {
			t.Fatalf("invalid fallback for %q: %q", root, name)
		}
		for _, spec := range []Spec{
			{Root: root}, {Root: root, Mode: ModeExternalProxy}, {Root: root, Proxy: ProxyCaddy},
		} {
			if !strings.HasPrefix(ComposeFile(spec), "name: "+name+"\n") {
				t.Fatalf("project name missing for %+v", spec)
			}
		}
	}
	for _, root := range []string{"/opt/wynd", "/opt/Recheck 2512", "/srv/wynd-2"} {
		if strings.HasPrefix(ComposeFile(Spec{Root: root}), "name:") {
			t.Fatalf("existing Compose project name overridden for %q", root)
		}
	}
	first, _ := NewLayout("/opt/тест каталог")
	moved, _ := NewLayout("/srv/тест каталог")
	if first.projectName() == moved.projectName() {
		t.Fatal("distinct roots share a generated project name")
	}
	previous := ComposeFile(Spec{Root: first.Root()})
	if moved.installedProjectName(previous) != first.projectName() {
		t.Fatal("whole-directory move must preserve the existing explicit name")
	}
	// Reinstall through the normal files step after a move must keep that name.
	sess := dialTestHost(t, func(_ string, _ []byte) (string, int) { return previous, 0 })
	files, _, err := installFilesForRun(t.Context(), &Run{layout: moved, sess: sess}, Spec{Root: moved.Root()})
	if err != nil || len(files) == 0 || !strings.HasPrefix(files[0].content, "name: "+first.projectName()+"\n") {
		t.Fatalf("existing project name lost: %v", err)
	}
}

// Переезд на каталог другого места: папка едет со своим именем, поэтому имя
// каталога на новом сервере должно совпадать; для переезда одних данных имя
// не важно. Архив собирается от размещения старого сервера.
func TestMoveToOtherRoot(t *testing.T) {
	if got, want := moveTarAt(DefaultLayout()), `tar -C /opt --exclude=wynd/backups --exclude=wynd/src --exclude=wynd/data/backups --exclude='wynd/data/.workshop-*' --exclude='wynd/.workshop-*' -cf - wynd`; got != want {
		t.Fatalf("архив папки изменился: %s", got)
	}
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	if got := moveTarAt(l); !strings.HasPrefix(got, "tar -C /srv ") || !strings.HasSuffix(got, " -cf - wynd") {
		t.Fatalf("архив из другого каталога: %s", got)
	}
	// Имя не совпадает — переезд папки отклонён одним понятным шагом.
	bad := MoveTitles(MoveSpec{Version: "0.52.2", Image: RegistryImage{Repo: DefaultRegistry}, Root: "/opt/wynd", NewRoot: "/srv/wynd2"})
	if len(bad) != 1 || bad[0].ID != "root" {
		t.Fatalf("переезд с другим именем: %+v", bad)
	}
	// Совпадает — обычный набор шагов.
	ok := MoveTitles(MoveSpec{Version: "0.52.2", Image: RegistryImage{Repo: DefaultRegistry}, Root: "/opt/wynd", NewRoot: "/srv/wynd"})
	if len(ok) < 3 || ok[0].ID == "root" {
		t.Fatalf("переезд в /srv/wynd отвергнут: %+v", ok)
	}
	// Одни данные — имя не важно.
	only := MoveTitles(MoveSpec{Version: "0.52.2", Image: RegistryImage{Repo: DefaultRegistry}, Root: "/opt/wynd", NewRoot: "/srv/storage", DataOnly: true})
	if len(only) < 3 || only[0].ID == "root" {
		t.Fatalf("переезд данных в другой каталог отвергнут: %+v", only)
	}
}

// Код сборки — на экране, не только в журнале (C71, остаток «точный код»).
func TestBuildCodeFailure(t *testing.T) {
	r := buildCodeFailure(7)
	if r.Message != "Сборка Wynd завершилась с кодом 7" {
		t.Fatalf("сообщение: %q", r.Message)
	}
	if !strings.Contains(r.Advice, "Повторить") || !strings.Contains(r.Advice, "Полный вывод сборки") {
		t.Fatalf("совет: %+v", r)
	}
}

// Идентичность корня (находка живых проверок 16.11): установка пишет
// «устройство inode» папки, удаление с данными сверяет и при подмене точки
// монтирования останавливается до первого изменения.
func TestInstallWritesRootIdentity(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	_, dirs := installFilesAt(l, Spec{Domain: "example.org", Version: "0.53.0", Root: "/srv/wynd"})
	if !strings.Contains(dirs, ".wynd-install") || !strings.Contains(dirs, "stat -c '%d %i'") {
		t.Fatalf("установка не пишет идентичность корня: %s", dirs)
	}
}

func TestRollbackChecksRootIdentity(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	guard := rootIdentityGuard(l)
	for _, want := range []string{"WYND_ROOT_CHANGED", ".wynd-install", "stat -c '%d %i'"} {
		if !strings.Contains(guard, want) {
			t.Fatalf("в страже перед удалением нет %q:\n%s", want, guard)
		}
	}
}

// Каталог, оставшийся после очистки (точка монтирования поверх него), даёт
// метку понятного отказа, а не текст всего скрипта с «Device or resource busy».
func TestRollbackReportsBusyRoot(t *testing.T) {
	l, err := NewLayout("/srv/wynd")
	if err != nil {
		t.Fatal(err)
	}
	check := rootGoneCheck(l)
	for _, want := range []string{"WYND_ROOT_BUSY", "test ! -e /srv/wynd"} {
		if !strings.Contains(check, want) {
			t.Fatalf("в проверке удаления нет %q:\n%s", want, check)
		}
	}
}

// Занятый том остановит удаление меткой понятного отказа до rm -rf, а не
// «успешным» откатом с потерянной посреди журнала ошибкой (находка 17.11).
func TestRollbackReportsBusyVolume(t *testing.T) {
	line := removeVolumesGuarded()
	for _, want := range []string{"WYND_VOLUME_BUSY", "exit 0", "docker volume rm"} {
		if !strings.Contains(line, want) {
			t.Fatalf("в удалении томов нет %q:\n%s", want, line)
		}
	}
}

func TestRollbackChecksAllVolumesBeforeRemovingAny(t *testing.T) {
	const dockerStub = `
docker() {
  case "$1 $2" in
    'volume ls') printf '%s\n' free busy ;;
    'ps -aq')
      if [ "$4" = volume=busy ]; then
        [ "${CHECK_FAIL:-}" != yes ] || return 1
        if [ -n "$HOLDER_PROJECT" ]; then echo holder; fi
      fi
      ;;
    'container inspect') echo "$HOLDER_PROJECT" ;;
    'volume rm') echo "removed:$3" ;;
    *) return 1 ;;
  esac
}
proj=ours
`
	cases := []struct {
		name   string
		setup  string
		guard  string
		want   string
		forbid string
		code   int
	}{
		{"foreign holder before shutdown", "HOLDER_PROJECT=other\n", foreignVolumesGuarded(), "WYND_VOLUME_BUSY", "continued", 0},
		{"own holder will stop with compose", "HOLDER_PROJECT=ours\n", foreignVolumesGuarded(), "continued", "removed:", 0},
		{"busy after shutdown preserves both volumes", "HOLDER_PROJECT=other\n", removeVolumesGuarded(), "WYND_VOLUME_BUSY", "removed:", 0},
		{"all volumes free", "HOLDER_PROJECT=\n", removeVolumesGuarded(), "removed:free\nremoved:busy\ncontinued", "WYND_VOLUME_BUSY", 0},
		{"unavailable inspection does not delete", "HOLDER_PROJECT=\nCHECK_FAIL=yes\n", removeVolumesGuarded(), "WYND_VOLUME_CHECK_FAILED", "removed:", 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			out, code := runStage(t, dockerStub+tc.setup+tc.guard+"\necho continued")
			if code != tc.code || !strings.Contains(out, tc.want) || strings.Contains(out, tc.forbid) {
				t.Fatalf("exit=%d, output=%q; want %q without %q", code, out, tc.want, tc.forbid)
			}
		})
	}
}
