package workshop

import (
	"context"
	"encoding/json"
	"os/exec"
	"strings"
	"testing"

	"crypto/ed25519"

	"golang.org/x/crypto/ssh"
)

func TestPresyncHelperAndPullSyntax(t *testing.T) {
	sh := shOrBash(t)
	for _, dataOnly := range []bool{false, true} {
		l, err := NewLayout("/srv/wynd")
		if err != nil {
			t.Fatal(err)
		}
		script := moveTarHelperScript(l, dataOnly)
		if strings.Contains(script, "eval") {
			t.Fatal("в хелпере не должно быть eval")
		}
		cmd := exec.Command(sh, "-n")
		cmd.Stdin = strings.NewReader(script)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("sh -n хелпера (dataOnly=%v): %v\n%s", dataOnly, err, out)
		}
	}
	bash := bashOrSkip(t)
	for _, dataOnly := range []bool{false, true} {
		stage := moveStage{root: "/opt/wynd", oldIP: "203.0.113.7", dataOnly: dataOnly}
		for name, pull := range map[string]string{"precopy": stage.pullPrecopyCmd("1.2.3.4 k"), "delta": stage.pullDeltaCmd("1.2.3.4 k")} {
			// Выполняем pull с подменой ssh на заведомый отказ: синтаксис bash
			// разбирается целиком до первой команды.
			c := exec.Command(bash, "-n", "-c", extractBashBody(t, pull))
			if out, err := c.CombinedOutput(); err != nil {
				t.Fatalf("bash -n %s (dataOnly=%v): %v\n%s", name, dataOnly, err, out)
			}
			if !strings.Contains(pull, "pipefail") {
				t.Fatalf("в %s нет pipefail: %s", name, pull)
			}
		}
	}
}

func extractBashBody(t *testing.T, pull string) string {
	t.Helper()
	const pfx = "bash -o pipefail -c "
	if !strings.HasPrefix(pull, pfx) {
		t.Fatalf("неожиданный вид pull: %s", pull)
	}
	q := strings.TrimPrefix(pull, pfx)
	return unshQuote(t, q)
}

func unshQuote(t *testing.T, q string) string {
	t.Helper()
	if len(q) < 2 || q[0] != '\'' || q[len(q)-1] != '\'' {
		t.Fatalf("не shQuote: %q", q)
	}
	return strings.ReplaceAll(q[1:len(q)-1], `'\''`, `'`)
}

func shOrBash(t *testing.T) string {
	t.Helper()
	for _, c := range []string{"sh", "bash"} {
		if p, err := exec.LookPath(c); err == nil {
			return p
		}
	}
	t.Skip("нет sh для проверки скрипта")
	return ""
}

func bashOrSkip(t *testing.T) string {
	t.Helper()
	if p, err := exec.LookPath("bash"); err == nil {
		return p
	}
	t.Skip("нет bash")
	return ""
}

func TestPresyncForcedCommandAndTokens(t *testing.T) {
	pub, err := ssh.NewPublicKey(ed25519.NewKeyFromSeed(make([]byte, ed25519.SeedSize)).Public())
	if err != nil {
		t.Fatal(err)
	}
	line := transferKeyLine(moveTarHelper, strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pub)))) + " " + moveKeyLabel
	_, _, opts, _, err := ssh.ParseAuthorizedKey([]byte(line))
	if err != nil || len(opts) != 3 {
		t.Fatalf("строка ключа: %v %v", opts, err)
	}
	joined := strings.Join(opts, ";")
	if !strings.Contains(joined, `command="`+moveTarHelper+`"`) {
		t.Fatalf("forced command: %s", joined)
	}

	sh := shOrBash(t)
	l := DefaultLayout()
	script := moveTarHelperScript(l, false)
	for _, token := range []string{"precopy;echo", "precopy extra", "unknown", "$(id)"} {
		cmd := exec.Command(sh, "-c", script)
		cmd.Env = append(cmd.Environ(), "SSH_ORIGINAL_COMMAND="+token)
		_ = cmd.Run()
	}
	// До флага остановки sync-delta и sync-db отказывают кодом 65, чужой токен — 64.
	// Исполняем хелпер в песочнице с подменой путей snar/flag на временные.
	for _, tc := range []struct {
		token string
		code  int
	}{
		{"sync-delta", 65},
		{"sync-db", 65},
		{"unknown", 64},
		{"precopy extra", 64},
	} {
		sandbox := t.TempDir()
		script := moveTarHelperScript(l, false)
		script = replaceVarLine(t, script, "snar=", sandbox+"/snar")
		script = replaceVarLine(t, script, "flag=", sandbox+"/flag")
		script = replaceVarLine(t, script, "dir=", sandbox)
		script = replaceVarLine(t, script, "data_dir=", sandbox+"/data")
		cmd := exec.Command(sh, "-c", script)
		cmd.Env = append(cmd.Environ(), "SSH_ORIGINAL_COMMAND="+tc.token)
		out, err := cmd.CombinedOutput()
		code := 0
		if err != nil {
			if ee, ok := err.(*exec.ExitError); ok {
				code = ee.ExitCode()
			} else {
				t.Fatal(err)
			}
		}
		if code != tc.code {
			t.Fatalf("токен %q: код %d, ждали %d; вывод %s", tc.token, code, tc.code, out)
		}
	}
}

func replaceVarLine(t *testing.T, script, prefix, value string) string {
	t.Helper()
	lines := strings.Split(script, "\n")
	found := false
	for i, line := range lines {
		if strings.HasPrefix(line, prefix) {
			lines[i] = prefix + shQuote(value)
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("не найдена переменная %s", prefix)
	}
	return strings.Join(lines, "\n")
}

func TestPresyncExcludesDBAndMarkJSON(t *testing.T) {
	l := DefaultLayout()
	script := moveTarHelperScript(l, false)
	if !strings.Contains(script, shQuote("wynd/data/wynd.db*")) {
		t.Fatalf("нет исключения БД в предкопии: %s", script)
	}
	syncDB := script[strings.Index(script, "  sync-db)"):]
	if !strings.Contains(syncDB, "wynd.db-wal") || strings.Contains(syncDB, "--exclude") {
		t.Fatalf("sync-db должен отдавать БД целиком без исключений: %s", syncDB)
	}
	// В sync-delta снапшот работает на копии snar.p2, оригинал не затирается.
	if !strings.Contains(script, `cp "$snar" "$snar.p2"`) || !strings.Contains(script, `--listed-incremental="$snar.p2"`) {
		t.Fatalf("sync-delta должен писать в копию снапшота: %s", script)
	}

	// dataOnly: data/wynd.db, а не data/data/wynd.db.
	dataScript := moveTarHelperScript(l, true)
	if !strings.Contains(dataScript, shQuote("data/wynd.db*")) || strings.Contains(dataScript, "data/data/wynd.db") {
		t.Fatalf("исключения БД для переезда данных: %s", dataScript)
	}

	b, err := json.Marshal(MoveMark{To: "203.0.113.7", Started: "2027-01-02T00:00:00Z", PreCopied: true})
	if err != nil || !strings.Contains(string(b), `"pre_copied":true`) {
		t.Fatalf("json пометки: %s (%v)", b, err)
	}
	var m MoveMark
	if err := json.Unmarshal(b, &m); err != nil || !m.PreCopied {
		t.Fatalf("разбор пометки: %+v %v", m, err)
	}

	// Шаг precopy пропускается по PreCopied и по Transferred; для чужой — его нет.
	spec := MoveSpec{Version: "0.43.2", Image: RegistryImage{Repo: DefaultRegistry}, Resume: &MoveMark{PreCopied: true}}
	steps := moveSteps(nil, spec)
	for _, s := range steps {
		if s.id == "precopy" {
			r := &Run{steps: []StepState{{ID: "precopy"}}, report: func() {}}
			if err := runStep(context.Background(), r, s); err != nil || len(r.log) != 0 {
				t.Fatalf("precopy при PreCopied не должен ходить на сервер: %v, журнал %d", err, len(r.log))
			}
		}
	}
}

func TestPresyncPullLayoutAndRSNOutsideStage(t *testing.T) {
	stage := moveStage{root: "/srv/wynd", oldIP: "2001:db8::1", dataOnly: false}
	pre := unshQuoteMust(t, stage.pullPrecopyCmd("k"))
	del := unshQuoteMust(t, stage.pullDeltaCmd("k"))
	if !strings.Contains(pre, " precopy | tar -C ") || !strings.Contains(pre, "--listed-incremental=") {
		t.Fatalf("precopy pull: %s", pre)
	}
	if strings.Contains(del, "rm -rf") {
		t.Fatalf("дельта не должна удалять предкопию: %s", del)
	}
	if !strings.Contains(del, " sync-delta | tar -C ") || !strings.Contains(del, " sync-db | tar -C ") {
		t.Fatalf("delta pull: %s", del)
	}
	if strings.Contains(strings.Split(del, " sync-db | ")[1], "--listed-incremental") {
		t.Fatalf("БД распаковывается без инкремента: %s", del)
	}
	if !strings.Contains(pre, "root@[2001:db8::1]") {
		t.Fatalf("IPv6 в скобках: %s", pre)
	}
	if strings.Contains(moveRecvSnar, stage.stageDir()) {
		t.Fatalf("rsn не должен лежать внутри промежуточного каталога: %s", moveRecvSnar)
	}
}

func unshQuoteMust(t *testing.T, pull string) string {
	t.Helper()
	return extractBashBody(t, pull)
}
