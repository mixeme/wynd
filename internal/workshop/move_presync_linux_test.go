//go:build linux

package workshop

import (
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// Нативный прогон настоящих скриптов переезда (moveTarHelperScript и
// клиентские pullPrecopyCmd/pullDeltaCmd/placeCmd) на Linux с GNU tar.
// Внешний ssh подменяется локальным шимом, который вызывает хелпер с
// SSH_ORIGINAL_COMMAND — труба tar | ssh | tar идёт по-настоящему.
func TestPresyncNativeTwoPassPipeline(t *testing.T) {
	if _, err := exec.LookPath("tar"); err != nil {
		t.Fatal(err)
	}
	for _, dataOnly := range []bool{false, true} {
		name := "full"
		if dataOnly {
			name = "dataOnly"
		}
		t.Run(name, func(t *testing.T) {
			tmp, err := filepath.EvalSymlinks(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			root := filepath.Join(tmp, "old", "wynd")
			l, err := NewLayout(filepath.ToSlash(root))
			if err != nil {
				t.Fatal(err)
			}
			newRoot := filepath.Join(tmp, "new", "wynd")
			newLayout, err := NewLayout(filepath.ToSlash(newRoot))
			if err != nil {
				t.Fatal(err)
			}
			writeFile := func(rel, content string) {
				t.Helper()
				p := filepath.Join(root, filepath.FromSlash(rel))
				if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			writeFile("data/wynd.db", "sqlite-bytes-v0-live-page-torn")
			writeFile("data/wynd.db-wal", "live-wal")
			writeFile("data/keys/ключ.pem", "private-key-1")
			writeFile("data/blobs/ab/фото отпуска.jpg", "blob-original-payload")
			writeFile("data/files/data[1], old.txt", "keep-me")
			writeFile("backups/old-backup.tar", "must-not-travel")
			if !dataOnly {
				writeFile("backups/top-secret", "no")
				writeFile("src/main.go", "package x")
			}
			writeFile("data/.workshop-test", "hidden")
			if !dataOnly {
				writeFile(".workshop-move", `{"to":"old"}`)
			}

			// Хелпер с песочными путями вместо /root/.wynd-move*.
			snar := filepath.Join(tmp, "old-snar")
			flag := filepath.Join(tmp, "old-flag")
			helperPath := filepath.Join(tmp, "helper.sh")
			script := moveTarHelperScript(l, dataOnly)
			script = replaceVarLine(t, script, "snar=", snar)
			script = replaceVarLine(t, script, "flag=", flag)
			if err := os.WriteFile(helperPath, []byte(script), 0o700); err != nil {
				t.Fatal(err)
			}

			// Шим ssh: последний аргумент — токен хелпера.
			binDir := filepath.Join(tmp, "bin")
			if err := os.MkdirAll(binDir, 0o755); err != nil {
				t.Fatal(err)
			}
			sshShim := "#!/bin/sh\nfor last; do :; done\nSSH_ORIGINAL_COMMAND=\"$last\" exec sh " + shQuote(helperPath) + "\n"
			if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshShim), 0o755); err != nil {
				t.Fatal(err)
			}

			stage := moveStage{root: newLayout.Root(), oldIP: "127.0.0.1", dataOnly: dataOnly}
			rsnPath := filepath.Join(tmp, "recv.snar")
			knownPath := filepath.Join(tmp, "known_hosts")
			env := append(os.Environ(), "PATH="+binDir+":"+os.Getenv("PATH"))
			runBash := func(cmdline string) (string, error) {
				t.Helper()
				c := exec.Command("bash", "-c", cmdline)
				c.Env = env
				out, err := c.CombinedOutput()
				return string(out), err
			}
			preCmd := strings.ReplaceAll(extractBashBodyT(t, stage.pullPrecopyCmd("127.0.0.1 k")), moveKnown, shQuote(knownPath))
			preCmd = strings.ReplaceAll(preCmd, moveRecvSnar, shQuote(rsnPath))
			deltaCmd := strings.ReplaceAll(extractBashBodyT(t, stage.pullDeltaCmd("127.0.0.1 k")), moveKnown, shQuote(knownPath))
			deltaCmd = strings.ReplaceAll(deltaCmd, moveRecvSnar, shQuote(rsnPath))

			// 1. До остановки хелпер не отдаёт ни дельту, ни БД (код 65).
			for _, tok := range []string{"sync-delta", "sync-db"} {
				c := exec.Command("sh", "-c", "SSH_ORIGINAL_COMMAND="+tok+" sh "+shQuote(helperPath))
				err := c.Run()
				if err == nil || c.ProcessState.ExitCode() != 65 {
					t.Fatalf("токен %s до флага остановки: %v, код %d", tok, err, c.ProcessState.ExitCode())
				}
			}

			// 2. Предкопия при работающем сайте.
			if out, err := runBash(preCmd); err != nil {
				t.Fatalf("pullPrecopyCmd: %v\n%s", err, out)
			}
			wantTop := dataWantSubdir(newLayout, dataOnly)
			stDir := stage.stageDir()
			// В предкопии НЕ должно быть БД, бэкапов и служебных пометок.
			dataRelStage := "data"
			if !dataOnly {
				dataRelStage = filepath.Join(wantTop, "data")
			}
			if _, err := os.Stat(filepath.Join(stDir, dataRelStage, "wynd.db")); !os.IsNotExist(err) {
				t.Fatalf("wynd.db не должна быть в предкопии, err=%v", err)
			}
			if _, err := os.Stat(filepath.Join(stDir, wantTop, "backups")); !os.IsNotExist(err) {
				t.Fatalf("backups не должны быть в предкопии: %v", err)
			}

			// 3. Правки на живом источнике СРАЗУ после предкопии (без sleep):
			// изменение файла, удаление файла и папки, новый файл и новая БД.
			writeFile("data/blobs/ab/фото отпуска.jpg", "blob-NEW-payload-after-precopy")
			if err := os.Remove(filepath.Join(root, "data/files/data[1], old.txt")); err != nil {
				t.Fatal(err)
			}
			writeFile("data/files/новая папка/письмо.txt", "new-after-precopy")
			writeFile("data/wynd.db", "sqlite-bytes-v1-stopped-clean-consistent")
			if err := os.Remove(filepath.Join(root, "data/wynd.db-wal")); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(flag, []byte("stopped\n"), 0o600); err != nil {
				t.Fatal(err)
			}

			// 4. Синк после остановки и placeCmd (проверка состава и установка на место).
			if out, err := runBash(deltaCmd); err != nil {
				t.Fatalf("pullDeltaCmd: %v\n%s", err, out)
			}
			if out, err := runBash(stage.placeCmd()); err != nil {
				t.Fatalf("placeCmd: %v\n%s", err, out)
			}
			placedData := filepath.Join(newLayout.Root(), "data")
			compareTree(t, filepath.Join(root, "data"), placedData)
			dbGot, err := os.ReadFile(filepath.Join(placedData, "wynd.db"))
			if err != nil || string(dbGot) != "sqlite-bytes-v1-stopped-clean-consistent" {
				t.Fatalf("БД после переезда: %q %v", dbGot, err)
			}
			if _, err := os.Stat(filepath.Join(placedData, "wynd.db-wal")); !os.IsNotExist(err) {
				t.Fatalf("старый wal с предкопии не должен оставаться, err=%v", err)
			}
		})
	}
}

func TestPresyncNativeRetryHealsStage(t *testing.T) {
	tmp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(tmp, "old", "wynd")
	l, err := NewLayout(filepath.ToSlash(root))
	if err != nil {
		t.Fatal(err)
	}
	newLayout, err := NewLayout(filepath.ToSlash(filepath.Join(tmp, "new", "wynd")))
	if err != nil {
		t.Fatal(err)
	}
	mk := func(rel, s string) {
		p := filepath.Join(root, rel)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mk("data/wynd.db", "db-0")
	mk("data/a.txt", "a0")
	mk("data/del-me", "x")
	mk("data/keep.txt", "k0")

	snar := filepath.Join(tmp, "snar")
	flag := filepath.Join(tmp, "flag")
	helperPath := filepath.Join(tmp, "helper.sh")
	script := moveTarHelperScript(l, false)
	script = replaceVarLine(t, script, "snar=", snar)
	script = replaceVarLine(t, script, "flag=", flag)
	if err := os.WriteFile(helperPath, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	binDir := filepath.Join(tmp, "bin")
	_ = os.MkdirAll(binDir, 0o755)
	_ = os.WriteFile(filepath.Join(binDir, "ssh"),
		[]byte("#!/bin/sh\nfor last; do :; done\nSSH_ORIGINAL_COMMAND=\"$last\" exec sh "+shQuote(helperPath)+"\n"), 0o755)

	stage := moveStage{root: newLayout.Root(), oldIP: "127.0.0.1", dataOnly: false}
	rsnPath := filepath.Join(tmp, "recv.snar")
	knownPath := filepath.Join(tmp, "known")
	env := append(os.Environ(), "PATH="+binDir+":"+os.Getenv("PATH"))
	run := func(cmdline string) string {
		t.Helper()
		c := exec.Command("bash", "-c", cmdline)
		c.Env = env
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatalf("команда упала: %v\n%s", err, out)
		}
		return string(out)
	}
	fixPaths := func(cmdline string) string {
		s := strings.ReplaceAll(extractBashBodyT(t, cmdline), moveKnown, shQuote(knownPath))
		return strings.ReplaceAll(s, moveRecvSnar, shQuote(rsnPath))
	}
	run(fixPaths(stage.pullPrecopyCmd("127.0.0.1 k")))
	_ = os.WriteFile(filepath.Join(root, "data/a.txt"), []byte("a1-after-precopy"), 0o644)
	_ = os.Remove(filepath.Join(root, "data/del-me"))
	mk("data/wynd.db", "db-1-stopped")
	if err := os.WriteFile(flag, []byte("1"), 0o600); err != nil {
		t.Fatal(err)
	}
	// Первый дельта-проход с искусственным обрывом в середине: ломаем файл в st руками.
	run(fixPaths(stage.pullDeltaCmd("127.0.0.1 k")))
	mk("data/a.txt", "corrupted-after-crash-sim")
	_ = os.WriteFile(filepath.Join(stage.stageDir(), "wynd/data/a.txt"), []byte("corrupted-partial-transfer"), 0o644)
	// Повтор «Повторить» должен вылечить st тем же snar.
	run(fixPaths(stage.pullDeltaCmd("127.0.0.1 k")))
	run(stage.placeCmd())
	compareTree(t, filepath.Join(root, "data"), filepath.Join(newLayout.Root(), "data"))

	// Фолбэк без snar (снапшот потерян/сброшен): полный объём без БД + полная БД в пустой st.
	if err := os.Remove(snar); err != nil {
		t.Fatal(err)
	}
	_ = os.RemoveAll(stage.stageDir())
	_ = os.Remove(rsnPath)
	run(fixPaths(stage.pullDeltaCmd("127.0.0.1 k")))
	// st после фолбэка уже полон без placeCmd (placeCmd проверяет пустоту root):
	stData := filepath.Join(stage.stageDir(), "wynd/data")
	compareTree(t, filepath.Join(root, "data"), stData)
}

func dataWantSubdir(l Layout, dataOnly bool) string {
	if dataOnly {
		return "data"
	}
	return filepath.Base(l.Root())
}

func extractBashBodyT(t *testing.T, pull string) string {
	t.Helper()
	return extractBashBody(t, pull)
}

func compareTree(t *testing.T, wantDir, gotDir string) {
	t.Helper()
	collect := func(root string) map[string]string {
		out := map[string]string{}
		err := filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return err
			}
			if rel == "." || strings.Contains(rel, ".workshop-") || strings.HasPrefix(rel, "backups") {
				return nil
			}
			if info.Mode().IsRegular() {
				b, err := os.ReadFile(p)
				if err != nil {
					return err
				}
				out[filepath.ToSlash(rel)] = string(b)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	want, got := collect(wantDir), collect(gotDir)
	keys := make([]string, 0, len(want))
	for k := range want {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if v, ok := got[k]; !ok || v != want[k] {
			t.Fatalf("расхождение в %s: содержимое совпадает=%v, ключи=%v", k, ok && v == want[k], keys)
		}
	}
	for k := range got {
		if _, ok := want[k]; !ok {
			t.Fatalf("лишний файл %s после синка (удалён на источнике или служебный)", k)
		}
	}
}
