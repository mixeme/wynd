package workshop

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
)

// C270: проверка каталога на настоящем sh — путь под обычным файлом, сам путь
// файлом и нечитаемая папка отвергаются кодами до скачивания образа.
func TestPlaceScriptRealShRejectsFileParentAndFileRoot(t *testing.T) {
	bodyParts := strings.SplitN(placeScript(Layout{}), "\n", 2)
	if len(bodyParts) != 2 {
		t.Fatalf("unexpected placeScript: %q", placeScript(Layout{}))
	}
	body := bodyParts[1]
	// Один прогон sh в собственной временной папке (POSIX-пути внутри bash/sh,
	// поэтому тест одинаково работает на Windows Git Bash и Linux).
	harness := `set -u
base=$(mktemp -d) || exit 99
trap 'rm -rf "$base"' EXIT
body=` + shQuote(body) + `
run_case() {
  want="$1"; label="$2"; root="$3"
  out=$(eval "$body")
  code=$?
  printf 'CASE %s|%s|%s|%s\n' "$code" "$want" "$label" "$out"
}
mkdir -p "$base/free" "$base/foreign"
touch "$base/parent" "$base/fileTarget" "$base/foreign/notes.txt"
mkdir -p "$base/моя папка"
run_case 0 free-dir "$base/free/child"
run_case 6 parent-is-file "$base/parent/child"
run_case 7 root-is-file "$base/fileTarget"
run_case 4 foreign-nonempty "$base/foreign"
run_case 0 quotes-and-cyrillic "$base/моя папка/'wynd sub'"
# MSYS на Windows без прав Developer Mode эмулирует ln -s копией; тогда ссылочные
# случаи проверяются на Linux CI и модульным тестом placementRefusal (код 3).
if ln -s "$base/parent" "$base/linkToFile" 2>/dev/null && [ -L "$base/linkToFile" ]; then
  ln -s "$base/missing-target" "$base/brokenLink"
  ln -s "$base/free" "$base/linkDir"
  run_case 6 symlink-to-file-parent "$base/linkToFile/child"
  run_case 6 broken-symlink-parent "$base/brokenLink/child"
  run_case 3 root-is-symlink "$base/linkDir"
fi
`
	cmd := exec.CommandContext(t.Context(), stageShell(t), "-c", harness)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("harness failed: %v\n%s", err, out)
	}
	var lines []string
	for _, l := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if strings.HasPrefix(l, "CASE ") {
			lines = append(lines, strings.TrimPrefix(l, "CASE "))
		}
	}
	minCases := 5
	if runtime.GOOS != "windows" {
		minCases = 8
	}
	if len(lines) < minCases {
		t.Fatalf("expected at least %d cases, got %d:\n%s", minCases, len(lines), out)
	}
	for _, line := range lines {
		parts := strings.SplitN(line, "|", 4)
		if len(parts) != 4 || parts[0] != parts[1] {
			t.Errorf("case failed: %q", line)
		}
	}
	// Все новые ответы переводятся в точные StepError, а не общий «не получилось».
	for _, tc := range []struct {
		code   int
		marker string
		want   string
	}{
		{6, placeNotDir, "файл вместо папки"},
		{7, placeFile, "обычный файл"},
		{8, placeUnreadable, "Не удалось прочитать каталог"},
	} {
		r := placementRefusal(ExecResult{Code: tc.code, Output: tc.marker}, "/srv/wynd")
		if r == nil || !strings.Contains(r.Message, tc.want) {
			t.Fatalf("code %d refusal: %+v", tc.code, r)
		}
	}
}

// C271: скрипт проверки сети выводит имя сети, а не короткий ID из docker ls -q.
func TestProxyNetworkCheckOutputsNetworkName(t *testing.T) {
	harness := `set -eu
fake=$(mktemp -d)
trap 'rm -rf "$fake"' EXIT
cat > "$fake/docker" <<'EOF'
#!/bin/sh
if [ "$1" = "network" ] && [ "$2" = "ls" ]; then
  printf 'aaaa1111\nbbbb2222\ncccc3333\n'
  exit 0
fi
if [ "$1" = "network" ] && [ "$2" = "inspect" ]; then
  case "$4" in
    *IPAM.Config*)
      case "$5" in
        cccc3333) echo "10.99.0.0/16" ;;
        *) echo "172.30.76.0/24" ;;
      esac
      ;;
    *)
      case "$5" in
        aaaa1111) echo "foreignproj|shared-proxy-net" ;;
        bbbb2222) echo "wynd|wynd-net" ;;
        cccc3333) echo "other|unrelated-net" ;;
      esac
      ;;
  esac
  exit 0
fi
exit 1
EOF
chmod +x "$fake/docker"
PATH="$fake:$PATH"
export PATH
` + proxyNetworkCheck
	out, err := exec.CommandContext(t.Context(), stageShell(t), "-c", harness).CombinedOutput()
	if err != nil {
		t.Fatalf("proxyNetworkCheck sh: %v\n%s", err, out)
	}
	// Чужая сеть shared-proxy-net с именем, а не ID aaaa1111; своя сеть wynd проекта wynd не конфликт.
	got := networkConflict(string(out), "wynd")
	if got != "shared-proxy-net" {
		t.Fatalf("networkConflict got %q, want shared-proxy-net (raw output: %q)", got, string(out))
	}
}

// C272: таймаут команды, отмена окна и иная ошибка Exec не выдаются за обрыв связи.
func TestCreateDirExecFailureClassification(t *testing.T) {
	live := t.Context()
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()

	cases := []struct {
		name string
		ctx  context.Context
		err  error
		// want contains / forbid «Связь с сервером прервалась»
		wantSub  string
		dropSess bool
		disconn  bool
	}{
		{"transport lost", live, fmt.Errorf("%w: reset", ErrUnreachable), "Связь с сервером прервалась", true, true},
		{"timeout", live, fmt.Errorf("op: %w", ErrTimeout), "не ответил вовремя", false, false},
		{"caller cancel wrapped as unreachable", cancelled, fmt.Errorf("%w: context canceled", ErrUnreachable), "Создание папки отменено", false, false},
		{"other exec error", live, errors.New("channel closed by peer protocol"), "Не удалось создать папку на сервере", false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			msg, disconn, drop := createDirExecFailure(tc.ctx, tc.err)
			if !strings.Contains(msg, tc.wantSub) || disconn != tc.disconn || drop != tc.dropSess {
				t.Fatalf("got (%q, %v, %v)", msg, disconn, drop)
			}
			if tc.dropSess == false && strings.Contains(msg, "Связь с сервером прервалась") {
				t.Fatalf("false connection loss message: %q", msg)
			}
		})
	}

	// Сквозная проверка отмены контекста на CreateInstallDirectory: сессия жива.
	sess := dialTestHost(t, func(string, []byte) (string, int) {
		return "", 0
	})
	w := &Wizard{session: sess}
	ctx, cancelNow := context.WithCancel(t.Context())
	cancelNow()
	res := w.CreateInstallDirectory(ctx, "/opt", "wynd")
	if res.OK || res.Disconnected || strings.Contains(res.Message, "Связь с сервером прервалась") || w.session != sess {
		t.Fatalf("cancelled CreateInstallDirectory: %+v, same session=%v", res, w.session == sess)
	}
}

// C273: кадр 8г — только при реальном обрыве; сбой команды и таймаут не называются обрывом.
func TestFetchStepFailureDoesNotBlameConnection(t *testing.T) {
	st := step{id: "fetch", title: "Скачиваем"}
	fetched := &atomic.Int64{}
	total := &atomic.Int64{}
	fetched.Store(50 << 20)
	total.Store(200 << 20)

	// Настоящий обрыв транспорта — принятый текст кадра 8г.
	lost := fetchStepError(t.Context(), fmt.Errorf("%w: connection reset", ErrUnreachable), fetched, total)
	fLost := failure(st, lost)
	if fLost.Message != "Связь с сервером прервалась" ||
		!strings.Contains(fLost.Advice, "Скачано 50 из 200 МБ. Скачанное осталось в папке") {
		t.Fatalf("frame 8g on transport loss: %+v", fLost)
	}

	// Ошибка команды на сервере без обрыва — обычный отказ шага, без лжи про связь.
	cmdFail := fetchStepError(t.Context(), &commandError{command: "tail -c +10 x", output: "tail: cannot open: Permission denied", code: 1}, fetched, total)
	fCmd := failure(st, cmdFail)
	if strings.Contains(fCmd.Message, "Связь") || strings.Contains(fCmd.Advice, "Скачанное осталось") {
		t.Fatalf("command failure blamed on connection: %+v", fCmd)
	}

	// Таймаут команды — ветка таймаута, а не обрыв связи.
	fTimeout := failure(st, fetchStepError(t.Context(), ErrTimeout, fetched, total))
	if strings.Contains(fTimeout.Message, "Связь с сервером прервалась") || fTimeout.Message != "Шаг «Скачиваем» идёт дольше, чем мы ждали" {
		t.Fatalf("timeout failure: %+v", fTimeout)
	}

	// Отмена самого окна (ErrUnreachable внутри, но ctx уже отменён) — не кадр обрыва.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	fCancel := failure(st, fetchStepError(ctx, fmt.Errorf("%w: context canceled", ErrUnreachable), fetched, total))
	if fCancel.Message == "Связь с сервером прервалась" {
		t.Fatalf("cancel treated as 8g connection loss: %+v", fCancel)
	}
}

// C274: «..» — только сегмент пути, управляющие символы — все по IsControl.
func TestNewLayoutDotsAndControlChars(t *testing.T) {
	for _, ok := range []string{"/opt/wynd..bak", "/srv/archive..2026", "/opt/v1.2..rc1"} {
		l, err := NewLayout(ok)
		if err != nil || l.Root() != ok {
			t.Fatalf("valid dotted name %q rejected: %v", ok, err)
		}
	}
	// Сегменты «..» по-прежнему нормализуются Clean, и очищенный путь проверяется
	// на / и системные каталоги; опасный итог отклоняется.
	if l, err := NewLayout("/opt/../etc/wynd"); err != nil || l.Root() != "/etc/wynd" {
		t.Fatalf("Clean of .. segment changed: %+v %v", l, err)
	}
	for _, bad := range []string{"/..", "/opt/a/..", "/srv/../etc", "/opt/wynd\x07x", "/opt/\x1bwynd", "/opt/wynd\x7f", "/opt/wy\tn\x00"} {
		if _, err := NewLayout(bad); err == nil {
			t.Fatalf("bad path accepted: %q", bad)
		}
	}
}
