package workshop

import (
	"context"
	"database/sql"
	"encoding/csv"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/relver"
	_ "modernc.org/sqlite"
)

// Old server releases bridge the two former schema numberings. Neither
// intermediate server is exposed to the site's users.
const (
	legacyBridgeFirst  = "0.53.4"
	legacyBridgeSecond = "0.53.8"
	legacySchemaQuery  = `SELECT COALESCE(MAX(version),0), COALESCE(SUM(version=0),0), COALESCE(SUM(version=30),0), COUNT(*) FROM schema_migrations`
)

type legacySchema struct {
	version, baseline, former, count int
}

func (s legacySchema) bridges() []string {
	if s.baseline > 0 || s.count == 0 {
		return nil
	}
	if s.former > 0 && s.version >= 30 && s.version <= 36 || s.version > 0 && s.version < 17 {
		return []string{legacyBridgeFirst, legacyBridgeSecond}
	}
	if s.version == 17 {
		return []string{legacyBridgeSecond}
	}
	return nil
}

func parseLegacySchema(out string) (legacySchema, error) {
	fields := strings.Split(strings.TrimSpace(out), "|")
	if len(fields) != 4 {
		return legacySchema{}, fmt.Errorf("не удалось прочитать схему данных Wynd")
	}
	var values [4]int
	for i, f := range fields {
		v, err := strconv.Atoi(f)
		if err != nil || v < 0 {
			return legacySchema{}, fmt.Errorf("не удалось прочитать схему данных Wynd")
		}
		values[i] = v
	}
	return legacySchema{values[0], values[1], values[2], values[3]}, nil
}

func legacyBackup(l Layout) string { return l.Backups() + "/legacy-original" }

func legacyIdentityGuard(l Layout) string {
	return `test ! -L ` + shQuote(l.Backups()) + ` && test ! -L ` + shQuote(legacyBackup(l)) + ` && test "$(cat ` + shQuote(legacyBackup(l)+"/root-id") + `)" = "$(stat -c '%d %i' ` + l.ShellRoot() + `)" || exit 29`
}

func legacyChainText(bridges []string) string { return strings.Join(bridges, " ") }

func validLegacyChain(s string) []string {
	switch strings.TrimSpace(s) {
	case legacyBridgeFirst + " " + legacyBridgeSecond:
		return []string{legacyBridgeFirst, legacyBridgeSecond}
	case legacyBridgeSecond:
		return []string{legacyBridgeSecond}
	default:
		return nil
	}
}

func legacyTargetAllowed(version string) bool {
	target, ok := relver.Number(version)
	bridge, _ := relver.Number(legacyBridgeSecond)
	return ok && !relver.Less(target, bridge)
}

// readLegacySchema uses a read-only query on the server when possible. A
// minimal Linux host may lack both tools: copy just the closed SQLite DB to a
// private local folder, never the media library, and query it locally.
func readLegacySchema(ctx context.Context, sess *Session, l Layout) (legacySchema, error) {
	db := l.Data() + "/wynd.db"
	q := shQuote(db)
	query := shQuote(legacySchemaQuery)
	script := `set -e
db=` + q + `
test -f "$db" && test ! -L "$db"
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 -readonly "$db" ` + query + `
elif command -v python3 >/dev/null 2>&1; then
  python3 - "$db" ` + query + ` <<'PY'
import sqlite3, sys
from pathlib import Path
with sqlite3.connect(Path(sys.argv[1]).as_uri() + '?mode=ro', uri=True) as db:
    print('|'.join(map(str, db.execute(sys.argv[2]).fetchone())))
PY
else
  exit 42
fi`
	res, err := sess.Exec(ctx, script, nil, shortTimeout)
	if err != nil {
		return legacySchema{}, err
	}
	if res.Code == 42 {
		return localLegacySchema(ctx, sess, l)
	}
	if res.Code != 0 {
		return legacySchema{}, fmt.Errorf("не удалось прочитать схему данных Wynd")
	}
	return parseLegacySchema(res.Output)
}

func localLegacySchema(ctx context.Context, sess *Session, l Layout) (legacySchema, error) {
	// Copy only a stopped database. A live WAL cannot be snapshotted with cat.
	check, err := sess.Exec(ctx, l.RunningFilter(), nil, shortTimeout)
	if err != nil || check.Code != 0 || strings.TrimSpace(check.Output) != "" {
		return legacySchema{}, fmt.Errorf("для проверки схемы требуется остановить Wynd")
	}
	dir, err := os.MkdirTemp("", "wynd-legacy-schema-")
	if err != nil {
		return legacySchema{}, err
	}
	defer os.RemoveAll(dir)
	// Verify the files have not changed during the transfer, including when a
	// database was started and stopped while the snapshot was being copied.
	checksum := "sha256sum " + shQuote(l.Data()+"/wynd.db") + "; if [ -f " + shQuote(l.Data()+"/wynd.db-wal") + " ]; then sha256sum " + shQuote(l.Data()+"/wynd.db-wal") + "; fi"
	before, err := sess.Exec(ctx, checksum, nil, imageTimeout)
	if err != nil || before.Code != 0 {
		return legacySchema{}, fmt.Errorf("не удалось проверить исходную базу Wynd")
	}
	for _, name := range []string{"wynd.db", "wynd.db-wal"} {
		remote := l.Data() + "/" + name
		present, err := sess.Exec(ctx, "test -f "+shQuote(remote)+" && test ! -L "+shQuote(remote), nil, shortTimeout)
		if err != nil {
			return legacySchema{}, err
		}
		if present.Code != 0 && name != "wynd.db" {
			continue
		}
		if present.Code != 0 {
			return legacySchema{}, fmt.Errorf("файл базы Wynd не найден")
		}
		f, err := os.Create(filepath.Join(dir, name))
		if err != nil {
			return legacySchema{}, err
		}
		err = sess.Download(ctx, "cat -- "+shQuote(remote), f)
		closeErr := f.Close()
		if err != nil {
			return legacySchema{}, err
		}
		if closeErr != nil {
			return legacySchema{}, closeErr
		}
	}
	after, err := sess.Exec(ctx, checksum, nil, imageTimeout)
	if err != nil || after.Code != 0 || before.Output != after.Output {
		return legacySchema{}, fmt.Errorf("исходная база Wynd изменилась во время проверки")
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, "wynd.db"))
	if err != nil {
		return legacySchema{}, err
	}
	defer db.Close()
	var s legacySchema
	err = db.QueryRowContext(ctx, legacySchemaQuery).Scan(&s.version, &s.baseline, &s.former, &s.count)
	return s, err
}

// inspectLegacy is called only for a recognised installation. A persisted
// chain takes precedence even after the second bridge changed the numbering.
func inspectLegacy(ctx context.Context, sess *Session, l Layout, rep *Report) {
	if rep.Root != l.Root() {
		return
	}
	db := l.Data() + "/wynd.db"
	backup := legacyBackup(l)
	res, err := sess.Exec(ctx, `if [ -d `+shQuote(backup)+` ] && [ -f `+shQuote(backup+"/chain")+` ]; then cat `+shQuote(backup+"/chain")+`; elif [ -f `+shQuote(db)+` ]; then echo '@db'; fi`, nil, shortTimeout)
	if err != nil || res.Code != 0 {
		rep.LegacyUnknown = true
		return
	}
	text := strings.TrimSpace(res.Output)
	if text == "" {
		return
	}
	if text != "@db" {
		rep.Legacy = validLegacyChain(text)
		rep.LegacyUnknown = len(rep.Legacy) == 0
		return
	}
	s, err := readLegacySchema(ctx, sess, l)
	if err != nil {
		rep.LegacyUnknown = true
		return
	}
	rep.Legacy = s.bridges()
	// Unknown non-current numberings must not be sent through arbitrary bridges.
	rep.LegacyUnknown = s.baseline == 0 && s.count > 0 && len(rep.Legacy) == 0
}

func legacyBackupStep(spec Spec) step {
	return step{
		id: "legacy-copy", title: "Резервная копия исходных данных",
		done: func(ctx context.Context, r *Run) (bool, error) {
			p := legacyBackup(r.layout)
			res, err := r.sess.Exec(ctx, "if [ ! -e "+shQuote(p)+" ]; then exit 10; fi; test -f "+shQuote(p+"/data/wynd.db")+" || exit 28; "+legacyIdentityGuard(r.layout)+"; cat "+shQuote(p+"/chain"), nil, shortTimeout)
			if err != nil {
				return false, err
			}
			if res.Code == 10 {
				return false, nil
			}
			if res.Code != 0 || strings.TrimSpace(res.Output) != legacyChainText(spec.Legacy) {
				return false, &StepError{Message: "Исходную копию данных Wynd не удалось проверить", Advice: "Данные не изменены. Проверьте копию и повторите осмотр."}
			}
			return true, nil
		},
		do: func(ctx context.Context, r *Run) error {
			l := r.layout
			p := legacyBackup(l)
			// Check the planned chain and all bridge images before stopping the
			// existing service or changing data.
			s, err := readLegacySchema(ctx, r.sess, l)
			if err != nil || legacyChainText(s.bridges()) != legacyChainText(spec.Legacy) {
				return &StepError{Message: "Состояние базы Wynd изменилось", Advice: "Повторите осмотр и составьте план установки заново."}
			}
			registry := RegistryImage{Repo: DefaultRegistry}
			for _, version := range spec.Legacy {
				r.note("Проверяем образ Wynd " + version)
				ref := registry.Ref(version)
				found, err := r.ok(ctx, "docker image inspect "+shQuote(ref)+" >/dev/null 2>&1")
				if err != nil {
					return err
				}
				if !found {
					if err := registry.Provide(ctx, r, ref); err != nil {
						return &StepError{Message: "Не удалось скачать Wynd " + version, Advice: "Повторите. Обновление данных не начиналось."}
					}
				}
			}
			script := `set -e
cd ` + l.ShellRoot() + `
test ! -L data && test -f data/wynd.db && test ! -L data/wynd.db
test ! -L backups && test ! -e ` + shQuote(p) + `
if [ -f .wynd-install ]; then test "$(stat -c '%d %i' .)" = "$(cat .wynd-install)" || exit 29; fi
space_check() {
need=$(du -sk data | cut -f1)
free=$(df -Pk . | tail -n 1 | awk '{print $4}')
if [ "$free" -lt "$((need + 65536))" ]; then echo '@legacy-no-space'; exit 20; fi
}
space_check
` + l.ComposeCommand() + `stop wynd
space_check
mkdir -p backups
d=$(mktemp -d backups/.legacy-new-XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
cp -a --reflink=auto data "$d/data"
cp -a compose.yaml "$d/compose.yaml"
if [ -f Caddyfile ]; then cp -a Caddyfile "$d/Caddyfile"; fi
stat -c '%d %i' . > "$d/root-id"
printf '%s\n' ` + shQuote(legacyChainText(spec.Legacy)) + ` > "$d/chain"
mv -T -- "$d" ` + shQuote(p)
			res, err := r.sh(ctx, script, imageTimeout)
			if err != nil {
				return err
			}
			if res.Code == 20 && strings.Contains(res.Output, "@legacy-no-space") {
				return &StepError{Message: "На сервере мало места для копии", Advice: "Увеличьте свободное место и нажмите «Повторить». Данные Wynd не тронуты."}
			}
			if res.Code != 0 {
				return &StepError{Message: "Не удалось сохранить исходные данные Wynd", Advice: "Посмотрите подробности и повторите. Обновление данных не начиналось."}
			}
			return nil
		},
	}
}

func bridgeReached(s legacySchema, version string) bool {
	if version == legacyBridgeSecond {
		return s.baseline > 0
	}
	return s.baseline > 0 || s.version == 17 && s.former == 0
}

func legacyContainer(l Layout) string { return "wynd-legacy-" + sum(l.Root())[:16] }

func legacyMount(l Layout) (string, error) {
	var b strings.Builder
	w := csv.NewWriter(&b)
	if err := w.Write([]string{"type=bind", "src=" + l.Data(), "dst=/data"}); err != nil {
		return "", err
	}
	w.Flush()
	return strings.TrimSuffix(b.String(), "\n"), w.Error()
}

// Remove only a bridge container owned by the exact placement. It may have
// been left running if the SSH session broke after docker run.
func stopLegacyContainer(l Layout) string {
	name := shQuote(legacyContainer(l))
	return `if docker container inspect ` + name + ` >/dev/null 2>&1; then
  test "$(docker inspect -f '{{index .Config.Labels "com.wynd.legacy.root"}}' ` + name + `)" = ` + shQuote(l.Root()) + ` || exit 31
  docker stop ` + name + ` >/dev/null && docker rm ` + name + ` >/dev/null || exit 32
fi`
}

func legacyMigrationStep(version string) step {
	failure := func() error {
		return &StepError{Message: "Не удалось обновить данные до Wynd " + version, Advice: "Резервная копия исходных данных сохранена. При откате установки Мастерская вернёт из неё исходные данные."}
	}
	return step{
		id: "legacy-" + strings.ReplaceAll(version, ".", ""), title: "Обновление данных — Wynd " + version,
		done: func(ctx context.Context, r *Run) (bool, error) {
			if _, err := r.must(ctx, legacyIdentityGuard(r.layout)+"; "+stopLegacyContainer(r.layout), shortTimeout); err != nil {
				return false, err
			}
			s, err := readLegacySchema(ctx, r.sess, r.layout)
			return err == nil && bridgeReached(s, version), err
		},
		do: func(ctx context.Context, r *Run) error {
			l := r.layout
			p := legacyBackup(l)
			if _, err := r.must(ctx, "test -f "+shQuote(p+"/data/wynd.db")+" && test -f "+shQuote(p+"/chain")+" && "+legacyIdentityGuard(l)+" && "+l.ComposeCommand()+"stop wynd", packageTimeout); err != nil {
				return failure()
			}
			registry := RegistryImage{Repo: DefaultRegistry}
			ref := registry.Ref(version)
			found, err := r.ok(ctx, "docker image inspect "+shQuote(ref)+" >/dev/null 2>&1")
			if err != nil {
				return err
			}
			if !found {
				if err := registry.Provide(ctx, r, ref); err != nil {
					return failure()
				}
			}
			name := shQuote(legacyContainer(l))
			mount, err := legacyMount(l)
			if err != nil {
				return failure()
			}
			command := "docker run -d --name " + name + " --network none --label " + shQuote("com.wynd.legacy.root="+l.Root()) + " --mount " + shQuote(mount) + " " + shQuote(ref)
			if _, err := r.must(ctx, command, packageTimeout); err != nil {
				return failure()
			}
			// A large database can take much longer to migrate than an ordinary
			// health check. An exited process is nevertheless an immediate failure.
			deadline := time.Now().Add(packageTimeout)
			r.note("ждём завершения обновления данных")
			for {
				ok, err := r.ok(ctx, "docker exec "+name+" wget -q -O /dev/null http://127.0.0.1:7676/health")
				if err != nil {
					return err
				}
				if ok {
					break
				}
				running, err := r.ok(ctx, "docker inspect -f '{{.State.Running}}' "+name+" | grep -qx true")
				if err != nil {
					return err
				}
				if !running || time.Now().After(deadline) {
					_, _ = r.sh(ctx, "docker logs --tail 20 "+name+" 2>&1 | grep -viE 'bootstrap URL|setup[_ ]token'", shortTimeout)
					_, _ = r.sh(ctx, stopLegacyContainer(l), shortTimeout)
					return failure()
				}
				if err := sleep(ctx, pollInterval); err != nil {
					return err
				}
			}
			if _, err := r.must(ctx, stopLegacyContainer(l), packageTimeout); err != nil {
				return failure()
			}
			s, err := readLegacySchema(ctx, r.sess, l)
			if err != nil || !bridgeReached(s, version) {
				return failure()
			}
			return nil
		},
	}
}

func finishLegacySteps(list []step) []step {
	i := len(list) - 1
	last := list[i]
	list[i].done = nil
	list[i].do = func(ctx context.Context, r *Run) error { return runStep(ctx, r, last) }
	list[i].verify = func(ctx context.Context, r *Run) error {
		p := legacyBackup(r.layout)
		_, err := r.must(ctx, "if [ -d "+shQuote(p)+" ]; then "+legacyIdentityGuard(r.layout)+"; d="+shQuote(p+"-")+"$(date +%Y%m%d-%H%M%S-%N); test ! -e \"$d\" && mv -T -- "+shQuote(p)+" \"$d\"; fi", shortTimeout)
		return err
	}
	return list
}

// restoreLegacyScript runs after stopping the ordinary compose services, and
// preserves the unsuccessful migrated data beside the original until the
// operator explicitly cleans the installation.
func restoreLegacyScript(l Layout) string {
	p := legacyBackup(l)
	return `if [ -d ` + shQuote(p) + ` ]; then
  ` + legacyIdentityGuard(l) + `
  ` + stopLegacyContainer(l) + `
  cd ` + l.ShellRoot() + ` || exit 34
  test -z "$(` + l.RunningFilter() + `)" || exit 34
  d=` + shQuote(p) + `
  test ! -L "$d" && test ! -L data && test -f "$d/chain" || exit 35
  if [ -f "$d/data/wynd.db" ]; then
    if [ -d data ]; then test ! -e "$d/failed-data" && mv -- data "$d/failed-data" || exit 36; fi
    mv -- "$d/data" data || exit 36
  else
    test -f data/wynd.db && test -d "$d/failed-data" || exit 36
  fi
  cp -a -- "$d/compose.yaml" compose.yaml || exit 37
  if [ -f "$d/Caddyfile" ]; then cp -a -- "$d/Caddyfile" Caddyfile || exit 37; fi
  mv -T -- "$d" "$d-restored-$(date +%Y%m%d-%H%M%S-%N)" || exit 38
fi
`
}
