package workshop

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"gitea.mixdep.ru/mix/wynd/internal/relver"
)

// Пульт в окне (кадры 7а–7е): страница сервера, кнопки сервиса, обновление.

// ServerPage — страница сервера, где Wynd уже стоит (кадры 7а, 7а2, 7е).
type ServerPage struct {
	OK      bool        `json:"ok"`
	Message string      `json:"message,omitempty"`
	Advice  string      `json:"advice,omitempty"`
	State   ServerState `json:"state"`
	// Host — адрес сервера: у старого и нового при переезде домен один,
	// различает их только он (кадр 9в2, строка под доменом на пульте).
	Host string `json:"host"`
	// Latest — свежая версия в хранилище, если она новее стоящей.
	Latest string `json:"latest,omitempty"`
	// CopyBytes — сколько займёт копия перед обновлением (база).
	CopyBytes uint64 `json:"copy_bytes"`
	// LiveCopy — стоящий Wynd умеет копию без остановки (галочка 7б).
	LiveCopy bool `json:"live_copy"`
	CanBuild bool `json:"can_build"`
	// Foreign — Wynd поставлен не Мастерской и не так, как ставит она
	// (кадр 7з): только переезд.
	Foreign *ForeignWynd `json:"foreign,omitempty"`
	// Built — стоящий Wynd собран на сервере из открытого кода: план
	// обновления сразу предлагает собрать и новый (кадр 7б4), а не молча
	// переходит на хранилище.
	Built     bool       `json:"built"`
	Push      *PushState `json:"push,omitempty"`
	PushError string     `json:"push_error,omitempty"`
}

// builtOnServer — образ собран на сервере: так его называет SourceImage.
func builtOnServer(image string) bool {
	return strings.HasPrefix(image, imageName+":")
}

// ServiceResult — чем кончилась кнопка «Запустить», «Остановить» или «Перезапустить».
type ServiceResult struct {
	OK      bool       `json:"ok"`
	Message string     `json:"message,omitempty"`
	Advice  string     `json:"advice,omitempty"`
	Log     []LogEntry `json:"log"`
	Page    ServerPage `json:"page"`
}

// UpdateOptions — выбор на плане обновления (7б, 7б3, 7б4).
type UpdateOptions struct {
	StopForCopy bool `json:"stop_for_copy"`
	StartAfter  bool `json:"start_after"`
	Build       bool `json:"build"`
}

// BuildLogChunk — порция полного вывода сборки с сервера (C71): окно держит
// в памяти только показанное. Offset — байт с начала файла, Limit — сколько
// отдать (0 — только размер). Total всегда возвращается: без него окно не
// знает, где начало.
type BuildLogChunk struct {
	Text   string `json:"text"`
	Offset int64  `json:"offset"`
	Total  int64  `json:"total"`
	Error  string `json:"error,omitempty"`
}

// BuildLogChunk отдаёт порцию журнала сборки, сохранённого на сервере.
func (w *Wizard) BuildLogChunk(ctx context.Context, offset int64, limit int) BuildLogChunk {
	w.mu.Lock()
	if w.session == nil {
		w.mu.Unlock()
		return BuildLogChunk{Error: "Сначала подключитесь к серверу"}
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			w.mu.Unlock()
			return BuildLogChunk{Error: "Связь с сервером оборвалась"}
		}
	}
	sess := w.session
	w.mu.Unlock()
	if offset < 0 {
		offset = 0
	}
	// Порция читается с запасом до 3 байт влево и сдвигается на начало целого
	// UTF-8 символа: иначе разрез многобайтового символа на стыке порций (или
	// со старым хвостом окна) превращался бы в U+FFFD при сериализации JSON.
	readStart, count := offset, int64(limit)
	if limit > 0 {
		readStart = offset - 3
		if readStart < 0 {
			readStart = 0
		}
		count = offset + int64(limit) - readStart
	}
	// Одна короткая команда: размер, затем порция с нужного байта.
	script := fmt.Sprintf("size=$(stat -c%%s %[1]s 2>/dev/null || echo 0); echo $size; "+
		"if [ %[2]d -gt 0 ]; then tail -c +%[3]d %[1]s 2>/dev/null | head -c %[2]d; fi",
		buildLogPath, count, readStart+1)
	res, err := sess.Exec(ctx, script, nil, shortTimeout)
	if err != nil {
		return BuildLogChunk{Error: "Связь с сервером оборвалась"}
	}
	out := res.Output
	total := int64(0)
	if i := strings.IndexByte(out, '\n'); i >= 0 {
		_, _ = fmt.Sscan(strings.TrimSpace(out[:i]), &total)
		out = out[i+1:]
	} else if v, sErr := fmt.Sscan(strings.TrimSpace(out), &total); sErr == nil && v > 0 {
		out = ""
	}
	if count > 0 && int64(len(out)) > count {
		out = out[:count]
	}
	text, alignedOffset := trimLogChunkStart([]byte(out), readStart, offset)
	return BuildLogChunk{Text: text, Offset: alignedOffset, Total: total}
}

// trimLogChunkStart сдвигает начало прочитанной порции вперёд/назад к первому
// целому символу, содержащему исходный wantOffset. Конец порции не трогается:
// он совпадает с уже существующей границей показанного текста. Возвращаются
// текст и его точное байтовое смещение в файле.
func trimLogChunkStart(raw []byte, readStart, wantOffset int64) (string, int64) {
	pos := int(wantOffset - readStart)
	if pos < 0 {
		pos = 0
	}
	if pos >= len(raw) {
		return "", readStart + int64(len(raw))
	}
	for pos > 0 && !utf8.RuneStart(raw[pos]) {
		pos--
	}
	return string(raw[pos:]), readStart + int64(pos)
}

// tailUTF8 возвращает не больше max последних байт b, начиная ровно с
// границы целого UTF-8 символа: усечённый хвост не начинается с мусорных
// продолжений, а его длина в байтах совпадает с длиной текста в окне.
func tailUTF8(b []byte, max int) []byte {
	if max < 0 || len(b) <= max {
		return b
	}
	start := len(b) - max
	for start < len(b) && !utf8.RuneStart(b[start]) {
		start++
	}
	return append([]byte(nil), b[start:]...)
}

// ServerPage читает состояние сервера и свежую версию.
func (w *Wizard) ServerPage(ctx context.Context) ServerPage {
	w.mu.Lock()
	if w.session == nil {
		w.mu.Unlock()
		return ServerPage{Message: "Сначала подключитесь к серверу"}
	}
	// Связь могла оборваться посреди обновления или бэкапа (кадр 7е):
	// подключаемся снова, как «Повторить».
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			w.mu.Unlock()
			return ServerPage{Message: "Связь с сервером оборвалась", Advice: "Подключитесь ещё раз."}
		}
	}
	sess, rep, gen := w.session, w.report, w.gen
	w.mu.Unlock()
	st, err := ReadServerStateAt(ctx, sess, w.layout())
	if err != nil {
		return ServerPage{Message: "Связь с сервером оборвалась", Advice: "Подключитесь ещё раз."}
	}
	page := ServerPage{OK: true, State: st, Host: sess.RemoteIP(), CanBuild: w.Source != nil, LiveCopy: CanCopyLive(st.Version), Built: builtOnServer(st.Image)}
	// Маркер режима C70 (C211): подключение к существующей установке —
	// RememberCheck заберёт его в профиль. Снятый маркер сбрасывает
	// запомненное, чтобы удалённый режим не прилипал к профилю.
	var seen *externalMark
	if st.Installed {
		if mark, ok := readExternalMark(ctx, sess, w.layout()); ok {
			seen = mark
		}
	}
	if st.pushPresent {
		page.Push, err = readPushState(ctx, &Run{sess: sess, layout: w.layout(), spec: Spec{Probe: w.Probe, TestCert: w.TestCert}})
		if err != nil {
			page.PushError = "Не удалось прочитать настройки Push-сервера"
			var se *StepError
			if errors.As(err, &se) {
				page.PushError = se.Message
			}
		}
	}
	if !st.Installed {
		if f, ok := DetectForeign(ctx, sess); ok {
			page.Foreign = &f
			page.State = ServerState{Installed: true, Container: true, Domain: f.Domain(), Version: f.Version,
				Running: f.Running, FreeBytes: f.free, Move: f.move}
			page.CanBuild, page.LiveCopy = false, false
			w.mu.Lock()
			w.state = &page
			w.stateGen = gen
			w.mu.Unlock()
			return page
		}
	}
	if reg, ok := w.Image.(RegistryImage); ok && rep != nil {
		if latest, found := reg.Latest(ctx, sess, rep.Arch); found {
			cur, okCur := relver.Number(st.Version)
			next, okNext := relver.Number(latest)
			if okNext && (!okCur || relver.Less(cur, next)) {
				page.Latest = latest
			}
		}
	}
	if size, err := CopySizeAt(ctx, sess, w.layout()); err == nil {
		page.CopyBytes = size
	}
	w.mu.Lock()
	w.state = &page
	w.stateGen = gen
	w.externalSeen = seen
	w.mu.Unlock()
	return page
}

// Service — кнопки страницы сервера.
func (w *Wizard) Service(ctx context.Context, action string) ServiceResult {
	w.mu.Lock()
	pending := w.pushAddPendingLocked()
	w.mu.Unlock()
	if pending {
		return ServiceResult{Message: pushAddPendingMessage}
	}
	return w.manageService(ctx, func(sess *Session) ([]LogEntry, error) {
		return ServiceActionAt(ctx, sess, w.layout(), action)
	})
}

// PushControl runs the command for the Push service of the selected installation.
func (w *Wizard) PushControl(ctx context.Context, action, cache string) ServiceResult {
	return w.manageService(ctx, func(sess *Session) ([]LogEntry, error) {
		return pushActionAt(ctx, sess, w.layout(), action, cache)
	})
}

func (w *Wizard) manageService(ctx context.Context, run func(*Session) ([]LogEntry, error)) ServiceResult {
	w.mu.Lock()
	if w.progress.Running {
		w.mu.Unlock()
		return ServiceResult{Message: "Сначала дождитесь окончания", Advice: "Сейчас идёт обновление."}
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			w.mu.Unlock()
			return ServiceResult{Message: "Связь с сервером оборвалась", Advice: "Подключитесь заново."}
		}
	}
	sess := w.session
	w.mu.Unlock()
	log, err := run(sess)
	res := ServiceResult{OK: err == nil, Log: log}
	if err != nil {
		res.Message = "Не получилось"
		var se *StepError
		if errors.As(err, &se) {
			res.Message, res.Advice = se.Message, se.Advice
		} else {
			res.Advice = "Что ответил сервер — в «подробностях»."
		}
	}
	res.Page = w.ServerPage(ctx)
	return res
}

// DeleteStaleCert убирает сертификат Let's Encrypt, продление которого
// сломалось (кнопка «Убрать сертификат» у находки осмотра certstale).
func (w *Wizard) DeleteStaleCert(ctx context.Context, domain string) ServiceResult {
	w.mu.Lock()
	if w.progress.Running {
		w.mu.Unlock()
		return ServiceResult{Message: "Сначала дождитесь окончания", Advice: "Сейчас идёт обновление."}
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			w.mu.Unlock()
			return ServiceResult{Message: "Связь с сервером оборвалась", Advice: "Подключитесь заново."}
		}
	}
	sess := w.session
	w.mu.Unlock()
	log, err := CertbotDeleteAt(ctx, sess, domain)
	res := ServiceResult{OK: err == nil, Log: log}
	if err != nil {
		res.Message = "Не получилось"
		var se *StepError
		if errors.As(err, &se) {
			res.Message, res.Advice = se.Message, se.Advice
		} else {
			res.Advice = "Что ответил сервер — в «подробностях»."
		}
	}
	res.Page = w.ServerPage(ctx)
	return res
}

// StartUpdate обновляет Wynd до свежей версии со страницы сервера. Дальше
// окно спрашивает InstallProgress — тот же ход, что у установки.
func (w *Wizard) StartUpdate(ctx context.Context, opt UpdateOptions) Progress {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.pushAddPendingLocked() {
		return Progress{Failure: &Failure{Message: pushAddPendingMessage}}
	}
	if w.state == nil || !w.state.OK || w.state.Latest == "" && w.state.State.Update == nil {
		return Progress{Failure: &Failure{Message: "Обновлять нечего: стоит самая свежая версия"}}
	}
	// Пульт мог быть прочитан до переподключения: решение по чужому состоянию
	// не принимаем (C191).
	if w.stateGen != w.gen {
		return Progress{Failure: &Failure{Message: "Состояние сервера изменилось. Откройте пульт снова."}}
	}
	if w.progress.Running {
		return w.progress
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			return Progress{Failure: &Failure{Message: res.Message, Advice: res.Advice}}
		}
	}
	st := w.state.State
	to := w.state.Latest
	if st.Update != nil {
		// Продолжить начатое (7е): та же версия, сайт уже остановлен.
		to = st.Update.To
		opt.StartAfter = st.Update.StartAfter
	}
	image := w.Image
	if opt.Build && w.Source != nil {
		image = w.Source
	}
	if !opt.StopForCopy && !w.state.LiveCopy {
		opt.StopForCopy = true
	}
	running := st.Running
	if !running {
		opt.StopForCopy = false
	} else {
		opt.StartAfter = true
	}
	spec := UpdateSpec{From: st.Version, To: to, Domain: st.Domain, Image: image,
		Running: running, StopForCopy: opt.StopForCopy, StartAfter: opt.StartAfter, Probe: w.Probe, Root: w.Root}
	if st.Update != nil {
		spec.From = st.Update.From
	}
	if spec.Probe == nil {
		spec.Probe = httpProbe
	}
	sess := w.session
	runCtx, cancel := context.WithCancel(context.Background())
	w.cancel = cancel
	finished := make(chan struct{})
	w.finished = finished
	w.progress = Progress{Steps: UpdateTitles(spec), Running: true}
	go func() {
		defer close(finished)
		defer cancel()
		last := Update(runCtx, sess, spec, func(p Progress) {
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

// BackupOptions — выбор на 8а и 8а2.
type BackupOptions struct {
	Folder   string `json:"folder"`
	Site     string `json:"site"`
	Password string `json:"password"`
}

// PlanBackup — строка «Скачаем …» на 8а для папки folder.
func (w *Wizard) PlanBackup(ctx context.Context, folder string) LocalBackupPlan {
	w.mu.Lock()
	sess := w.session
	w.mu.Unlock()
	if sess == nil {
		return LocalBackupPlan{Message: "Сначала подключитесь к серверу"}
	}
	return PlanLocalBackupAt(ctx, sess, w.layout(), folder)
}

// StartBackup — бэкап на компьютер; ход — InstallProgress (8б).
func (w *Wizard) StartBackup(ctx context.Context, opt BackupOptions) Progress {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.pushAddPendingLocked() {
		return Progress{Failure: &Failure{Message: pushAddPendingMessage}}
	}
	if w.state == nil || !w.state.OK {
		return Progress{Failure: &Failure{Message: "Сначала откройте страницу сервера"}}
	}
	if w.progress.Running {
		return w.progress
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			return Progress{Failure: &Failure{Message: res.Message, Advice: res.Advice}}
		}
	}
	st := w.state.State
	spec := LocalBackupSpec{Folder: opt.Folder, Site: opt.Site, Password: opt.Password, Root: w.Root,
		Running: st.Running, LiveCopy: w.state.LiveCopy, Server: st.Domain, Version: st.Version}
	sess := w.session
	runCtx, cancel := context.WithCancel(context.Background())
	w.cancel = cancel
	finished := make(chan struct{})
	w.finished = finished
	w.progress = Progress{Running: true, Steps: []StepState{
		{ID: "snapshot", Title: "Копия базы на сервере", Status: StepPending},
		{ID: "fetch", Title: "Скачиваем", Status: StepPending},
		{ID: "check", Title: "Проверка скачанного", Status: StepPending},
	}}
	go func() {
		defer close(finished)
		defer cancel()
		last := LocalBackup(runCtx, sess, spec, func(p Progress) {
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

// ReturnPrevious — «Вернуть 0.42.2» (кадры 7д, 7е).
func (w *Wizard) ReturnPrevious(ctx context.Context) ServiceResult {
	w.mu.Lock()
	if w.progress.Running {
		w.mu.Unlock()
		return ServiceResult{Message: "Сначала дождитесь окончания"}
	}
	if !w.aliveLocked(ctx) {
		if res := w.dialLocked(ctx); res.Status != StatusConnected {
			w.mu.Unlock()
			return ServiceResult{Message: "Связь с сервером оборвалась", Advice: "Подключитесь заново."}
		}
	}
	sess := w.session
	layout := w.layout()
	var from string
	start := true
	if w.state != nil {
		from = w.state.State.Version
		if m := w.state.State.Update; m != nil {
			from, start = m.From, m.Stopped || w.state.State.Running
		}
	}
	w.mu.Unlock()
	if from == "" {
		return ServiceResult{Message: "Неизвестно, какую версию возвращать"}
	}
	runCtx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	log, err := ReturnPreviousAt(runCtx, sess, layout, from, start)
	res := ServiceResult{OK: err == nil, Log: log}
	if err != nil {
		res.Message = "Вернуть не получилось"
		res.Advice = "Что ответил сервер — в «подробностях». Копия данных на месте: " + layout.Backups() + "/" + from + "."
	}
	w.mu.Lock()
	w.progress = Progress{}
	w.mu.Unlock()
	res.Page = w.ServerPage(ctx)
	return res
}
