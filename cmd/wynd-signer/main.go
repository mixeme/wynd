//go:build dev || desktop || bindings

// «Wynd Подпись» (план 45, пункт 3а; кадры 12а–12д): окно, где владелец
// создаёт ключ подписи выпусков Wynd и подписывает их — Мастерскую и окно
// для компьютера (план 63). Отдельно от Мастерской: подпись нужна только
// тому, кто её выпускает, а ключ не должен жить в программе, которую раздают
// людям. Сами ключ и подпись — internal/signing (их же зовёт cmd/workshop-sign).
// Собирается scripts\build-signer.bat (`wails build`).
package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"gitea.mixdep.ru/mix/wynd/internal/signing"
)

//go:embed all:frontend/dist
var assets embed.FS

// Version — версия «Подписи»; та же, что в build/windows/info.json и
// wails.exe.manifest (равенство сверяет TestSignerBuildInfoVersion). Идёт
// в заголовок окна как «Wynd Подпись [X.Y.Z]», как у остальных окон.
const Version = "0.6.5"

// App — то, что окно может попросить (window.go.main.App.*). Пароль ключа
// дальше signing.Unlock не уходит и нигде не сохраняется.
type releaseBackend interface {
	Releases(context.Context) ([]signing.Release, error)
	FetchWithProgress(context.Context, string, func(signing.Progress)) (*signing.Check, error)
	SignAndPublishWithProgress(context.Context, *signing.Check, string, string, func(signing.Progress)) (bool, string, error)
	// PublishDraft — уже подписанный черновик без ключа и пароля: «Подписать всё».
	PublishDraft(context.Context, *signing.Check, func(signing.Progress)) (bool, error)
	ReleaseURL(string) string
}

type App struct {
	ctx      context.Context
	gh       releaseBackend
	emit     func(signing.Progress)
	emitItem func(BatchProgress)

	cancel        context.CancelFunc
	operationOnce sync.Once
	operationGate chan struct{}
	closed        bool
	check         *signing.Check
}

// ServiceStartup и ServiceShutdown — хуки Wails v3: приложение передаёт
// контекст, который отменяется при закрытии окна.
func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.ctx, a.cancel = context.WithCancel(ctx)
	return nil
}

func (a *App) acquireOperation(ctx context.Context) error {
	a.operationOnce.Do(func() { a.operationGate = make(chan struct{}, 1) })
	select {
	case a.operationGate <- struct{}{}:
		if err := ctx.Err(); err != nil {
			a.releaseOperation()
			return err
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
func (a *App) releaseOperation() { <-a.operationGate }

func (a *App) ServiceShutdown() error {
	if a.cancel != nil {
		a.cancel()
	}
	_ = a.acquireOperation(context.Background())
	defer a.releaseOperation()
	a.closed = true
	a.check.Close()
	a.check = nil
	return nil
}

// settings — что окно помнит на этом компьютере: где лежит ключ (12а, 12б),
// файл ключа Android и среда для aapt/zipalign/apksigner (план 65).
type settings struct {
	KeyPath string `json:"key_path"`
	// KeyStorePath — файл постоянного ключа Android (.p12).
	KeyStorePath string `json:"key_store_path"`
	// PushCertPath — куда «Подпись» выгрузила сертификат wynd-push.cert.pem;
	// по нему строка «Ключ Wynd Push» показывает, что ключ уже создан.
	PushCertPath string `json:"push_cert_path,omitempty"`
	// AndroidEnv — среда Android; пусто — D:\android-env (план 50).
	AndroidEnv string `json:"android_env,omitempty"`
}

// Пробы окна не трогают настоящие файлы владельца:
//
//	WYND_SIGNER_SETTINGS — файл настроек вместо %APPDATA%\Wynd\signer.json
//	WYND_SIGNER_PUB      — куда класть открытый ключ вместо репозитория
func settingsPath() string {
	if p := os.Getenv("WYND_SIGNER_SETTINGS"); p != "" {
		return p
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "Wynd", "signer.json")
}

func loadSettings() settings {
	var s settings
	if raw, err := os.ReadFile(settingsPath()); err == nil {
		_ = json.Unmarshal(raw, &s)
	}
	if s.KeyPath == "" {
		home, _ := os.UserHomeDir()
		// Там же, где его ищет scripts\sign-workshop.bat.
		s.KeyPath = filepath.Join(home, ".wynd", "workshop-signing.key")
	}
	if s.KeyStorePath == "" {
		// По умолчанию — постоянный ключ Android (план 50: ключ держит
		// владелец вне репозитория).
		s.KeyStorePath = `D:\Local\Git\myenv\wynd\wynd-android.p12`
	}
	return s
}

// saveSettings пишет настройки через временный файл: оборванная запись не
// оставляет полупустой signer.json. Ошибку возвращаем вызывающему — раньше
// недоступный профиль молча оставлял прежний путь, и выбор файла «не
// срабатывал» без объяснения (аудит 2026-11-29, № 6).
func saveSettings(s settings) error {
	p := settingsPath()
	if p == "" {
		return errors.New("не удалось определить каталог настроек")
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return fmt.Errorf("не удалось создать каталог настроек: %w", err)
	}
	raw, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return fmt.Errorf("не удалось подготовить настройки: %w", err)
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return fmt.Errorf("не удалось записать настройки: %w", err)
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("не удалось сохранить настройки: %w", err)
	}
	return nil
}

// repoRoot — папка репозитория Wynd: туда (signing-key.pub, общий ключ
// экосистемы) ложится открытый ключ, его коммитят. Ищем вверх от exe и от
// рабочей папки.
func repoRoot() string {
	var starts []string
	if exe, err := os.Executable(); err == nil {
		starts = append(starts, filepath.Dir(exe))
	}
	if wd, err := os.Getwd(); err == nil {
		starts = append(starts, wd)
	}
	for _, dir := range starts {
		for d := dir; ; {
			if raw, err := os.ReadFile(filepath.Join(d, "go.mod")); err == nil && strings.Contains(string(raw), "module gitea.mixdep.ru/mix/wynd\n") {
				return d
			}
			up := filepath.Dir(d)
			if up == d {
				break
			}
			d = up
		}
	}
	return ""
}

// State — с чего начать (12а или 12б) и как настроены ключи (план 65).
type State struct {
	KeyPath   string `json:"key_path"`
	KeyExists bool   `json:"key_exists"`
	// PubPath — куда ляжет открытый ключ; пусто — репозиторий не найден, и он
	// ляжет рядом с ключом (.pub).
	PubPath string `json:"pub_path"`
	// KeyStorePath — файл ключа Android; KeyStoreExists — он выбран и найден.
	KeyStorePath   string `json:"key_store_path"`
	KeyStoreExists bool   `json:"key_store_exists"`
	// PushCertPath — выгруженный сертификат Wynd Push; пусто — ключ ещё не
	// создавали (или сертификат не сохраняли через окно).
	PushCertPath string `json:"push_cert_path"`
}

func pubPath(keyPath string) string {
	if p := os.Getenv("WYND_SIGNER_PUB"); p != "" {
		return p
	}
	if root := repoRoot(); root != "" {
		return filepath.Join(root, "signing-key.pub")
	}
	return keyPath + ".pub"
}

func (a *App) State() State {
	s := loadSettings()
	_, err := os.Stat(s.KeyPath)
	storeExists := false
	if s.KeyStorePath != "" {
		if _, statErr := os.Stat(s.KeyStorePath); statErr == nil {
			storeExists = true
		}
	}
	return State{
		KeyPath: s.KeyPath, KeyExists: err == nil, PubPath: pubPath(s.KeyPath),
		KeyStorePath: s.KeyStorePath, KeyStoreExists: storeExists,
		PushCertPath: pushCertPath(s),
	}
}

// pushCertPath — выгруженный сертификат Wynd Push: сначала путь из настроек,
// иначе файл рядом с ключом (туда «Подпись» кладёт его без выбора места).
func pushCertPath(s settings) string {
	if s.PushCertPath != "" {
		if _, err := os.Stat(s.PushCertPath); err == nil {
			return s.PushCertPath
		}
	}
	if s.KeyStorePath == "" {
		return ""
	}
	beside := filepath.Join(filepath.Dir(s.KeyStorePath), "wynd-push.cert.pem")
	if _, err := os.Stat(beside); err == nil {
		return beside
	}
	return ""
}

// Version — номер для заголовка окна (тот же, что в свойствах exe).
func (a *App) Version() string { return Version }

// Отмена диалога в Wails v3 — ошибка внутренней библиотеки
// (internal/go-common-file-dialog: «cancelled by user»), а не пустой путь, как
// было в v2. Наружу её не отдаём: отмена — это отказ, а не сбой. Импортировать
// ту библиотеку нельзя (internal модуля Wails), поэтому сверяем текст.
func dialogCancelled(err error) bool {
	return err != nil && err.Error() == "cancelled by user"
}

// ChooseKeyPlace — где хранить новый ключ (12а).
func (a *App) ChooseKeyPlace(current string) (string, error) {
	p, err := application.Get().Dialog.SaveFileWithOptions(&application.SaveFileDialogOptions{
		Title: "Где хранить ключ", Directory: keyDialogDirectory(current), Filename: filepath.Base(current),
	}).PromptForSingleSelection()
	if dialogCancelled(err) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("Не удалось открыть окно выбора файла: %w", err)
	}
	return p, nil
}

// ChooseKey — другой файл ключа (12б: «другой»); выбранное окно запоминает.
func (a *App) ChooseKey() (State, error) {
	s := loadSettings()
	p, err := application.Get().Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		Title: "Файл ключа подписи", Directory: keyDialogDirectory(s.KeyPath),
	}).PromptForSingleSelection()
	if dialogCancelled(err) {
		return a.State(), nil
	}
	if err != nil {
		return State{}, fmt.Errorf("Не удалось открыть окно выбора файла: %w", err)
	}
	if p != "" {
		s.KeyPath = p
		if err := saveSettings(s); err != nil {
			return a.State(), fmt.Errorf("Файл выбран, но запомнить путь не удалось: %w", err)
		}
	}
	return a.State(), nil
}

// Wails не открывает диалог, если DefaultDirectory не существует. При первом
// запуске .wynd ещё нет; сохранённая папка также могла быть удалена. Предлагаем
// ближайшего существующего родителя, не создавая папок при выборе пути.
func keyDialogDirectory(keyPath string) string {
	for dir := filepath.Dir(keyPath); ; {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "" // Системный диалог сам выберет начальную папку.
		}
		dir = parent
	}
}

// Result — чем кончилось действие.
type Result struct {
	OK bool `json:"ok"`
	// WrongPassword — пароль ключа не подошёл (12в, 12д: «Пароль не подошёл»).
	WrongPassword bool   `json:"wrong_password,omitempty"`
	Message       string `json:"message,omitempty"`
	// Path — файл ключа (12а), подпись (12д).
	Path string `json:"path,omitempty"`
	// PubPath — куда записан открытый ключ (12а).
	PubPath   string         `json:"pub_path,omitempty"`
	Published bool           `json:"published,omitempty"`
	URL       string         `json:"url,omitempty"`
	Steps     []signing.Step `json:"steps,omitempty"`
	// Detail — готовый текст итога подписи для Android; у exe пусто.
	Detail string `json:"detail,omitempty"`
}

func fail(err error) Result {
	if errors.Is(err, signing.ErrWrongPassword) {
		return Result{WrongPassword: true, Message: "Пароль не подошёл"}
	}
	return Result{Message: err.Error()}
}

// CreateKey — «Создать ключ» (12а).
func (a *App) CreateKey(keyPath, pass string) Result {
	pub := pubPath(keyPath)
	if _, err := signing.Keygen(keyPath, pub, pass); err != nil {
		return fail(err)
	}
	s := loadSettings()
	s.KeyPath = keyPath
	if err := saveSettings(s); err != nil {
		// Ключ уже создан и существует: повтор «Создать» не нужен, второй
		// ключ не появится (Keygen пишет O_EXCL). Сообщаем обе части итога.
		return Result{OK: true, Path: keyPath, PubPath: pub,
			Message: fmt.Sprintf("Ключ создан, но запомнить путь не удалось: %v. Выберите файл ключа вручную.", err)}
	}
	return Result{OK: true, Path: keyPath, PubPath: pub}
}

// Releases — выпуски Мастерской (12б).
type Releases struct {
	OK       bool              `json:"ok"`
	Message  string            `json:"message,omitempty"`
	Releases []signing.Release `json:"releases"`
}

func (a *App) Releases() Releases {
	rels, err := a.gh.Releases(a.ctx)
	if err != nil {
		return Releases{Message: err.Error()}
	}
	return Releases{OK: true, Releases: rels}
}

// CheckRelease — проверки выпуска до пароля (12в).
func (a *App) CheckRelease(tag, requestID string) (*signing.Check, error) {
	if err := a.acquireOperation(a.ctx); err != nil {
		return nil, err
	}
	defer a.releaseOperation()
	if a.closed {
		return nil, errors.New("Приложение закрывается")
	}
	a.check.Close()
	a.check = nil
	checkID := rand.Text()
	c, err := a.gh.FetchWithProgress(a.ctx, tag, func(p signing.Progress) { p.CheckID = checkID; p.RequestID = requestID; a.reportProgress(p) })
	if err != nil {
		return nil, err
	}
	c.CheckID = checkID
	c.RequestID = requestID
	a.check = c
	return c, nil
}

func (a *App) reportProgress(p signing.Progress) {
	if a.ctx.Err() != nil {
		return
	}
	if a.emit != nil {
		a.emit(p)
		return
	}
	runtime := application.Get()
	if runtime == nil {
		return
	}
	runtime.Event.Emit("signer:progress", p)
}

// BatchProgress — итог одного выпуска прохода «Подписать всё», который окно
// получает не после всего прохода, а сразу после своего выпуска (замечание
// владельца 05.12.2026): строка экрана перестаёт показывать этап и получает
// свой значок, пока остальные ещё подписываются.
type BatchProgress struct {
	RequestID string    `json:"request_id"`
	Item      BatchItem `json:"item"`
}

// reportItem отдаёт окну итог по одному выпуску — тем же правилами, что и
// reportProgress: проба без окна и отсеивание чужих событий по заявке.
func (a *App) reportItem(p BatchProgress) {
	if a.ctx.Err() != nil {
		return
	}
	if a.emitItem != nil {
		a.emitItem(p)
		return
	}
	runtime := application.Get()
	if runtime == nil {
		return
	}
	runtime.Event.Emit("signer:batch-item", p)
}

// SignRelease — «Подписать и опубликовать» (12в → 12г).
func (a *App) SignRelease(checkID, tag, requestID, pass string) Result {
	if err := a.acquireOperation(a.ctx); err != nil {
		return fail(err)
	}
	defer a.releaseOperation()
	c := a.check
	if a.closed || c == nil || c.CheckID != checkID || c.Tag != tag || c.Problem != "" {
		return Result{Message: "Проверка выпуска устарела. Проверьте выпуск заново"}
	}
	var steps []signing.Step
	// Файл ключа свой у каждой программы: у Android это keystore (.p12),
	// у остальных — общий ключ экосистемы. Выбирает окно по продукту из Go.
	keyPath := loadSettings().KeyPath
	if c.Product == signing.ProductAndroid || c.Product == signing.ProductPush {
		keyPath = loadSettings().KeyStorePath
	}
	published, detail, err := a.gh.SignAndPublishWithProgress(a.ctx, c, keyPath, pass, func(p signing.Progress) {
		p.CheckID = checkID
		p.RequestID = requestID
		steps = p.Steps
		a.reportProgress(p)
	})
	if err != nil {
		res := fail(err)
		res.Steps = steps
		return res
	}
	c.Close()
	a.check = nil
	return Result{OK: true, Published: published, URL: a.gh.ReleaseURL(c.Tag), Steps: steps, Detail: detail}
}

// BatchItem — итог «Подписать всё» по одному выпуску.
type BatchItem struct {
	Tag string `json:"tag"`
	// OK — нужное действие выполнено: подпись поставлена или проверена,
	// выпуск опубликован либо остался черновиком без «Что нового».
	OK bool `json:"ok"`
	// Signed — подпись поставлена этим прогоном.
	Signed bool `json:"signed,omitempty"`
	// Verified — подпись уже лежала в выпуске: её проверили, а не ставили.
	Verified bool `json:"verified,omitempty"`
	// Published — выпуск опубликован (или уже был опубликован).
	Published bool `json:"published,omitempty"`
	// Skipped — выпуск не трогали: уже опубликован, не подошёл пароль или
	// приложение закрывается.
	Skipped bool `json:"skipped,omitempty"`
	// WrongPassword — пароль не подошёл к ключу этого выпуска.
	WrongPassword bool           `json:"wrong_password,omitempty"`
	Message       string         `json:"message,omitempty"`
	Detail        string         `json:"detail,omitempty"`
	Steps         []signing.Step `json:"steps,omitempty"`
	URL           string         `json:"url,omitempty"`
}

// BatchResult — итог «Подписать всё»: строки по выпускам и сводка для окна.
type BatchResult struct {
	OK        bool        `json:"ok"`
	Message   string      `json:"message,omitempty"`
	Items     []BatchItem `json:"items"`
	Signed    int         `json:"signed"`
	Verified  int         `json:"verified"`
	Published int         `json:"published"`
	Failed    int         `json:"failed"`
	Skipped   int         `json:"skipped"`
}

// SignAll — «Подписать всё»: по очереди проверяет черновики, подписывает
// неподписанные и публикует уже подписанные. Пароль один на все ключи
// (решение владельца 2026-11-30): если он не подошёл к одному ключу,
// остальные выпуски этого ключа пропускаются, а выпуски другого ключа
// продолжаются — их подпись не зависит от чужого пароля. Уже подписанный
// выпуск ключа и пароля не требует: подпись сверяется с ключом из тега.
func (a *App) SignAll(tags []string, pass, requestID string) BatchResult {
	res := BatchResult{Items: make([]BatchItem, 0, len(tags))}
	if err := a.acquireOperation(a.ctx); err != nil {
		res.Message = err.Error()
		return res
	}
	defer a.releaseOperation()
	if a.closed {
		res.Message = "Приложение закрывается"
		return res
	}
	res.OK = true
	s := loadSettings()
	wrongKey := map[string]bool{}
	for _, tag := range tags {
		if a.ctx.Err() != nil {
			// Закрытие окна обрывает проход: что не успели — не трогаем.
			res.Items = append(res.Items, BatchItem{Tag: tag, Skipped: true, Message: "Приложение закрывается"})
			res.Skipped++
			continue
		}
		item := a.signAllOne(tag, pass, requestID, s, wrongKey)
		// Итог уходит окну сразу после своего выпуска: галочка строки не
		// ждёт, пока пройдут остальные.
		a.reportItem(BatchProgress{RequestID: requestID, Item: item})
		res.Items = append(res.Items, item)
		switch {
		case item.Skipped:
			res.Skipped++
		case !item.OK:
			res.Failed++
		}
		if item.Signed {
			res.Signed++
		}
		if item.Verified {
			res.Verified++
		}
		if item.Published {
			res.Published++
		}
	}
	return res
}

// signAllOne проходит один выпуск «Подписать всё»: проверка, затем подпись
// или публикация уже подписанного. Ошибка одного выпуска не останавливает
// остальные; неверный пароль запоминается по ключу, чтобы не повторять его
// на каждом выпуске той же группы.
func (a *App) signAllOne(tag, pass, requestID string, s settings, wrongKey map[string]bool) BatchItem {
	item := BatchItem{Tag: tag, URL: a.gh.ReleaseURL(tag)}
	checkID := rand.Text()
	report := func(p signing.Progress) {
		p.CheckID = checkID
		p.RequestID = requestID
		a.reportProgress(p)
	}
	c, err := a.gh.FetchWithProgress(a.ctx, tag, report)
	if err != nil {
		item.Message = err.Error()
		return item
	}
	defer c.Close()
	item.Steps = c.Steps
	if c.Problem != "" {
		item.Message = c.Problem + ". Такой выпуск подписывать нельзя."
		return item
	}
	if !c.Draft {
		// Черновик опубликовали, пока шёл проход: второй раз не трогаем.
		item.OK, item.Published = true, true
		item.Message = "уже опубликован"
		return item
	}
	// Файл ключа свой у каждой программы, как и в SignRelease.
	keyPath := s.KeyPath
	if c.Product == signing.ProductAndroid || c.Product == signing.ProductPush {
		keyPath = s.KeyStorePath
	}
	if c.Signed {
		// Подпись уже в выпуске: её достаточно проверить и опубликовать.
		if c.Product == signing.ProductAndroid || c.Product == signing.ProductPush {
			published, detail, err := a.gh.SignAndPublishWithProgress(a.ctx, c, keyPath, pass, report)
			if err != nil {
				item.Message = err.Error()
				return item
			}
			item.OK, item.Verified, item.Published, item.Detail = true, true, published, detail
			if !published {
				item.Message = c.PublishNote
				if item.Message == "" {
					item.Message = "Подпись проверена, но выпуск остался черновиком: нет текста «Что нового»"
				}
			}
			return item
		}
		published, err := a.gh.PublishDraft(a.ctx, c, report)
		if err != nil {
			item.Message = err.Error()
			return item
		}
		item.OK, item.Verified, item.Published = true, true, published
		if !published {
			item.Message = "Подпись проверена, но выпуск остался черновиком: нет раздела «Что нового»"
		}
		return item
	}
	if wrongKey[keyPath] {
		item.Skipped = true
		item.Message = "Пароль этого ключа не подошёл — выпуск не подписан"
		return item
	}
	if pass == "" {
		item.Message = "Не введён пароль ключа"
		return item
	}
	published, detail, err := a.gh.SignAndPublishWithProgress(a.ctx, c, keyPath, pass, report)
	if err != nil {
		if errors.Is(err, signing.ErrWrongPassword) {
			item.WrongPassword = true
			wrongKey[keyPath] = true
		}
		item.Message = err.Error()
		return item
	}
	item.OK, item.Signed, item.Published, item.Detail = true, true, published, detail
	return item
}

// ChooseKeystore — файл ключа Android (план 65): на экране «Ключи» или на
// экране Android-выпуска; выбор окно запоминает.
func (a *App) ChooseKeystore() (State, error) {
	s := loadSettings()
	p, err := application.Get().Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		Title: "Файл ключа Android", Directory: keyDialogDirectory(s.KeyStorePath),
		Filters: []application.FileFilter{{DisplayName: "Ключ Android (*.p12)", Pattern: "*.p12"}},
	}).PromptForSingleSelection()
	if dialogCancelled(err) {
		return a.State(), nil
	}
	if err != nil {
		return State{}, fmt.Errorf("Не удалось открыть окно выбора файла: %w", err)
	}
	if p != "" {
		s.KeyStorePath = p
		if err := saveSettings(s); err != nil {
			return a.State(), fmt.Errorf("Файл ключа выбран, но запомнить путь не удалось: %w", err)
		}
	}
	return a.State(), nil
}

// ChooseKeystorePlace — куда сохранить новый ключ Android (кадр 5 плана 65).
func (a *App) ChooseKeystorePlace(current string) (string, error) {
	p, err := application.Get().Dialog.SaveFileWithOptions(&application.SaveFileDialogOptions{
		Title: "Где хранить ключ Android", Directory: keyDialogDirectory(current), Filename: filepath.Base(current),
	}).PromptForSingleSelection()
	if dialogCancelled(err) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("Не удалось открыть окно выбора файла: %w", err)
	}
	return p, nil
}

// CreateKeystore — создать ключ Android (кадр 5): keytool из среды Android,
// те же параметры, что в scripts\new-android-signing-key.ps1.
func (a *App) CreateKeystore(keyPath, pass string) Result {
	if keyPath == "" {
		return Result{Message: "Укажите, где хранить ключ"}
	}
	if _, err := os.Stat(keyPath); err == nil {
		return Result{Message: "Файл ключа уже есть — не перезаписываю: прежний ключ пропал бы, а с ним обновления уже установленных приложений"}
	}
	if err := signing.CreateAndroidKey(loadSettings().AndroidEnv, keyPath, pass); err != nil {
		return fail(err)
	}
	s := loadSettings()
	s.KeyStorePath = keyPath
	if err := saveSettings(s); err != nil {
		return Result{OK: true, Path: keyPath,
			Message: fmt.Sprintf("Ключ создан, но запомнить путь не удалось: %v. Выберите файл ключа вручную.", err)}
	}
	return Result{OK: true, Path: keyPath}
}

// CreatePushKeystore — добавить ключ Wynd Push (alias wynd-push) в выбранный
// keystore и выгрузить его сертификат для тега форка wynd-push: владелец не
// вводит keytool в консоли. Файл keystore может уже существовать: у основного
// Android свой alias. Повторный запуск доделывает выгрузку сертификата.
func (a *App) CreatePushKeystore(keyPath, pass string) Result {
	if keyPath == "" {
		return Result{Message: "Укажите, где хранить ключ"}
	}
	env := loadSettings().AndroidEnv
	out, err := application.Get().Dialog.SaveFileWithOptions(&application.SaveFileDialogOptions{
		Title: "Сертификат Wynd Push: куда сохранить",
		Directory: keyDialogDirectory(keyPath), Filename: "wynd-push.cert.pem",
	}).PromptForSingleSelection()
	if dialogCancelled(err) {
		// Без выбора кладём рядом с ключом: путь будет в сообщении.
		out = filepath.Join(filepath.Dir(keyPath), "wynd-push.cert.pem")
	} else if err != nil {
		return fail(fmt.Errorf("Не удалось открыть окно выбора файла: %w", err))
	}
	// Alias может быть уже создан (прежний запуск): тогда ключ не трогаем.
	created := false
	if err := signing.ExportAndroidCert(env, keyPath, pass, "wynd-push", out); err != nil {
		if err := signing.CreateAndroidKeyAlias(env, keyPath, pass, "wynd-push", "CN=Wynd Push"); err != nil {
			return fail(err)
		}
		created = true
		if err := signing.ExportAndroidCert(env, keyPath, pass, "wynd-push", out); err != nil {
			return Result{OK: true, Path: keyPath,
				Message: fmt.Sprintf("Ключ создан, но сертификат не выгружен: %v", err)}
		}
	}
	note := "Ключ создан. "
	if !created {
		note = "Ключ уже был создан. "
	}
	note += fmt.Sprintf("Сертификат сохранён: %s — это файл android/wynd-push.cert.pem для репозитория wynd-push.", out)
	s := loadSettings()
	s.KeyStorePath = keyPath
	s.PushCertPath = out
	if err := saveSettings(s); err != nil {
		return Result{OK: true, Path: keyPath,
			Message: fmt.Sprintf("%s Путь не запомнился: %v. Выберите файл ключа вручную.", note, err)}
	}
	return Result{OK: true, Path: keyPath, Message: note}
}

// PickExe — «Подписать файл на этом компьютере» (12б).
func (a *App) PickExe() string {
	p, _ := application.Get().Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		Title: "Что подписать", Filters: []application.FileFilter{{DisplayName: "Программа (*.exe)", Pattern: "*.exe"}},
	}).PromptForSingleSelection()
	return p
}

// FileSize — размер выбранного файла.
func (a *App) FileSize(path string) int64 {
	if st, err := os.Stat(path); err == nil {
		return st.Size()
	}
	return 0
}

// SignFile — подписать выбранный exe (→ 12д). Проверка — открытым ключом из
// репозитория, если он там есть, иначе своим.
func (a *App) SignFile(path, pass string) Result {
	pub := ""
	if raw, err := os.ReadFile(pubPath(loadSettings().KeyPath)); err == nil {
		pub = strings.TrimSpace(string(raw))
	}
	sig, err := signing.SignFile(loadSettings().KeyPath, pass, path, pub)
	if err != nil {
		return fail(err)
	}
	return Result{OK: true, Path: sig}
}

// OpenLink — страница выпуска в браузере (12г).
func (a *App) OpenLink(url string) {
	if strings.HasPrefix(url, "https://github.com/") {
		_ = application.Get().Browser.OpenURL(url)
	}
}

// ShowInFolder — «Показать в папке» (12д).
func (a *App) ShowInFolder(path string) {
	_ = exec.Command("explorer", "/select,", path).Start()
}

func main() {
	backend := &App{gh: signing.GitHub{Repo: "mixeme/wynd", AndroidEnv: loadSettings().AndroidEnv}}
	app := application.New(application.Options{
		Name:        "wynd-signer",
		Description: "Подпись выпусков Wynd",
		Services:    []application.Service{application.NewService(backend)},
		Assets:      application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
	})
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Wynd Подпись [" + Version + "]",
		Width:            640,
		Height:           560,
		MinWidth:         560,
		MinHeight:        480,
		BackgroundColour: application.NewRGB(0xF4, 0xF0, 0xE9),
		Frameless:        true,
		URL:              "/",
	})
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
