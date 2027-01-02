package workshop

import (
	"context"
	"encoding/json"
	"errors"
	"path"
	"regexp"
	"strings"
	"time"
)

// Переезд на другой сервер (план 45, кадры 9а–9г). Адрес сайта прежний —
// у людей в телефонах сохранён он. Папка установки переносится целиком, с
// сертификатом: новому серверу не нужен новый сертификат. Данные идут
// напрямую со старого сервера на новый: новый сервер на время переноса
// получает ключ, которым старый отдаёт ему только архив папки Wynd, и после
// переноса ключ убирается с обоих. Единственный шаг человека — поменять у
// регистратора запись A адреса сайта.
//
// Wynd на старом стоит не со своим Caddy (за чужим веб-сервером, поставлен
// не Мастерской) — переезжают только данные и адрес, а на новом сервере
// обычная установка Мастерской со своим Caddy и новым сертификатом: чужой
// сертификат получала не Мастерская, и не ей решать его судьбу (владелец,
// 2026-10-25; кадр 9б2).

const (
	moveMark     = installDir + "/.workshop-move"
	moveKey      = "/root/.wynd-move"
	moveKnown    = "/root/.wynd-move-known"
	moveKeyLabel = "wynd-move"
)

// moveTarAt — что отдаёт старый сервер: папка Wynd без копий и временного.
// Папка уезжает со своим именем, поэтому новый каталог должен называться так
// же — иначе её пришлось бы переименовывать на лету.
func moveTarAt(l Layout) string {
	base := path.Base(l.Root())
	return `tar -C ` + ShellPath(path.Dir(l.Root())) + ` --exclude=` + base + `/backups --exclude=` + base +
		`/src --exclude=` + base + `/data/backups --exclude=` + shQuote(base+"/data/.workshop-*") +
		` --exclude=` + shQuote(base+"/.workshop-*") + ` -cf - ` + base
}

// dataTarAt — то же для переезда одних данных (9б2): папка данных без копий.
func dataTarAt(l Layout) string {
	return `tar -C ` + ShellPath(l.Root()) + ` --exclude=data/backups --exclude=` + shQuote("data/.workshop-*") + ` -cf - data`
}

// MoveSpec — переезд.
type MoveSpec struct {
	Domain  string
	Version string
	Image   ImageSource
	// OldIP — адрес старого сервера, по которому новый его достанет; NewIP —
	// адрес нового: на него должна указать запись A.
	OldIP, NewIP string
	// RemoveOld — убрать Wynd со старого после переезда (9б); нет — оставить остановленным.
	RemoveOld bool
	// DataOnly — на старом Wynd не со своим Caddy: везём одни данные, на
	// новом — обычная установка со своим Caddy (9б2).
	DataOnly bool
	// Resolve — куда сейчас указывает адрес сайта (адреса A). Пусто — узнать
	// не удалось: у адреса при переезде запись A есть всегда (старый сервер).
	Resolve func(ctx context.Context, domain string) []string
	// CheckNow — «Проверить сейчас» на 9в.
	CheckNow <-chan struct{}
	Probe    func(ctx context.Context, url string) (string, error)
	// Foreign — старый Wynd стоит не на месте Мастерской (кадр 7з): как его
	// остановить и запустить, где его данные и пометка переезда.
	Foreign *ForeignWynd
	// Root — каталог установки на старом сервере (план «другой каталог»);
	// пусто — /opt/wynd.
	Root string
	// PushDomain — сервер уведомлений старого сервера, если был. Переносится
	// вместе с push.yaml/ntfy.yml; WYND_PUSH_SERVER в compose — новый адрес.
	PushDomain string
	// PushCache — срок хранения сообщений пуша старого сервера.
	PushCache string
	// NewRoot — каталог на новом сервере; пусто — как на старом. Переезд
	// папки целиком переносит её вместе с именем, поэтому имя каталога должно
	// совпадать: /opt/wynd → /srv/wynd можно, /opt/wynd → /srv/wynd2 нет.
	// Для переезда одних данных имя не важно.
	NewRoot string
	// Resume — переезд продолжается (кадр 9в2): пометка со старого сервера.
	// Перенесённое второй раз не переносится — на новом могли уже писать.
	Resume *MoveMark
}

// newRoot — каталог на новом сервере: пустой значит как на старом.
func (s MoveSpec) newRoot() string {
	if s.NewRoot != "" {
		return s.NewRoot
	}
	return s.Root
}

// MoveMark — пометка начатого переезда на старом сервере. Кладёт её шаг
// «Сайт на старом остановлен», убирают «Готово» и «Отменить переезд»; пока
// она лежит, пульт старого сервера показывает незаконченный переезд (9в2).
type MoveMark struct {
	To      string `json:"to"`
	Started string `json:"started"`
	// RemoveOld — выбор на 9б: убрать Wynd со старого после переезда.
	RemoveOld bool `json:"remove_old,omitempty"`
	// Transferred — данные на новом; Launched — Wynd на новом запущен: после
	// этого отменять переезд нельзя — на новом могли уже писать.
	Transferred bool `json:"transferred,omitempty"`
	Launched    bool `json:"launched,omitempty"`
	// PreCopied — предкопия до остановки сайта завершена (только переезд
	// установки Мастерской); пишется шагом «Сайт на старом остановлен», чтобы
	// «Повторить» не начинал предкопию заново.
	PreCopied bool `json:"pre_copied,omitempty"`
}

// markCmd записывает пометку переезда на старом сервере.
func markCmd(l Layout, m MoveMark) string { return markCmdAt(l.MoveMark(), m) }

// transferKeyLine экранирует кавычки для authorized_keys. OpenSSH снимает
// только \"; прочие обратные косые черты сохраняются (misc.c, opt_dequote).
// Срок ключа — сутки: если окно закрыли посреди переезда, запись на старом
// сервере перестанет действовать сама (C185).
func transferKeyLine(command, pub string) string {
	command = strings.ReplaceAll(command, `"`, `\"`)
	expiry := time.Now().UTC().Add(24 * time.Hour).Format("20060102150405")
	return `restrict,expiry-time="` + expiry + `",command="` + command + `" ` + pub
}

// movePublicKey — ключ для переноса, как его назвал новый сервер: одна
// строка «ssh-ed25519 <ключ>» с необязательным комментарием. Строка для
// authorized_keys СТАРОГО сервера собирается из него: перевод строки дал бы
// вторую, не ограниченную запись (аудит 2026-11-29). Комментарий сервера
// отбрасывается — Мастерская ставит свой, и по нему же ключ потом убирается.
var movePublicKeyRe = regexp.MustCompile(`^(ssh-ed25519 [A-Za-z0-9+/=]{40,80})( +[^\s"]{1,128})?$`)

func movePublicKey(raw string) (string, bool) {
	m := movePublicKeyRe.FindStringSubmatch(strings.TrimSpace(raw))
	if m == nil {
		return "", false
	}
	return m[1], true
}

// hostKeyRe — открытый ключ хоста: тип и base64, как их пишет ssh-keygen.
var hostKeyRe = regexp.MustCompile(`^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa) [A-Za-z0-9+/=]{40,1000}$`)

func markCmdAt(path string, m MoveMark) string {
	b, _ := json.Marshal(m)
	return "printf '%s\\n' " + shQuote(string(b)) + " > " + shQuote(path)
}

// oldControl — как на старом сервере остановить и запустить Wynd и где
// пометка переезда: у установки Мастерской — docker compose в /opt/wynd.
func oldControl(f *ForeignWynd, l Layout) (stop, start, mark string) {
	if f != nil {
		return f.stop, f.start, f.markPath()
	}
	return l.ComposeCommand() + "stop wynd 2>&1", l.startWynd("") + " 2>&1", l.MoveMark()
}

// dnsWait — как часто сами проверяем адрес на 9в.
var dnsWait = time.Minute

// onOld выполняет команду на старом сервере и кладёт её в общий журнал.
func onOld(ctx context.Context, r *Run, old *Session, command string, timeout time.Duration) (string, error) {
	res, err := old.Exec(ctx, command, nil, timeout)
	r.record("старый сервер: "+command, res.Output)
	if err != nil {
		return res.Output, err
	}
	if res.Code != 0 {
		return res.Output, &commandError{command: command, output: res.Output, code: res.Code}
	}
	return res.Output, nil
}

func moveSteps(old *Session, spec MoveSpec) []step {
	image := imageStep(Spec{Version: spec.Version, Image: spec.Image})
	docker := dockerStep()
	mark := &MoveMark{To: spec.NewIP, Started: time.Now().UTC().Format(time.RFC3339), RemoveOld: spec.RemoveOld}
	if spec.Resume != nil {
		resumed := *spec.Resume
		resumed.RemoveOld = spec.RemoveOld
		mark = &resumed
	}
	oldLayout, err := layoutOf(Spec{Root: spec.Root})
	if err != nil {
		return []step{rootStep(err)}
	}
	layout, err := layoutOf(Spec{Root: spec.newRoot()})
	if err != nil {
		return []step{rootStep(err)}
	}
	if !spec.DataOnly && path.Base(oldLayout.Root()) != path.Base(layout.Root()) {
		return []step{rootStep(errors.New("Папка переезжает со своим именем: каталог на новом сервере должен называться так же — " + path.Base(oldLayout.Root()) + ". Для другого имени переносите одни данные."))}
	}
	install := "Wynd " + spec.Version + " на новом сервере"
	sendTar, moved := moveTarAt(oldLayout), "Папка Wynd перенесена"
	if spec.DataOnly {
		install = "Wynd " + spec.Version + " и Caddy на новом сервере"
		sendTar, moved = dataTarAt(oldLayout), "Данные Wynd перенесены"
	}
	if spec.Foreign != nil {
		sendTar = spec.Foreign.sendTar()
	}
	stopOld, _, markAt := oldControl(spec.Foreign, oldLayout)
	files := filesStep(Spec{Domain: spec.Domain, Version: spec.Version, Image: spec.Image, Root: spec.newRoot(), PushDomain: spec.PushDomain, PushCache: spec.PushCache})
	stopStep := step{
		id: "stop", title: "Сайт на старом остановлен",
		do: func(ctx context.Context, r *Run) error {
			_, err := onOld(ctx, r, old, markCmdAt(markAt, *mark)+" && "+stopOld, shortTimeout)
			return err
		},
	}
	transferStep := step{
		id: "transfer", title: moved,
		do: func(ctx context.Context, r *Run) error {
			if mark.Transferred {
				r.note("перенесено раньше")
				return nil
			}
			out, err := r.must(ctx, "test -f "+moveKey+" || ssh-keygen -q -t ed25519 -N '' -C "+moveKeyLabel+" -f "+moveKey+"; cat "+moveKey+".pub", shortTimeout)
			if err != nil {
				return err
			}
			pub, ok := movePublicKey(out)
			if !ok {
				return &StepError{Message: "Новый сервер не назвал ключ для переноса", Advice: "Нажмите «Повторить»."}
			}
			hostKey, err := onOld(ctx, r, old, "cat /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null || cat /etc/ssh/ssh_host_ecdsa_key.pub", shortTimeout)
			if err != nil {
				return err
			}
			fields := strings.Fields(hostKey)
			if len(fields) < 2 || !hostKeyRe.MatchString(fields[0]+" "+fields[1]) {
				return &StepError{Message: "Старый сервер не назвал свой ключ", Advice: "Нажмите «Повторить»."}
			}
			// Старый отдаёт по этому ключу только архив папки Wynd.
			line := transferKeyLine(sendTar, pub) + " " + moveKeyLabel
			if _, err := onOld(ctx, r, old, "umask 077; mkdir -p /root/.ssh && grep -qF "+shQuote(pub)+" /root/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' "+shQuote(line)+" >> /root/.ssh/authorized_keys", shortTimeout); err != nil {
				return err
			}
			known := spec.OldIP + " " + fields[0] + " " + fields[1]
			// Архив старого сервера — недоверенный: он принимается в
			// промежуточный каталог, проверяется и только потом встаёт на
			// место (moveStage; аудит 2026-11-29).
			stage := moveStage{root: layout.Root(), oldIP: spec.OldIP, dataOnly: spec.DataOnly}
			_, pullErr := r.must(ctx, stage.pullCmd(known), imageTimeout)
			var placed string
			if pullErr == nil {
				var placeErr error
				placed, placeErr = r.must(ctx, stage.placeCmd(), imageTimeout)
				pullErr = placeErr
			}
			if pullErr == nil && spec.Image != nil {
				// Данные приехали со своим uid/gid; контейнер запускается
				// от пользователя образа. Находка переезда 2026-12-17:
				// без выравнивания контейнер падал на /data/keys.
				_, pullErr = r.must(ctx, dataOwnerCmd(spec.Image.Ref(spec.Version), layout.Data()), imageTimeout)
			}
			// Ключ — с обоих серверов, даже если перенос не вышел.
			_, _ = onOld(ctx, r, old, "sed -i '/ "+moveKeyLabel+"$/d' /root/.ssh/authorized_keys", shortTimeout)
			_, _ = r.sh(ctx, "rm -f "+moveKey+" "+moveKey+".pub "+moveKnown, shortTimeout)
			if pullErr != nil {
				if message, advice, ok := stageFailure(placed); ok {
					return &StepError{Message: message, Advice: advice}
				}
				return pullErr
			}
			mark.Transferred = true
			_, err = onOld(ctx, r, old, markCmdAt(markAt, *mark), shortTimeout)
			return err
		},
		explain: func(_ error, output string) *StepError {
			if containsAny(output, "Connection timed out", "Connection refused", "No route to host", "Could not resolve") {
				return &StepError{
					Message: "Новый сервер не достучался до старого",
					Advice:  "Серверы друг друга не видят: старый принимает подключения не от всех. Разрешите на старом вход по SSH с адреса " + spec.NewIP + " и нажмите «Повторить».",
				}
			}
			return &StepError{Message: "Папку перенести не получилось", Advice: "Нажмите «Повторить». Что ответили серверы — в «подробностях»."}
		},
	}
	oldStep := step{
		id: "old", title: "Старый сервер",
		do: func(ctx context.Context, r *Run) error {
			if spec.Foreign != nil {
				// Чужую установку не убираем и не помечаем (кадр 7з): только снимаем пометку.
				_, err := onOld(ctx, r, old, "rm -f "+shQuote(markAt), shortTimeout)
				return err
			}
			if spec.RemoveOld {
				// Сертификат не отзываем: он переехал и работает на новом —
				// или он чужой (9б2), и его судьба не наша. Файл сайта
				// чужого веб-сервера тоже не наш: остаётся.
				_, err := onOld(ctx, r, old, oldLayout.ComposeCommand()+"down 2>&1; rm -rf "+ShellPath(oldLayout.Root()), packageTimeout)
				return err
			}
			_, err := onOld(ctx, r, old, "rm -f "+ShellPath(oldLayout.MoveMark())+" && date -u +%Y-%m-%dT%H:%M:%SZ > "+ShellPath(oldLayout.StoppedMark()), shortTimeout)
			return err
		},
	}
	startStep := step{
		id: "start", title: "Wynd на новом сервере запущен",
		do: func(ctx context.Context, r *Run) error {
			if _, err := r.must(ctx, r.layout.ComposeCommand()+"up -d --quiet-pull 2>&1", packageTimeout); err != nil {
				return err
			}
			if err := waitHealthy(ctx, r); err != nil {
				return err
			}
			mark.Launched = true
			if _, err := onOld(ctx, r, old, markCmdAt(markAt, *mark), shortTimeout); err != nil {
				return err
			}
			if spec.Probe == nil {
				return nil
			}
			r.note("проверяем сайт")
			deadline := time.Now().Add(certWait)
			for {
				body, err := spec.Probe(ctx, "https://"+spec.Domain+"/api/v1/instance")
				if err == nil && strings.Contains(body, `"version":"`+spec.Version+`"`) {
					return nil
				}
				if time.Now().After(deadline) {
					return &StepError{
						Message: "Сайт " + spec.Domain + " не открывается с нового сервера",
						Advice:  "Wynd на новом сервере запущен. Возможно, адрес ещё не везде сменился — подождите и нажмите «Повторить».",
					}
				}
				if err := sleep(ctx, pollInterval); err != nil {
					return err
				}
			}
		},
	}

	// Чужую непустую папку на новом не заливаем архивом: проверка та же,
	// что у установки (C185).
	list := []step{placeStep(Spec{}), {
		id: "install", title: install,
		do: func(ctx context.Context, r *Run) error {
			if err := runStep(ctx, r, docker); err != nil {
				return err
			}
			if err := runStep(ctx, r, image); err != nil {
				return err
			}
			if !spec.DataOnly {
				return nil
			}
			// Своя установка, как обычная: compose.yaml и Caddyfile
			// Мастерской, папки данных и Caddy; данные приедут следом.
			return runStep(ctx, r, files)
		},
	}}

	if spec.Foreign == nil {
		// Предкопия при работающем сайте, затем короткий синк после остановки.
		stopStep.do = func(ctx context.Context, r *Run) error {
			_, err := onOld(ctx, r, old, markCmdAt(markAt, *mark)+" && "+stopOld+" && touch "+ShellPath(moveDeltaFlag), shortTimeout)
			return err
		}
		transferStep.do = func(ctx context.Context, r *Run) error {
			if mark.Transferred {
				r.note("перенесено раньше")
				return nil
			}
			return presyncTransfer(ctx, r, old, spec, oldLayout, layout, mark, markAt)
		}
		transferStep.explain = presyncTransferExplain(spec)
		oldClean := oldStep.do
		oldStep.do = func(ctx context.Context, r *Run) error {
			_, _ = onOld(ctx, r, old, "rm -f"+presyncOldFiles(true), shortTimeout)
			return oldClean(ctx, r)
		}
		list = append(list, presyncPrecopyStep(old, oldLayout, layout, spec, mark))
	}
	list = append(list, stopStep, transferStep, dnsStep(spec), startStep, oldStep)
	return list
}

// dnsStep ждёт, пока адрес сайта укажет на новый сервер (9в).
func dnsStep(spec MoveSpec) step {
	return step{
		id: "dns", title: "Ждём новый адрес",
		do: func(ctx context.Context, r *Run) error {
			for {
				addrs := spec.Resolve(ctx, spec.Domain)
				if len(addrs) > 0 && allEqual(addrs, spec.NewIP) {
					return nil
				}
				switch {
				case len(addrs) == 0:
					// Кадр 9в3: служба имён не ответила — не «никуда».
					r.note("пока не удалось узнать, куда указывает " + spec.Domain)
				case allEqual(addrs, spec.OldIP):
					r.note(spec.Domain + " пока указывает на старый сервер " + spec.OldIP)
				default:
					r.note(spec.Domain + " пока указывает на " + strings.Join(addrs, ", "))
				}
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-spec.CheckNow:
				case <-time.After(dnsWait):
				}
			}
		},
	}
}

func allEqual(addrs []string, want string) bool {
	for _, a := range addrs {
		if a != want {
			return false
		}
	}
	return true
}

// Move переносит Wynd со старого сервера (old) на новый (sess).
func Move(ctx context.Context, old, sess *Session, spec MoveSpec, report func(Progress)) Progress {
	return runSteps(ctx, sess, Spec{Domain: spec.Domain, Version: spec.Version, Image: spec.Image, Root: spec.newRoot()}, moveSteps(old, spec), report,
		func(_ *Run, p *Progress) { p.Site = "https://" + spec.Domain })
}

// MoveTitles — шаги переезда для окна до начала.
func MoveTitles(spec MoveSpec) []StepState { return titles(moveSteps(nil, spec)) }

// CancelMove — «Отменить переезд» (9в): адрес ещё не менялся — сайт снова
// запускается на старом, с нового Wynd убирается.
func CancelMove(ctx context.Context, old, sess *Session, foreign *ForeignWynd) ([]LogEntry, error) {
	return CancelMoveAt(ctx, old, sess, DefaultLayout(), DefaultLayout(), foreign)
}

// CancelMoveAt — то же для известных размещений: oldLayout — где стоит
// старый, newLayout — куда переезжали (C185).
func CancelMoveAt(ctx context.Context, old, sess *Session, oldLayout, newLayout Layout, foreign *ForeignWynd) ([]LogEntry, error) {
	r := &Run{sess: sess, layout: newLayout, steps: []StepState{{ID: "cancel"}}, report: func() {}}
	_, startOld, markAt := oldControl(foreign, oldLayout)
	cmd := startOld + " && rm -f " + shQuote(markAt) + " " + oldLayout.StoppedMark()
	if foreign != nil {
		cmd = startOld + " && rm -f " + shQuote(markAt)
	}
	if _, err := onOld(ctx, r, old, cmd, packageTimeout); err != nil {
		return r.log, err
	}
	_, _ = onOld(ctx, r, old, "sed -i '/ "+moveKeyLabel+"$/d' /root/.ssh/authorized_keys", shortTimeout)
	if foreign == nil {
		_, _ = onOld(ctx, r, old, "rm -f"+presyncOldFiles(true), shortTimeout)
	}
	if sess != nil {
		// Промежуточный каталог приёма уходит вместе с папкой (moveStage).
		_, _ = r.sh(ctx, "cd "+newLayout.ShellRoot()+" 2>/dev/null && docker compose down 2>&1; rm -rf "+ShellPath(newLayout.Root())+" "+ShellPath((moveStage{root: newLayout.Root()}).stageDir())+" "+moveKey+" "+moveKey+".pub "+moveKnown+" "+ShellPath(moveRecvSnar), packageTimeout)
	}
	return r.log, nil
}
