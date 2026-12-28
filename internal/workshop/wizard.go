package workshop

import (
	"context"
	"errors"
	"net"
	"strings"
	"sync"
)

// Vault хранит пароль от сервера там, где система хранит пароли (связка
// ключей), и только если человек об этом попросил.
type Vault interface {
	Get(host, user string) (string, bool)
	Set(host, user, password string) error
	Delete(host, user string) error
}

// ConnectInput — то, что человек ввёл на первом окне.
type ConnectInput struct {
	Host string `json:"host"`
	// Port — порт SSH; ноль — обычный 22. Окно его не спрашивает.
	Port     int    `json:"port,omitempty"`
	User     string `json:"user"`
	Password string `json:"password"`
	UseKeys  bool   `json:"use_keys"`
	// Remember — «Запомнить пароль»: после удачного входа положить его в
	// связку ключей. Без галочки прежде сохранённый пароль стирается.
	Remember bool `json:"remember"`
	// MakeKey — «Дальше входить по ключу» (кадр 1): после входа по паролю
	// Мастерская создаёт свой ключ на этом компьютере и кладёт его на сервер.
	MakeKey bool `json:"make_key"`
	// Root — каталог установки на сервере назначения при переезде: из профиля
	// цели (план «другой каталог»). Пусто — как на старом сервере.
	Root string `json:"root,omitempty"`
}

// Состояния подключения для окна.
const (
	StatusConnected   = "connected"
	StatusUnknownHost = "unknown_host"
	StatusChangedHost = "changed_host"
	StatusError       = "error"
)

// ConnectResult — чем кончилась попытка подключиться, словами человека.
type ConnectResult struct {
	Status              string `json:"status"`
	Host                string `json:"host"`
	Fingerprint         string `json:"fingerprint,omitempty"`
	PreviousFingerprint string `json:"previous_fingerprint,omitempty"`
	Message             string `json:"message,omitempty"`
	Advice              string `json:"advice,omitempty"`
	// KeyNote — ключ положить не вышло: вошли паролем, ключа на сервере нет.
	KeyNote string `json:"key_note,omitempty"`
}

// InspectResult — осмотр для окна.
type InspectResult struct {
	OK      bool   `json:"ok"`
	Message string `json:"message,omitempty"`
	Advice  string `json:"advice,omitempty"`
	Report  Report `json:"report"`
}

// Wizard ведёт одно окно установщика: подключение, отпечаток, осмотр. Пароль
// держит в памяти, пока окно открыто.
type Wizard struct {
	Dialer   Dialer
	Resolver Resolver
	Vault    Vault
	// Version — версия Wynd, которую Мастерская знает со сборки: её ставим,
	// только если хранилище не назвало свежую (RegistryImage.Latest). Image —
	// откуда сервер её возьмёт.
	Version string
	Image   ImageSource
	// Source — второй способ: сервер собирает Wynd сам из открытого кода.
	// Пусто — выбора в окне нет.
	Source ImageSource
	// TestCert — сертификат проверочного сервера Let's Encrypt (Spec.TestCert).
	TestCert bool
	// Probe — как открыть сайт с этого компьютера; пусто — обычный запрос.
	Probe func(ctx context.Context, url string) (string, error)
	// Root — каталог установки этого сервера (план «другой каталог»); пусто —
	// /opt/wynd. Размещение одно на мастера: все операции профиля считают
	// пути от него.
	Root string
	// NewRoot — каталог на сервере назначения при переезде (из его профиля);
	// пусто — как на старом сервере.
	NewRoot string

	mu      sync.Mutex
	input   ConnectInput
	access  Access
	pending *UnknownHostError
	changed *ChangedHostError
	session *Session
	report  *Report

	plan *Plan
	// build — человек выбрал сборку на сервере (ChooseBuild); unpublished —
	// готового Wynd этой версии в реестре нет (узнаём, составляя план).
	build       bool
	unpublished bool
	// wynd — версия Wynd этого плана: свежая из хранилища или Version.
	wynd     string
	progress Progress
	// gen — поколение подключений: ответ, начатый до переподключения, не
	// должен прикрепиться к новой сессии (C191).
	gen       uint64
	reportGen uint64
	stateGen  uint64
	moveGen   uint64 // state — страница сервера, где Wynd уже стоит (пульт).
	state     *ServerPage
	// external — режим C70 «веб-сервер на другой машине»: адреса кадра C70.2
	// и исход проверки сайта; nil — прежнее поведение по осмотру.
	external *externalState
	// externalSeen — маркер режима C70, прочитанный с сервера при чтении
	// страницы сервера (C211): RememberCheck переносит его в профиль, чтобы
	// подключение к существующей установке получало тот же режим, каким
	// Мастерская управляла бы сама. nil — маркера на сервере нет.
	externalSeen *externalMark
	// Переезд (9а–9г): подключение к новому серверу и его план.
	target    *Session
	tInput    ConnectInput
	tAccess   Access
	tPending  *UnknownHostError
	tChanged  *ChangedHostError
	movePlan  *MovePlan
	moveCheck chan struct{}
	cancel    context.CancelFunc
	// dialMu и dialCancel живут отдельно от w.mu: Close должен прервать
	// рукопожатие, даже если оно идёт под общим mutex (ревью 02.12, № 5).
	dialMu     sync.Mutex
	dialCancel context.CancelFunc
	// finished закрывается, когда прогон установки кончился.
	finished chan struct{}
}

// HasSavedPassword — лежит ли в связке пароль для этого сервера: окно тогда
// не требует вводить его заново.
// SetInstallRoot запоминает каталог установки для этой установки: он
// проверяется до плана, показывается в плане и уходит в установку. Правку
// профиля (workshop) это не подменяет: там свой сторож для устоявшейся
// установки.
func (w *Wizard) SetInstallRoot(root string) error {
	l, err := NewLayout(root)
	if err != nil {
		return err
	}
	w.Root = l.Root()
	return nil
}

// layout — размещение установки этого сервера: пустой каталог в профиле
// значит /opt/wynd (план «другой каталог»).
func (w *Wizard) layout() Layout {
	l, err := NewLayout(w.Root)
	if w.Root == "" || err != nil {
		return DefaultLayout()
	}
	return l
}

// targetLayout — каталог на новом сервере при переезде: пусто — как на старом.
func (w *Wizard) targetLayout() Layout {
	if w.NewRoot == "" {
		return w.layout()
	}
	l, err := layoutOf(Spec{Root: w.NewRoot})
	if err != nil {
		return w.layout()
	}
	return l
}

func (w *Wizard) HasSavedPassword(host, user string) bool {
	if w.Vault == nil {
		return false
	}
	_, ok := w.Vault.Get(strings.TrimSpace(host), strings.TrimSpace(user))
	return ok
}

// Connect подключается к серверу. Незнакомый сервер — StatusUnknownHost с
// отпечатком: входа ещё не было, ждём ConfirmHost. Сеть и рукопожатие идут без
// общего mutex: Close и новая попытка входа не ждут до 120 секунд.
func (w *Wizard) Connect(ctx context.Context, in ConnectInput) ConnectResult {
	w.mu.Lock()
	w.closeLocked()
	in.Host = strings.TrimSpace(in.Host)
	in.User = strings.TrimSpace(in.User)
	access := Access{Host: in.Host, Port: in.Port, User: in.User, Password: in.Password, UseKeys: in.UseKeys}
	if !in.UseKeys && access.Password == "" && w.Vault != nil {
		if saved, ok := w.Vault.Get(in.Host, in.User); ok {
			access.Password = saved
		}
	}
	w.input, w.access = in, access
	attempt, dialCtx, cancel := w.beginDialLocked(ctx)
	w.mu.Unlock()
	return w.finishDial(dialCtx, cancel, attempt, access, in.MakeKey && !in.UseKeys, in.UseKeys, in.Remember)
}

// ConfirmHost — человек сверил отпечаток: запомнить сервер и войти.
func (w *Wizard) ConfirmHost(ctx context.Context) ConnectResult {
	w.mu.Lock()
	if w.pending == nil {
		w.mu.Unlock()
		return ConnectResult{Status: StatusError, Message: "Сначала подключитесь к серверу"}
	}
	if err := w.Dialer.Trust(w.pending); err != nil {
		w.mu.Unlock()
		return ConnectResult{
			Status: StatusError, Host: w.access.Host,
			Message: "Не удалось запомнить сервер на этом компьютере",
			Advice:  "Отпечаток записывается в файл known_hosts в папке .ssh вашего профиля. Проверьте, что папка доступна для записи.",
		}
	}
	w.pending = nil
	access := w.access
	attempt, dialCtx, cancel := w.beginDialLocked(ctx)
	makeKey, useKeys, remember := w.input.MakeKey, w.input.UseKeys, w.input.Remember
	w.mu.Unlock()
	return w.finishDial(dialCtx, cancel, attempt, access, makeKey && !useKeys, useKeys, remember)
}

func (w *Wizard) ConfirmChangedHost(ctx context.Context) ConnectResult {
	w.mu.Lock()
	if err := w.Dialer.ReplaceHost(w.changed); err != nil {
		w.mu.Unlock()
		return ConnectResult{Status: StatusError, Message: err.Error()}
	}
	w.changed = nil
	access := w.access
	attempt, dialCtx, cancel := w.beginDialLocked(ctx)
	makeKey, useKeys, remember := w.input.MakeKey, w.input.UseKeys, w.input.Remember
	w.mu.Unlock()
	return w.finishDial(dialCtx, cancel, attempt, access, makeKey && !useKeys, useKeys, remember)
}

// beginDialLocked готовит попытку входа: прежнее рукопожатие отменяется, у
// новой попытки свой отменщик. Возвращает поколение, по которому поздний
// результат отличают от уже ненужного. Вызывать под w.mu, Dial — без него.
func (w *Wizard) beginDialLocked(ctx context.Context) (uint64, context.Context, context.CancelFunc) {
	w.dialMu.Lock()
	if w.dialCancel != nil {
		w.dialCancel()
	}
	dialCtx, cancel := context.WithCancel(ctx)
	w.dialCancel = cancel
	w.dialMu.Unlock()
	return w.gen, dialCtx, cancel
}

// clearDial забывает отменщик текущей попытки. Отдельный mutex позволяет
// Close отменить рукопожатие, не дожидаясь общего w.mu.
func (w *Wizard) clearDial(cancel context.CancelFunc) {
	w.dialMu.Lock()
	w.dialCancel = nil
	w.dialMu.Unlock()
	cancel()
}

// cancelDial прерывает идущее рукопожатие из Close, не беря w.mu.
func (w *Wizard) cancelDial() {
	w.dialMu.Lock()
	if w.dialCancel != nil {
		w.dialCancel()
		w.dialCancel = nil
	}
	w.dialMu.Unlock()
}

// finishDial проводит рукопожатие и установку ключа без общего mutex и
// публикует сессию только если это всё ещё текущая попытка.
func (w *Wizard) finishDial(dialCtx context.Context, cancel context.CancelFunc,
	attempt uint64, access Access, makeKey, useKeys, remember bool) ConnectResult {
	sess, err := w.Dialer.Dial(dialCtx, access)
	keyNote := ""
	if err == nil && makeKey {
		line, keyErr := w.Dialer.EnsureWorkshopKey()
		if keyErr == nil {
			keyErr = sess.InstallKey(dialCtx, line)
		}
		if keyErr != nil {
			keyNote = "Положить ключ на сервер не получилось — в следующий раз войдите паролем."
		}
	}

	w.mu.Lock()
	defer w.mu.Unlock()
	res := w.publishDialLocked(attempt, cancel, access, sess, err)
	if res.Status != StatusConnected {
		return res
	}
	w.rememberPasswordLocked(access, useKeys, remember)
	res.KeyNote = keyNote
	return res
}

// dialLocked — повторное подключение из уже открытого окна. Вызывающий держит
// w.mu: состояние окна меняется только вместе с сессией, а Close прерывает
// рукопожатие через отдельный dialMu, не дожидаясь этого mutex.
func (w *Wizard) dialLocked(ctx context.Context) ConnectResult {
	access := w.access
	attempt, dialCtx, cancel := w.beginDialLocked(ctx)
	sess, err := w.Dialer.Dial(dialCtx, access)
	res := w.publishDialLocked(attempt, cancel, access, sess, err)
	if res.Status == StatusConnected {
		w.rememberPasswordLocked(access, w.input.UseKeys, w.input.Remember)
	}
	return res
}

// publishDialLocked принимает результат попытки под w.mu. Поздний успех
// старого dial закрывается, а не становится второй живой сессией.
func (w *Wizard) publishDialLocked(attempt uint64, cancel context.CancelFunc,
	access Access, sess *Session, err error) ConnectResult {
	if attempt != w.gen {
		cancel()
		if sess != nil {
			_ = sess.Close()
		}
		return ConnectResult{Status: StatusError, Host: access.Host, Message: "Подключение отменено"}
	}
	w.clearDial(cancel)
	if err != nil {
		var unknown *UnknownHostError
		if errors.As(err, &unknown) {
			w.pending = unknown
			return ConnectResult{Status: StatusUnknownHost, Host: unknown.Host, Fingerprint: unknown.Fingerprint}
		}
		var changed *ChangedHostError
		if errors.As(err, &changed) {
			w.changed = changed
			return ConnectResult{Status: StatusChangedHost, Host: changed.Host, Fingerprint: changed.Fingerprint, PreviousFingerprint: previousFingerprints(changed)}
		}
		return connectFailure(access, err)
	}
	w.session = sess
	w.gen++
	return ConnectResult{Status: StatusConnected, Host: access.Host}
}

func (w *Wizard) rememberPasswordLocked(access Access, useKeys, remember bool) {
	if w.Vault == nil || useKeys {
		return
	}
	// Связка недоступна — не повод отказывать во входе: пароль просто
	// спросят в следующий раз.
	if remember {
		_ = w.Vault.Set(access.Host, access.User, access.Password)
	} else {
		_ = w.Vault.Delete(access.Host, access.User)
	}
}

func connectFailure(a Access, err error) ConnectResult {
	res := ConnectResult{Status: StatusError, Host: a.Host}
	var changed *ChangedHostError
	switch {
	case errors.As(err, &changed):
		res.Fingerprint = changed.Fingerprint
		res.Message = "Сервер назвал не тот отпечаток, что в прошлый раз"
		res.Advice = "Так бывает, если на сервере переустановили систему. Если вы этого не делали — не подключайтесь: возможно, по этому адресу отвечает чужой сервер. Если переустанавливали — удалите строку с этим адресом из файла known_hosts в папке .ssh вашего профиля и подключитесь снова."
	case errors.Is(err, ErrInvalid):
		res.Message = "Заполните адрес сервера, пользователя и пароль"
		res.Advice = "Адрес — только имя или цифры с точками, как в письме хостинга: без «https://» и без пробелов."
	case errors.Is(err, ErrNoKeys):
		res.Message = "На этом компьютере нет ключа, которым можно войти"
		res.Advice = "Ключи лежат в папке .ssh вашего профиля. Ключ, защищённый своим паролем, пока не подходит — войдите паролем от сервера."
	case errors.Is(err, ErrAuth) && a.UseKeys:
		res.Message = "Сервер не принял ключ с этого компьютера"
		res.Advice = "На сервере этот ключ не записан. Войдите паролем от сервера — он в письме хостинга."
	case errors.Is(err, ErrAuth):
		res.Message = "Сервер не принял пароль"
		res.Advice = "Проверьте пользователя и пароль по письму хостинга. В пароле важны большие и маленькие буквы; лучше скопировать его целиком."
	default:
		res.Message = "Сервер не отвечает по этому адресу"
		res.Advice = "Проверьте адрес по письму хостинга и что сервер включён в панели хостинга. Только что заказанный сервер запускается несколько минут."
	}
	return res
}

// Inspect осматривает подключённый сервер. Ничего на нём не меняет.
func (w *Wizard) Inspect(ctx context.Context) InspectResult {
	w.mu.Lock()
	sess, gen := w.session, w.gen
	w.mu.Unlock()
	if sess == nil {
		return InspectResult{Message: "Сначала подключитесь к серверу"}
	}
	rep, err := InspectAt(ctx, sess, w.layout())
	if err != nil {
		return InspectResult{
			Message: "Связь с сервером оборвалась",
			Advice:  "Подключитесь ещё раз. На сервере ничего не менялось.",
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	// Пока шёл осмотр, окно могло переподключиться: отчёт старой сессии не
	// должен стать отчётом новой (C191).
	if w.session != sess || w.gen != gen {
		return InspectResult{Message: "Подключение сменилось. Осмотрите сервер снова."}
	}
	w.report = &rep
	w.reportGen = gen
	return InspectResult{OK: true, Report: rep}
}

// CheckDomain проверяет адрес будущего сайта против осмотренного сервера.
func (w *Wizard) CheckDomain(ctx context.Context, domain string) DomainCheck {
	w.mu.Lock()
	sess, rep := w.session, w.report
	w.mu.Unlock()
	var addrs []string
	if sess != nil {
		addrs = append(addrs, sess.RemoteIP())
	}
	if rep != nil {
		addrs = append(addrs, rep.Addresses...)
	}
	r := w.Resolver
	if r == nil {
		r = net.DefaultResolver
	}
	return CheckDomain(ctx, r, domain, addrs)
}

// Close рвёт подключение и забывает пароль из памяти.
func (w *Wizard) Close() {
	// Сначала отменяем рукопожатие, не дожидаясь w.mu: dialLocked может
	// держать его до ответа сервера.
	w.cancelDial()
	w.mu.Lock()
	defer w.mu.Unlock()
	w.closeLocked()
	w.input, w.access = ConnectInput{}, Access{}
}

func (w *Wizard) closeLocked() {
	w.gen++
	w.cancelDial()
	if w.session != nil {
		_ = w.session.Close()
	}
	w.session, w.pending, w.report = nil, nil, nil
	w.changed = nil
	if w.target != nil {
		_ = w.target.Close()
	}
	w.target, w.tPending, w.movePlan = nil, nil, nil
	w.tChanged = nil
	w.tInput, w.tAccess = ConnectInput{}, Access{}
	if w.cancel != nil {
		w.cancel()
		w.cancel = nil
	}
	w.plan, w.build, w.unpublished, w.state = nil, false, false, nil
	w.progress = Progress{}
}

// MakePlan составляет план установки на осмотренный сервер (окно 3). Адрес
// сайта проверяется заново: между осмотром и планом запись могла измениться.
func (w *Wizard) MakePlan(ctx context.Context, domain string) Plan {
	return w.MakePlanWithPush(ctx, domain, "")
}

// MakePlanWithPush adds the optional notification service to the installation
// plan after checking its DNS against the same server as Wynd.
func (w *Wizard) MakePlanWithPush(ctx context.Context, domain, pushDomain string) Plan {
	w.mu.Lock()
	sess, rep, gen := w.session, w.report, w.gen
	w.mu.Unlock()
	check := w.CheckDomain(ctx, domain)
	var pushFailure *DomainCheck
	if check.Level == LevelOK && pushDomain != "" && sess != nil && rep != nil {
		push, err := (Spec{Domain: check.Domain, PushDomain: pushDomain, Proxy: rep.Proxy}).pushSettings()
		if err != nil {
			pushFailure = &DomainCheck{Text: "Не удалось настроить сервер уведомлений", Advice: err.Error()}
		} else if result := w.CheckDomain(ctx, push.Domain); result.Level != LevelOK {
			pushFailure = &result
		} else {
			pushDomain = push.Domain
		}
	}
	// Есть ли готовый Wynd, спрашиваем до плана: человек должен увидеть сборку
	// в плане, а не отказом посреди установки.
	unpublished := false
	wynd := w.Version
	if reg, ok := w.Image.(RegistryImage); ok && sess != nil && rep != nil {
		if latest, found := reg.Latest(ctx, sess, rep.Arch); found {
			wynd = latest
		} else if w.Source != nil {
			published, known := reg.Published(ctx, sess, wynd, rep.Arch)
			unpublished = known && !published
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.session == nil || w.report == nil {
		return Plan{Message: "Сначала подключитесь к серверу и дождитесь осмотра"}
	}
	// Пока проверяли адрес и образ, окно могло переподключиться: план по
	// чужому осмотру не строим (C191).
	if w.session != sess || w.report != rep || w.gen != gen || w.reportGen != gen {
		return Plan{Message: "Состояние сервера изменилось. Составьте план снова."}
	}
	w.unpublished = unpublished
	w.wynd = wynd
	if check.Level != LevelOK {
		if pushDomain != "" || (w.plan != nil && w.plan.PushDomain != "") {
			w.plan = nil
		}
		return Plan{Domain: check.Domain, Message: check.Text, Advice: check.Advice}
	}
	if pushFailure != nil {
		w.plan = nil
		return Plan{Domain: check.Domain, Message: pushFailure.Text, Advice: pushFailure.Advice}
	}
	return w.planLocked(*w.report, check.Domain, pushDomain)
}

// planLocked составляет план по осмотру и запоминает его, если по нему можно
// ставить.
func (w *Wizard) planLocked(rep Report, domain, pushDomain string) Plan {
	wynd := w.wynd
	if wynd == "" {
		wynd = w.Version
	}
	plan := BuildPlanAt(rep, domain, wynd, (w.build || w.unpublished) && w.Source != nil, w.layout())
	plan.CanBuild = w.Source != nil
	plan.Unpublished = w.unpublished && w.Source != nil
	w.plan = nil
	if plan.OK {
		push, err := (Spec{Domain: domain, PushDomain: pushDomain, Proxy: plan.Proxy}).pushSettings()
		if err != nil {
			return Plan{Domain: domain, Message: "Не удалось настроить сервер уведомлений", Advice: err.Error()}
		}
		if push.Domain != "" {
			plan.PushDomain = push.Domain
			plan.Install = append(plan.Install, "Сервер уведомлений — "+push.Domain)
		}
		w.plan = &plan
		w.progress = Progress{Steps: StepTitles(w.specLocked(plan))}
	}
	return plan
}

// ChooseBuild переключает способ: собрать Wynd на сервере из открытого кода
// (on) или скачать готовый образ. План пересоставляется; начатая установка
// продолжится новым способом с шага, на котором встала.
func (w *Wizard) ChooseBuild(on bool) Plan {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.plan == nil || w.report == nil {
		return Plan{Message: "Сначала составьте план установки"}
	}
	if w.progress.Running {
		return Plan{Message: "Установка ещё идёт", Advice: "Дождитесь, пока текущий шаг закончится."}
	}
	w.build = on && w.Source != nil
	return w.planLocked(*w.report, w.plan.Domain, w.plan.PushDomain)
}

func (w *Wizard) specLocked(plan Plan) Spec {
	image := w.Image
	if plan.Build && w.Source != nil {
		image = w.Source
	}
	spec := Spec{Domain: plan.Domain, PushDomain: plan.PushDomain, Version: plan.Version, Image: image, FixClock: plan.FixClock, Proxy: plan.Proxy, TestCert: w.TestCert, Probe: w.Probe, Root: w.Root, Legacy: append([]string(nil), plan.Legacy...)}
	if w.external != nil {
		spec.Mode, spec.Bind, spec.ProxyAddr = ModeExternalProxy, w.external.Bind, w.external.ProxyAddr
	}
	return spec
}

// StartInstall запускает установку по плану и сразу возвращает её состояние;
// дальше окно спрашивает InstallProgress. Повторный вызов после отказа —
// «Повторить»: сделанное пропускается. Оборванное подключение поднимается заново.
func (w *Wizard) StartInstall(ctx context.Context) Progress {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.plan == nil {
		return Progress{Failure: &Failure{Message: "Сначала составьте план установки"}}
	}
	if w.progress.Running {
		return w.progress
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			w.progress.Failure = &Failure{Message: res.Message, Advice: res.Advice}
			if res.Status == StatusUnknownHost {
				w.progress.Failure = &Failure{
					Message: "Сервер назвал незнакомый отпечаток",
					Advice:  "Подключитесь к серверу заново с первого окна.",
				}
			}
			return w.progress
		}
	}
	spec, sess := w.specLocked(*w.plan), w.session
	runCtx, cancel := context.WithCancel(context.Background())
	w.cancel = cancel
	finished := make(chan struct{})
	w.finished = finished
	w.progress = Progress{Steps: StepTitles(spec), Running: true}
	go func() {
		defer close(finished)
		defer cancel()
		last := Install(runCtx, sess, spec, func(p Progress) {
			w.mu.Lock()
			if w.finished == finished {
				w.progress = p
			}
			w.mu.Unlock()
		})
		w.mu.Lock()
		if w.finished == finished {
			w.progress = last
		}
		w.mu.Unlock()
	}()
	return w.progress
}

// aliveLocked — жива ли связь с сервером.
func (w *Wizard) aliveLocked(ctx context.Context) bool {
	if w.session == nil {
		return false
	}
	_, err := w.session.Exec(ctx, "true", nil, dialTimeout)
	if err != nil {
		_ = w.session.Close()
		w.session = nil
	}
	return err == nil
}

// InstallProgress — как идёт установка.
func (w *Wizard) InstallProgress() Progress {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.progress
}

// WaitInstall ждёт конца прогона установки (для тестов и пробы без окна).
func (w *Wizard) WaitInstall() Progress {
	w.mu.Lock()
	finished := w.finished
	w.mu.Unlock()
	if finished != nil {
		<-finished
	}
	return w.InstallProgress()
}

// RollbackResult — чем кончился откат.
type RollbackResult struct {
	OK      bool       `json:"ok"`
	Message string     `json:"message,omitempty"`
	Advice  string     `json:"advice,omitempty"`
	Log     []LogEntry `json:"log"`
	// Cert — что стало с сертификатом, когда удаляли данные: «revoked» —
	// отозван, «failed» — отозвать не вышло (он удалён вместе с ключом), пусто —
	// сертификата не было или данные оставлены.
	Cert string `json:"cert,omitempty"`
	// Stale — чужой веб-сервер настройку не перечитал; наш файл сайта убран, но
	// сайт пропадёт, только когда он её перечитает. «before» — настройка не
	// проходила проверку ещё до удаления, «after» — перестала проходить после
	// него, «reload» — проверку прошла, а перечитать не вышло.
	Stale string `json:"stale,omitempty"`
	// Report и Plan — сервер после отката: осмотрен заново, план пересоставлен.
	Report *Report `json:"report,omitempty"`
	Plan   *Plan   `json:"plan,omitempty"`
	// External — снятый режим C70: по этим адресам окно говорит, где остались
	// настройка сайта и сертификат (кадр C70.8).
	External *ExternalRemoval `json:"external,omitempty"`
}

// Rollback убирает поставленное этой установкой. keepData — оставить на
// сервере данные Wynd (записи, фотографии): нужны, если ставить заново.
func (w *Wizard) Rollback(ctx context.Context, keepData bool) RollbackResult {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.pushAddPendingLocked() {
		return RollbackResult{Message: pushAddPendingMessage}
	}
	// Без плана убирать можно то, что нашёл осмотр: человек вернулся к серверу,
	// где Wynd уже стоит (окно 2б).
	if w.plan == nil && !w.foundWyndLocked() {
		return RollbackResult{Message: "Убирать нечего: Wynd на этом сервере не стоит"}
	}
	if w.progress.Running {
		return RollbackResult{Message: "Установка ещё идёт", Advice: "Дождитесь, пока текущий шаг закончится."}
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			return RollbackResult{Message: "Связь с сервером оборвалась", Advice: "Подключитесь заново и повторите откат."}
		}
	}
	spec := Spec{Version: w.Version, Image: w.Image, Root: w.Root}
	if w.plan != nil {
		spec = w.specLocked(*w.plan)
	}
	old := w.plan
	log, external, err := Rollback(ctx, w.session, spec, keepData)
	if err != nil {
		return RollbackResult{
			Log:     log,
			Message: "Откатить не получилось",
			Advice:  "Нажмите кнопку ещё раз. Что осталось на сервере — видно в «подробностях».",
		}
	}
	w.progress = Progress{Steps: StepTitles(spec)}
	res := RollbackResult{OK: true, Log: log, External: external}
	for _, e := range log {
		switch {
		case strings.Contains(e.Output, markBrokenAfter):
			res.Stale = "after"
		case strings.Contains(e.Output, markBrokenBefore) && res.Stale != "after":
			res.Stale = "before"
		case strings.Contains(e.Output, markNotReloaded) && res.Stale == "":
			res.Stale = "reload"
		}
		switch {
		case strings.Contains(e.Output, markRevokeFailed):
			res.Cert = "failed"
		case strings.Contains(e.Output, markRevoked) && res.Cert == "":
			res.Cert = "revoked"
		}
	}
	// Прежний план писался для сервера, где Wynd уже стоял. Осмотр не вышел —
	// остаётся прежний: установка по нему всё равно доделает недостающее.
	if rep, err := InspectAt(ctx, w.session, w.layout()); err == nil {
		w.report = &rep
		w.reportGen = w.gen
		res.Report = &rep
		if old != nil {
			if plan := w.planLocked(rep, spec.Domain, spec.PushDomain); plan.OK {
				res.Plan = &plan
			} else {
				w.plan = old
			}
		}
	}
	return res
}

// foundWyndLocked — нашёл ли осмотр на сервере Wynd.
func (w *Wizard) foundWyndLocked() bool {
	if w.report == nil {
		return false
	}
	for _, f := range w.report.Findings {
		if f.ID == "wynd" {
			return true
		}
	}
	return false
}
