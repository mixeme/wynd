package workshop

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// stageShell — sh для настоящей проверки сценария приёма: на Windows — bash
// из Git (git лежит и в cmd, и в mingw64\bin), иначе sh из PATH.
func stageShell(t *testing.T) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		var candidates []string
		if git, err := exec.LookPath("git"); err == nil {
			dir := filepath.Dir(git)
			candidates = append(candidates,
				filepath.Join(dir, "..", "bin", "bash.exe"),
				filepath.Join(dir, "..", "..", "bin", "bash.exe"))
		}
		for _, c := range candidates {
			if _, err := os.Stat(c); err == nil {
				return c
			}
		}
		t.Skip("Git Bash нет — сценарий приёма на настоящем sh не проверить")
	}
	shell, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("нет sh для проверки сценария приёма")
	}
	return shell
}

func runStage(t *testing.T, script string) (string, int) {
	t.Helper()
	out, err := exec.CommandContext(t.Context(), stageShell(t), "-c", script).CombinedOutput()
	code := 0
	if err != nil {
		var exit *exec.ExitError
		if !errors.As(err, &exit) {
			t.Fatalf("sh: %v\n%s", err, out)
		}
		code = exit.ExitCode()
	}
	return string(out), code
}

func put(t *testing.T, path, body string) {
	t.Helper()
	p := filepath.FromSlash(path)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

func stageExists(path string) bool {
	_, err := os.Lstat(filepath.FromSlash(path))
	return err == nil
}

func stageRoot(t *testing.T) string {
	t.Helper()
	return filepath.ToSlash(filepath.Join(t.TempDir(), "opt", "wynd"))
}

// Архив старого сервера — недоверенный: на место встаёт только ожидаемое
// дерево, остальное — отказ без записи (аудит 2026-11-29). Сценарий тот же,
// что уйдёт на новый сервер, — на настоящем sh.
func TestMoveStagePlacesOnlyExpectedTree(t *testing.T) {
	t.Run("папка встаёт целиком", func(t *testing.T) {
		root := stageRoot(t)
		put(t, root+".incoming/wynd/compose.yaml", "services")
		put(t, root+".incoming/wynd/data/wynd.db", "db")
		out, code := runStage(t, moveStage{root: root}.placeCmd())
		if code != 0 || strings.Contains(out, "WYND_MOVE") {
			t.Fatalf("код %d: %s", code, out)
		}
		if !stageExists(root+"/compose.yaml") || !stageExists(root+"/data/wynd.db") || stageExists(root+".incoming") {
			t.Fatalf("папка не встала или остался промежуточный каталог: %s", out)
		}
	})
	t.Run("постороннее имя", func(t *testing.T) {
		root := stageRoot(t)
		put(t, root+".incoming/wynd/compose.yaml", "x")
		put(t, root+".incoming/other-app/x", "evil")
		out, code := runStage(t, moveStage{root: root}.placeCmd())
		if code != 3 || !strings.Contains(out, stageBadLayout) {
			t.Fatalf("код %d: %s", code, out)
		}
		if stageExists(root) || stageExists(filepath.ToSlash(filepath.Dir(filepath.FromSlash(root)))+"/other-app") || stageExists(root+".incoming") {
			t.Fatalf("что-то встало на место или осталось: %s", out)
		}
	})
	t.Run("ссылка наружу", func(t *testing.T) {
		root := stageRoot(t)
		put(t, root+".incoming/wynd/compose.yaml", "x")
		if err := os.Symlink("/etc", filepath.FromSlash(root+".incoming/wynd/etc")); err != nil {
			t.Skip("символические ссылки недоступны: ", err)
		}
		out, code := runStage(t, moveStage{root: root}.placeCmd())
		if code != 4 || !strings.Contains(out, stageBadLink) || stageExists(root) {
			t.Fatalf("код %d: %s", code, out)
		}
	})
	t.Run("место занято", func(t *testing.T) {
		root := stageRoot(t)
		put(t, root+"/other.txt", "keep")
		put(t, root+".incoming/wynd/compose.yaml", "x")
		out, code := runStage(t, moveStage{root: root}.placeCmd())
		if code != 5 || !strings.Contains(out, stageBusy) {
			t.Fatalf("код %d: %s", code, out)
		}
		if b, err := os.ReadFile(filepath.FromSlash(root + "/other.txt")); err != nil || string(b) != "keep" || stageExists(root+"/compose.yaml") {
			t.Fatalf("чужая папка тронута: %q %v %s", b, err, out)
		}
	})
	t.Run("данные сливаются в готовую папку", func(t *testing.T) {
		root := stageRoot(t)
		put(t, root+"/data/keep", "keep")
		put(t, root+".incoming/data/blobs/ab/x", "photo")
		out, code := runStage(t, moveStage{root: root, dataOnly: true}.placeCmd())
		if code != 0 || strings.Contains(out, "WYND_MOVE") {
			t.Fatalf("код %d: %s", code, out)
		}
		if !stageExists(root+"/data/keep") || !stageExists(root+"/data/blobs/ab/x") || stageExists(root+".incoming") {
			t.Fatalf("данные не слились: %s", out)
		}
	})
}

// Приём идёт в закрытый промежуточный каталог, а не в родителя места; путь
// места с пробелом остаётся одним словом.
func TestMoveStagePullCmdStagesIntoPrivateDir(t *testing.T) {
	cmd := moveStage{root: "/opt/my wynd", oldIP: "192.0.2.10"}.pullCmd("192.0.2.10 ssh-ed25519 AAAA")
	for _, want := range []string{"mkdir -m 700 '/opt/my wynd.incoming'", "tar -C '/opt/my wynd.incoming' --numeric-owner -xpf -", "root@192.0.2.10 | tar"} {
		if !strings.Contains(cmd, want) {
			t.Fatalf("нет %q в %s", want, cmd)
		}
	}
	if strings.Contains(cmd, "tar -C /opt") {
		t.Fatalf("архив пишется мимо промежуточного каталога: %s", cmd)
	}
	v6 := moveStage{root: "/opt/wynd", oldIP: "2001:db8::1"}.pullCmd("2001:db8::1 ssh-ed25519 AAAA")
	if !strings.Contains(v6, "root@[2001:db8::1] | tar") {
		t.Fatalf("IPv6 без скобок: %s", v6)
	}
	plain := moveStage{root: "/opt/wynd"}
	if got := plain.want(); got != "wynd" {
		t.Fatalf("имя папки: %q", got)
	}
	plain.dataOnly = true
	if got := plain.want(); got != "data" {
		t.Fatalf("имя данных: %q", got)
	}
}

// Владелец данных выравнивается по образу: данные приезжают со старого
// сервера со своими uid/gid, а контейнер работает от пользователя образа.
// Находка переезда 2026-12-17: 991:991 вместо 100:101 — контейнер падал.
func TestDataOwnerCommandAlignsWithImageUser(t *testing.T) {
	cmd := dataOwnerCmd("ghcr.io/mixeme/wynd:0.76.0", "/opt/wynd/data")
	for _, want := range []string{
		"docker image inspect 'ghcr.io/mixeme/wynd:0.76.0'",
		"{{.Config.User}}",
		"docker run --rm -u 0 --entrypoint sh",
		"id -u \"$1\":$(id -g \"$1\")",
		"chown -R \"$u\" /opt/wynd/data",
		wyndOwner,
	} {
		if !strings.Contains(cmd, want) {
			t.Fatalf("нет %q в %s", want, cmd)
		}
	}
	if got := dataOwnerCmd("wynd:0.76.0", "/opt/my wynd/data"); !strings.Contains(got, "chown -R \"$u\" '/opt/my wynd/data'") {
		t.Fatalf("путь с пробелом не экранирован: %s", got)
	}
}

func TestStageFailureWords(t *testing.T) {
	for marker, want := range map[string]string{
		stageBadLayout: "Старый сервер прислал не то, что ожидалось",
		stageBadLink:   "ссылки наружу",
		stageBusy:      "Каталог на новом сервере занят",
	} {
		message, advice, ok := stageFailure("x\n" + marker + "\n")
		if !ok || !strings.Contains(message, want) || advice == "" {
			t.Fatalf("%s: %q %q %v", marker, message, advice, ok)
		}
	}
	if _, _, ok := stageFailure("tar: Unexpected EOF in archive"); ok {
		t.Fatal("чужой вывод принят за отказ приёмной стороны")
	}
}
