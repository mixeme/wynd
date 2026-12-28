package workshop

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"regexp"
	"strconv"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/relver"
)

// Пульт сервера (план 45, срез 4; кадры 7а–7ж2): что стоит на сервере, где
// Wynd уже работает; запуск, остановка, перезапуск; обновление с копией
// данных на сервере и возвратом прежней версии, если новая не запустилась.
//
// Мастерская кладёт рядом с compose.yaml две пометки: .workshop-stopped —
// сайт остановлен ею (кнопкой или бэкапом «остановить и не запускать»), и
// .workshop-update — обновление начато и не закончено (кадр 7е).

const (
	stoppedMark = installDir + "/.workshop-stopped"
	updateMark  = installDir + "/.workshop-update"
	backupsDir  = installDir + "/backups"
	composePath = installDir + "/compose.yaml"
)

// ServerState — что Мастерская видит на сервере с Wynd (кадры 7а, 7а2, 7е).
type ServerState struct {
	Installed bool `json:"installed"`
	// Version — версия Wynd из строки образа в compose.yaml; Image — сама строка.
	Version string `json:"version,omitempty"`
	Image   string `json:"image,omitempty"`
	Domain  string `json:"domain,omitempty"`
	Running bool   `json:"running"`
	// Container — контейнер Wynd есть (запущен или остановлен). Нет — Wynd
	// убран с оставленными данными: это не пульт, а установка заново.
	Container bool `json:"container"`
	// StoppedAt — когда сайт остановила Мастерская; пусто — не она.
	StoppedAt string `json:"stopped_at,omitempty"`
	FreeBytes uint64 `json:"free_bytes"`
	// Update — обновление начато и не закончено (кадр 7е).
	Update *UpdateMark `json:"update,omitempty"`
	// Move — переезд с этого сервера начат и не закончен (кадр 9в2).
	Move *MoveMark `json:"move,omitempty"`
	// Root — каталог, в котором нашлась установка (план «другой каталог»);
	// пусто — установки нет.
	Root string `json:"root,omitempty"`
	// PushServer — адрес сервера уведомлений из push.yaml: так его знает сам
	// Wynd. Мастерская показывает его, даже когда push поставлен вне её.
	PushServer  string `json:"push_server,omitempty"`
	pushPresent bool
}

// UpdateMark — пометка начатого обновления.
type UpdateMark struct {
	From string `json:"from"`
	To   string `json:"to"`
	// Ref — образ новой версии, как его впишет compose.yaml.
	Ref string `json:"ref"`
	// Stopped — Мастерская остановила сайт (кадр 7е: «не работает» из-за неё).
	Stopped bool `json:"stopped"`
	// StartAfter — запустить новую версию; нет — только поставить (кадр 7б3).
	StartAfter bool   `json:"start_after"`
	Started    string `json:"started"`
	// Copied — копия перед обновлением сделана (кадр 7е говорит, что она на месте).
	Copied bool `json:"copied,omitempty"`
}

// ReadServerState смотрит, что стоит на сервере. Ничего не меняет.
func ReadServerState(ctx context.Context, sess *Session) (ServerState, error) {
	return ReadServerStateAt(ctx, sess, DefaultLayout())
}

// ReadServerStateAt — то же для известного размещения установки.
func ReadServerStateAt(ctx context.Context, sess *Session, l Layout) (ServerState, error) {
	res, err := sess.Exec(ctx, l.StateScript(), nil, shortTimeout)
	if err != nil {
		return ServerState{}, err
	}
	st := parseServerState(res.Output)
	if st.Installed {
		// Установка нашлась именно в этом каталоге: скрипт начинается с перехода
		// в него, и без compose.yaml он ответил бы '@none'.
		st.Root = l.Root()
	}
	return st, nil
}

func parseServerState(out string) ServerState {
	var st ServerState
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		key, val, _ := strings.Cut(line, " ")
		val = strings.TrimSpace(val)
		switch key {
		case "@none":
			return ServerState{}
		case "@image":
			st.Installed = true
			st.Image = val
			if i := strings.LastIndex(val, ":"); i >= 0 {
				st.Version = serverVersion(val[i+1:])
			}
		case "@url":
			st.Installed = true
			// Адрес назвал сервер, а уходит он в Caddyfile, compose и пробу с
			// этого компьютера: принимаем только нормализованное имя (C182).
			st.Domain = NormalizeDomain(strings.TrimSuffix(val, "/"))
		case "@running":
			st.Running = val != ""
		case "@container":
			st.Container = val != ""
		case "@stopped":
			st.StoppedAt = val
		case "@update":
			if val != "" {
				var m UpdateMark
				if json.Unmarshal([]byte(val), &m) == nil && serverVersion(m.To) != "" {
					m.From = serverVersion(m.From)
					st.Update = &m
				}
			}
		case "@move":
			if val != "" {
				var m MoveMark
				if json.Unmarshal([]byte(val), &m) == nil && net.ParseIP(m.To) != nil {
					st.Move = &m
				}
			}
		case "@free":
			st.FreeBytes, _ = freeBytes(val)
		case "@push":
			st.pushPresent = true
		case "@pushserver":
			// Значение берём из push.yaml как есть; кавычки YAML снимаем.
			st.PushServer = strings.Trim(strings.TrimSpace(val), `"'`)
		}
	}
	if !st.Installed {
		return ServerState{}
	}
	return st
}

// Действия кнопок страницы сервера (кадры 7а, 7а2, 7а3).
const (
	ServiceStart   = "start"
	ServiceStop    = "stop"
	ServiceRestart = "restart"
)

// ServiceAction запускает, останавливает или перезапускает Wynd. Caddy не
// трогается: остановленный сайт отвечает «сервер недоступен», а не пропадает
// с адреса (кадр 7а3).
func ServiceAction(ctx context.Context, sess *Session, action string) ([]LogEntry, error) {
	return ServiceActionAt(ctx, sess, DefaultLayout(), action)
}

// ServiceActionAt — то же для известного размещения установки.
func ServiceActionAt(ctx context.Context, sess *Session, l Layout, action string) ([]LogEntry, error) {
	composeCmd := l.ComposeCommand()
	stoppedMark := ShellPath(l.StoppedMark())
	r := &Run{sess: sess, layout: l, steps: []StepState{{ID: action}}, report: func() {}}
	var cmd string
	switch action {
	case ServiceStart:
		cmd = l.startWynd(" --quiet-pull") + " 2>&1 && rm -f " + stoppedMark
	case ServiceStop:
		cmd = composeCmd + "stop wynd 2>&1 && date -u +%Y-%m-%dT%H:%M:%SZ > " + stoppedMark
	case ServiceRestart:
		cmd = composeCmd + "restart wynd 2>&1"
	default:
		return nil, ErrInvalid
	}
	if _, err := r.must(ctx, cmd, packageTimeout); err != nil {
		return r.log, err
	}
	if action != ServiceStop {
		if err := waitHealthy(ctx, r); err != nil {
			return r.log, err
		}
	}
	return r.log, nil
}

var (
	schemaReleaseRe = regexp.MustCompile(`сначала Wynd ([0-9]+\.[0-9]+\.[0-9]+)`)
	schemaChainRe   = regexp.MustCompile(`обновите её цепочкой Wynd ([0-9]+\.[0-9]+\.[0-9]+) \(до схемы [0-9]+\) → Wynd ([0-9]+\.[0-9]+\.[0-9]+) \(свёртка\)`)
)

// schemaHealthFailure объясняет отказ store при запуске несовместимой базы.
// Выпуски в совете берём из журнала сервера, включая оба моста прежней схемы.
func schemaHealthFailure(output string) *StepError {
	if !strings.Contains(output, "схема БД версии") {
		return nil
	}
	if m := schemaChainRe.FindStringSubmatch(output); m != nil {
		return &StepError{
			Message: "Данные Wynd из старой версии",
			Advice:  "Сначала запустите на этой базе Wynd " + m[1] + ", затем Wynd " + m[2] + ". После этого повторите установку. Данные не тронуты.",
		}
	}
	if m := schemaReleaseRe.FindStringSubmatch(output); m != nil {
		return &StepError{
			Message: "Данные Wynd из старой версии",
			Advice: "Данные на сервере от старой версии Wynd: эта версия их не обновляет. " +
				"Сначала запустите на этой базе Wynd " + m[1] + " — он доведёт схему, затем повторите установку. Данные не тронуты.",
		}
	}
	return nil
}

// waitHealthy ждёт, пока Wynd ответит.
func waitHealthy(ctx context.Context, r *Run) error {
	return waitHealthyWithAdvice(ctx, r, "В «подробностях» видно, что пишет сам Wynd.")
}

func waitHealthyWithAdvice(ctx context.Context, r *Run, advice string) error {
	compose := r.layout.ComposeCommand()
	healthy := compose + `ps -q wynd | xargs -r docker inspect -f '{{.State.Health.Status}}' | grep -qx healthy`
	deadline := time.Now().Add(healthWait)
	for {
		up, err := r.ok(ctx, healthy)
		if err != nil {
			return err
		}
		if up {
			return nil
		}
		if time.Now().After(deadline) {
			res, _ := r.sh(ctx, compose+"ps; "+compose+"logs --no-color --tail 20 wynd 2>&1 | grep -v 'bootstrap URL'", shortTimeout)
			if failure := schemaHealthFailure(res.Output); failure != nil {
				return failure
			}
			return &StepError{
				Message: "Wynd запустился, но не отвечает",
				Advice:  advice,
			}
		}
		if err := sleep(ctx, pollInterval); err != nil {
			return err
		}
	}
}

// imageLineRe — строка образа Wynd в compose.yaml. Мастерская меняет в файле
// только её (решено: остальное в файле — правки человека, кадр 7ж).
var imageLineRe = regexp.MustCompile(`(?m)^([ \t]*image:[ \t]*)(\S*wynd:\S*)[ \t]*$`)

// SetImage меняет в compose.yaml образ Wynd на ref. ok=false — строки нет
// или она не одна: файл правили вручную, трогать его нельзя.
func SetImage(compose, ref string) (string, bool) {
	m := imageLineRe.FindAllStringSubmatchIndex(compose, -1)
	if len(m) != 1 {
		return compose, false
	}
	// ref собирается вручную, не шаблоном замены: знаки $ в нём — буквы.
	at := m[0]
	return compose[:at[2]] + compose[at[2]:at[4]] + ref + compose[at[5]:], true
}

// serverVersion — версия Wynd, прочитанная на сервере: строка образа,
// ответ /api/v1/instance, пометка обновления. Сервер — недоверенный источник:
// при переезде из этой строки собираются команды на другом сервере, поэтому
// всё, что не является X.Y.Z, — «версия неизвестна» (аудит 2026-11-29).
func serverVersion(raw string) string {
	raw = strings.TrimSpace(raw)
	if _, ok := relver.Number(raw); !ok {
		return ""
	}
	return raw
}

// unknownVersion — тег образа для версии, которую сервер назвал не X.Y.Z.
const unknownVersion = "unknown"

// UpdateSpec — обновление Wynd на сервере (кадры 7б, 7б3, 7б4).
type UpdateSpec struct {
	From, To string
	Domain   string
	Image    ImageSource
	// Running — сайт работал до обновления.
	Running bool
	// StopForCopy — остановить сайт на время копии (галочка 7б); без неё копия
	// снимается с работающего сайта (`wynd backup -no-blobs`).
	StopForCopy bool
	// StartAfter — запустить новую версию (7б3: «Оставить сайт остановленным» — нет).
	StartAfter bool
	Probe      func(ctx context.Context, url string) (string, error)
	// Root — каталог установки; пусто — /opt/wynd (план «другой каталог»).
	Root string
}

// LiveCopyFrom — с какой версии Wynd умеет копию без файлов на работающем
// сайте (`wynd backup -no-blobs`).
var LiveCopyFrom = [3]int{0, 43, 2}

// CanCopyLive — умеет ли Wynd этой версии копию без остановки.
func CanCopyLive(version string) bool {
	n, ok := relver.Number(version)
	return ok && !relver.Less(n, LiveCopyFrom)
}

// backupFor — папка копии версии в размещении установки.
func backupFor(l Layout, version string) string { return l.Backups() + "/" + version }

// updateSteps — шаги обновления; пометка начатого обновления кладётся до
// первого изменения сайта и убирается последним шагом.
func updateSteps(spec UpdateSpec) []step {
	ref := spec.Image.Ref(spec.To)
	mark := UpdateMark{From: spec.From, To: spec.To, Ref: ref, StartAfter: spec.StartAfter,
		Stopped: spec.Running && spec.StartAfter, Started: time.Now().UTC().Format(time.RFC3339)}
	markJSON, _ := json.Marshal(mark)
	img := imageStep(Spec{Version: spec.To, Image: spec.Image})
	img.title = "Wynd " + spec.To
	list := []step{img}
	stopNow := spec.Running && spec.StopForCopy
	if stopNow {
		list = append(list, stopStep(markJSON))
	}
	list = append(list, copyStep(spec, markJSON, stopNow || !spec.Running, !stopNow))
	if spec.Running && !spec.StopForCopy {
		list = append(list, stopStep(nil))
	}
	return append(list, startNewStep(spec, ref), checkStep(spec))
}

func stopStep(mark []byte) step {
	return step{
		id:    "stop",
		title: "Остановка Wynd",
		do: func(ctx context.Context, r *Run) error {
			if mark != nil {
				if err := r.put(ctx, r.layout.UpdateMark(), string(mark)+"\n"); err != nil {
					return err
				}
			}
			_, err := r.must(ctx, r.layout.ComposeCommand()+"stop wynd 2>&1", shortTimeout)
			return err
		},
	}
}

// copyStep — копия данных перед обновлением (кадр 7б): база, настройки и
// ключи — копией, фото и видео — жёсткими ссылками на те же файлы: места не
// занимают и остаются, даже если новая версия удалит файл.
func copyStep(spec UpdateSpec, mark []byte, stopped, writeMark bool) step {
	return step{
		id:    "copy",
		title: "Копия данных",
		// Новая версия уже вписана в compose.yaml — она могла запускаться и
		// поменять базу: повтор не перезаписывает ею копию прежней версии.
		done: func(ctx context.Context, r *Run) (bool, error) {
			st, err := ReadServerStateAt(ctx, r.sess, r.layout)
			if err != nil {
				return false, err
			}
			return newPlaced(st, spec.From), nil
		},
		do: func(ctx context.Context, r *Run) error {
			l := r.layout
			dir := backupFor(l, spec.From)
			var db string
			if stopped {
				// Wynd стоит — база не меняется, файлы копируются как есть.
				db = `mkdir -p "$d.new" && cp -a data/wynd.db "$d.new/" && for f in wynd.db-wal wynd.db-shm config.json; do if [ -e data/$f ]; then cp -a data/$f "$d.new/"; fi; done && if [ -d data/keys ]; then cp -a data/keys "$d.new/"; fi`
			} else {
				// Wynd работает — снимок базы им самим, без файлов.
				db = `rm -rf data/.workshop-copy && ` + l.ComposeCommand() + `exec -T wynd wynd backup -no-blobs /data/.workshop-copy </dev/null && mv data/.workshop-copy "$d.new"`
			}
			script := `set -e
cd ` + l.ShellRoot() + `
d=` + shQuote(dir) + `
mkdir -p ` + ShellPath(l.Backups()) + `
rm -rf "$d.new"
` + db + `
cp -al data/blobs "$d.new/blobs"
cp -a compose.yaml "$d.new/"
if [ -e Caddyfile ]; then cp -a Caddyfile "$d.new/"; fi
rm -rf "$d"
mv "$d.new" "$d"`
			if writeMark {
				if err := r.put(ctx, l.UpdateMark(), string(mark)+"\n"); err != nil {
					return err
				}
			}
			need, err := r.must(ctx, "du -sk "+ShellPath(l.Data())+"/wynd.db* | awk '{s+=$1} END {print s}'; df -Pk "+l.ShellRoot()+" | tail -n 1", shortTimeout)
			if err != nil {
				return err
			}
			lines := strings.Split(strings.TrimSpace(need), "\n")
			if len(lines) == 2 {
				kb, _ := strconv.ParseUint(strings.TrimSpace(lines[0]), 10, 64)
				if free, ok := freeBytes(lines[1]); ok && free < kb<<10+64<<20 {
					return &StepError{
						Message: "На сервере мало места для копии",
						Advice:  "Копии нужно " + formatGB(kb<<10) + ", свободно " + formatGB(free) + ". Освободите место на сервере и нажмите «Повторить».",
					}
				}
			}
			if _, err = r.must(ctx, script, imageTimeout); err != nil {
				return err
			}
			var m UpdateMark
			if json.Unmarshal(mark, &m) != nil {
				return nil
			}
			m.Copied = true
			copied, _ := json.Marshal(m)
			return r.put(ctx, r.layout.UpdateMark(), string(copied)+"\n")
		},
	}
}

// newPlaced — в compose.yaml уже не прежняя версия: шаг «Запуск» её вписал.
// До этого новая версия не запускалась и данных не трогала.
func newPlaced(st ServerState, from string) bool {
	return st.Version != "" && st.Version != from
}

// startNewStep вписывает новую версию в compose.yaml (только строку образа,
// кадр 7ж) и запускает её; «оставить остановленным» (7б3) — только ставит
// контейнер, не запуская.
func startNewStep(spec UpdateSpec, ref string) step {
	title := "Запуск " + spec.To
	if !spec.StartAfter {
		title = "Wynd " + spec.To + " — не запуская"
	}
	return step{
		id:    "start",
		title: title,
		do: func(ctx context.Context, r *Run) error {
			// Пометка идентичности корня: у установок до 16.11 её не было.
			if _, err := r.must(ctx, "[ -f "+ShellPath(r.layout.InstallIdentity())+" ] || stat -c '%d %i' "+ShellPath(r.layout.Root())+" > "+ShellPath(r.layout.InstallIdentity()), shortTimeout); err != nil {
				return err
			}
			composePath := r.layout.Compose()
			cur, err := r.must(ctx, "cat "+ShellPath(composePath), shortTimeout)
			if err != nil {
				return err
			}
			next, ok := SetImage(cur, ref)
			if !ok {
				return &StepError{
					Message: "В " + composePath + " нет строки с версией Wynd",
					Advice:  "Файл меняли вручную. Поставьте у сервиса wynd строку «image: " + ref + "» и нажмите «Повторить».",
				}
			}
			if next != cur {
				if err := r.put(ctx, composePath, next); err != nil {
					return err
				}
			}
			if !spec.StartAfter {
				_, err := r.must(ctx, r.layout.ComposeCommand()+"up -d --no-start wynd 2>&1", shortTimeout)
				return err
			}
			_, err = r.must(ctx, r.layout.ComposeCommand()+"up -d wynd 2>&1 && rm -f "+ShellPath(r.layout.StoppedMark()), packageTimeout)
			return err
		},
		verify: func(ctx context.Context, r *Run) error {
			if !spec.StartAfter {
				return nil
			}
			if err := waitHealthy(ctx, r); err != nil {
				return &StepError{
					Message: "Wynd " + spec.To + " не запустился",
					Advice:  "Сайт сейчас не открывается. Данные целы: копия, сделанная перед обновлением, на месте.",
				}
			}
			return nil
		},
	}
}

// checkStep — сайт открывается новой версией; пометка начатого обновления
// снимается только после этого.
func checkStep(spec UpdateSpec) step {
	return step{
		id:    "check",
		title: "Проверка",
		do: func(ctx context.Context, r *Run) error {
			if spec.StartAfter && spec.Probe != nil && spec.Domain != "" {
				body, err := spec.Probe(ctx, "https://"+spec.Domain+"/api/v1/instance")
				if err != nil || !strings.Contains(body, `"version":"`+spec.To+`"`) {
					return &StepError{
						Message: "Сайт " + spec.Domain + " не открывается с новой версией",
						Advice:  "Wynd " + spec.To + " запущен, но сайт отвечает не им. Данные целы: копия перед обновлением на месте.",
					}
				}
			}
			_, err := r.must(ctx, "rm -f "+ShellPath(r.layout.UpdateMark()), shortTimeout)
			return err
		},
	}
}

// Update обновляет Wynd. Повтор после отказа — с начала: сделанные шаги
// проходят быстро (образ уже есть, копия перезаписывается).
func Update(ctx context.Context, sess *Session, spec UpdateSpec, report func(Progress)) Progress {
	return runSteps(ctx, sess, Spec{Domain: spec.Domain, Version: spec.To, Image: spec.Image, Root: spec.Root}, updateSteps(spec), report,
		func(_ *Run, p *Progress) { p.Site = "https://" + spec.Domain })
}

// UpdateTitles — шаги обновления для окна до начала.
func UpdateTitles(spec UpdateSpec) []StepState { return titles(updateSteps(spec)) }

// ReturnPrevious возвращает прежнюю версию с данными из копии (кадры 7д, 7е):
// compose.yaml и база — из копии, удалённые новой версией файлы — ссылками
// обратно. start — запускать ли (сайт работал до обновления). Новая версия
// ещё не вписана в compose.yaml — данные она не трогала, и копия не нужна:
// в папке копии может лежать прошлая, старше живой базы.
func ReturnPrevious(ctx context.Context, sess *Session, from string, start bool) ([]LogEntry, error) {
	return ReturnPreviousAt(ctx, sess, DefaultLayout(), from, start)
}

// ReturnPreviousAt — то же для известного размещения установки.
func ReturnPreviousAt(ctx context.Context, sess *Session, l Layout, from string, start bool) ([]LogEntry, error) {
	r := &Run{sess: sess, layout: l, steps: []StepState{{ID: "return"}}, report: func() {}}
	st, err := ReadServerStateAt(ctx, sess, l)
	if err != nil {
		return nil, err
	}
	if !newPlaced(st, from) {
		if start {
			if _, err := r.must(ctx, l.ComposeCommand()+"up -d wynd 2>&1", packageTimeout); err != nil {
				return r.log, err
			}
			if err := waitHealthy(ctx, r); err != nil {
				return r.log, err
			}
		}
		_, err := r.must(ctx, "rm -f "+ShellPath(l.UpdateMark()), shortTimeout)
		return r.log, err
	}
	d := backupFor(l, from)
	script := `set -e
cd ` + l.ShellRoot() + `
d=` + d + `
test -f "$d/wynd.db"
docker compose stop wynd 2>&1 || true
cp -a "$d/compose.yaml" compose.yaml
if [ -e "$d/Caddyfile" ]; then cp -a "$d/Caddyfile" Caddyfile; fi
rm -f data/wynd.db-wal data/wynd.db-shm
cp -a "$d/wynd.db" data/wynd.db
for f in wynd.db-wal wynd.db-shm config.json; do if [ -e "$d/$f" ]; then cp -a "$d/$f" data/; fi; done
if [ -d "$d/keys" ]; then rm -rf data/keys && cp -a "$d/keys" data/keys; fi
cp -aln "$d/blobs/." data/blobs/`
	if _, err := r.must(ctx, script, imageTimeout); err != nil {
		return r.log, err
	}
	if start {
		if _, err := r.must(ctx, l.ComposeCommand()+"up -d wynd 2>&1", packageTimeout); err != nil {
			return r.log, err
		}
		if err := waitHealthy(ctx, r); err != nil {
			return r.log, err
		}
	}
	_, err = r.must(ctx, "rm -f "+ShellPath(l.UpdateMark()), shortTimeout)
	return r.log, err
}

// CopySize — сколько займёт копия перед обновлением: база (фото и видео —
// ссылками, места не занимают). Для плана 7б и отказа 7б2.
func CopySize(ctx context.Context, sess *Session) (uint64, error) {
	return CopySizeAt(ctx, sess, DefaultLayout())
}

// CopySizeAt — то же для известного размещения установки.
func CopySizeAt(ctx context.Context, sess *Session, l Layout) (uint64, error) {
	res, err := sess.Exec(ctx, "du -sk "+ShellPath(l.Data())+"/wynd.db* 2>/dev/null | awk '{s+=$1} END {print s+0}'", nil, shortTimeout)
	if err != nil {
		return 0, err
	}
	kb, err := strconv.ParseUint(strings.TrimSpace(res.Output), 10, 64)
	if err != nil {
		return 0, fmt.Errorf("copy size: %q", res.Output)
	}
	return kb << 10, nil
}

// CertbotDeleteAt убирает сертификат Let's Encrypt (кнопка «Убрать сертификат»
// у находки certstale): certbot delete стирает сертификат вместе с конфигом
// продления — напоминания certbot перестают падать. certbotWait — как при
// выпуске: два certbot разом не дружат.
func CertbotDeleteAt(ctx context.Context, sess *Session, domain string) ([]LogEntry, error) {
	if !validCertDomain(domain) {
		return nil, &StepError{Message: "Имя домена написано не так", Advice: "Обновите осмотр кнопкой «Проверить снова» и попробуйте ещё раз."}
	}
	script := certbotWait + `cb delete --non-interactive --cert-name ` + shQuote(domain) + ` 2>&1`
	r := &Run{sess: sess, steps: []StepState{{ID: "cert"}}, report: func() {}}
	r.begin("certbot delete --cert-name " + domain)
	res, err := sess.Exec(ctx, script, nil, shortTimeout)
	r.record("certbot delete --cert-name "+domain, res.Output)
	if err != nil {
		return r.log, err
	}
	if res.Code != 0 {
		return r.log, &StepError{Message: "Не получилось убрать сертификат", Advice: "Что ответил certbot — в «подробностях»."}
	}
	return r.log, nil
}

// validCertDomain — домен из находки осмотра: только латиница, цифры, точки
// и дефисы; дальше он уходит в команду shQuote-ом, но лишние знаки отсекаем
// сразу.
func validCertDomain(domain string) bool {
	if domain == "" || len(domain) > 253 {
		return false
	}
	for _, r := range domain {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '.', r == '-':
		default:
			return false
		}
	}
	return true
}
