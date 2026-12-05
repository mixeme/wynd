//go:build dev || desktop || bindings

package main

import (
	"context"
	"errors"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/signing"
)

// fakeReleaseBackend отвечает за GitHub и ключи: проверяем правила прохода
// «Подписать всё», не трогая ни сеть, ни файлы владельца.
type fakeReleaseBackend struct {
	checks       map[string]*signing.Check
	sign         func(tag, keyPath, pass string) (bool, string, error)
	publish      func(tag string) (bool, error)
	signCalls    []string
	publishCalls []string
}

func (f *fakeReleaseBackend) Releases(context.Context) ([]signing.Release, error) {
	return nil, nil
}

func (f *fakeReleaseBackend) FetchWithProgress(_ context.Context, tag string, report func(signing.Progress)) (*signing.Check, error) {
	c := f.checks[tag]
	if c == nil {
		return nil, errors.New("нет такого выпуска")
	}
	if report != nil {
		report(signing.Progress{Tag: tag, Phase: "check", Steps: []signing.Step{
			{ID: "release", Title: "Получаем сведения о выпуске", Status: "done"},
		}})
	}
	return c, nil
}

func (f *fakeReleaseBackend) SignAndPublishWithProgress(_ context.Context, c *signing.Check, keyPath, pass string, report func(signing.Progress)) (bool, string, error) {
	f.signCalls = append(f.signCalls, c.Tag+"|"+keyPath)
	if report != nil {
		report(signing.Progress{Tag: c.Tag, Phase: "sign", Steps: []signing.Step{
			{ID: "signature", Title: "Подписываем и проверяем подпись", Status: "done"},
		}})
	}
	if f.sign != nil {
		return f.sign(c.Tag, keyPath, pass)
	}
	return true, "", nil
}

func (f *fakeReleaseBackend) PublishDraft(_ context.Context, c *signing.Check, report func(signing.Progress)) (bool, error) {
	f.publishCalls = append(f.publishCalls, c.Tag)
	if report != nil {
		report(signing.Progress{Tag: c.Tag, Phase: "sign", Steps: []signing.Step{
			{ID: "signature", Title: "Проверяем подпись в выпуске", Status: "done"},
		}})
	}
	if f.publish != nil {
		return f.publish(c.Tag)
	}
	return true, nil
}

func (f *fakeReleaseBackend) ReleaseURL(tag string) string { return "https://example.invalid/" + tag }

func newBatchApp(f *fakeReleaseBackend) *App {
	ctx, cancel := context.WithCancel(context.Background())
	return &App{ctx: ctx, cancel: cancel, gh: f, emit: func(signing.Progress) {}}
}

// check собирает выпуск для прохода: черновик, подпись уже в нём или нет.
func check(tag, product string, draft, signed bool) *signing.Check {
	return &signing.Check{Tag: tag, Product: product, Name: product, Draft: draft, Signed: signed}
}

// Неверный пароль одного ключа не отменяет выпуски другого: тот же ключ
// дальше не пробуем, keystore Android подписывается своим паролем.
func TestSignAllStopsOneKeyOnWrongPassword(t *testing.T) {
	f := &fakeReleaseBackend{
		checks: map[string]*signing.Check{
			"workshop-v1.0.0": check("workshop-v1.0.0", signing.ProductWorkshop, true, false),
			"desktop-v1.0.0":  check("desktop-v1.0.0", signing.ProductDesktop, true, false),
			"android-v1.0.0":  check("android-v1.0.0", signing.ProductAndroid, true, false),
		},
		sign: func(tag, keyPath, pass string) (bool, string, error) {
			if tag == "workshop-v1.0.0" {
				return false, "", signing.ErrWrongPassword
			}
			return true, "", nil
		},
	}
	app := newBatchApp(f)
	res := app.SignAll([]string{"workshop-v1.0.0", "desktop-v1.0.0", "android-v1.0.0"}, "pass", "req")

	if len(res.Items) != 3 {
		t.Fatalf("строк %d, ожидалось 3", len(res.Items))
	}
	if !res.Items[0].WrongPassword || res.Items[0].OK {
		t.Fatalf("первый выпуск: %+v, ожидался отказ пароля", res.Items[0])
	}
	// Настольный — тот же общий ключ: пароль уже не подошёл, повторять незачем.
	if !res.Items[1].Skipped || res.Items[1].OK {
		t.Fatalf("второй выпуск: %+v, ожидался пропуск", res.Items[1])
	}
	// Android — свой ключ: проход продолжается.
	if !res.Items[2].OK || !res.Items[2].Signed || !res.Items[2].Published {
		t.Fatalf("третий выпуск: %+v, ожидалась подпись", res.Items[2])
	}
	if res.Failed != 1 || res.Skipped != 1 || res.Signed != 1 || res.Published != 1 {
		t.Fatalf("сводка %+v", res)
	}
	if len(f.signCalls) != 2 {
		t.Fatalf("попыток подписи %d, ожидалось 2 (Настольный пропущен)", len(f.signCalls))
	}
}

// Уже подписанный черновик проверяется и публикуется без ключа и пароля.
func TestSignAllPublishesSignedDraftWithoutPassword(t *testing.T) {
	f := &fakeReleaseBackend{
		checks: map[string]*signing.Check{
			"desktop-v1.0.0": check("desktop-v1.0.0", signing.ProductDesktop, true, true),
		},
	}
	app := newBatchApp(f)
	res := app.SignAll([]string{"desktop-v1.0.0"}, "", "req")

	if len(res.Items) != 1 {
		t.Fatalf("строк %d, ожидалось 1", len(res.Items))
	}
	item := res.Items[0]
	if !item.OK || !item.Verified || !item.Published || item.Signed {
		t.Fatalf("строка %+v, ожидалась проверенная и опубликованная подпись", item)
	}
	if len(f.signCalls) != 0 {
		t.Fatalf("подпись трогали: %v", f.signCalls)
	}
	if len(f.publishCalls) != 1 || f.publishCalls[0] != "desktop-v1.0.0" {
		t.Fatalf("публикации %v", f.publishCalls)
	}
}

// Опубликованный выпуск, попавший в список, не подписываем и не публикуем.
func TestSignAllSkipsPublishedRelease(t *testing.T) {
	f := &fakeReleaseBackend{
		checks: map[string]*signing.Check{
			"desktop-v1.0.0": check("desktop-v1.0.0", signing.ProductDesktop, false, true),
		},
	}
	app := newBatchApp(f)
	res := app.SignAll([]string{"desktop-v1.0.0"}, "pass", "req")

	if len(res.Items) != 1 || !res.Items[0].OK || !res.Items[0].Published || res.Items[0].Message != "уже опубликован" {
		t.Fatalf("строка %+v", res.Items)
	}
	if len(f.signCalls) != 0 || len(f.publishCalls) != 0 {
		t.Fatalf("выпуск трогали: подпись %v, публикация %v", f.signCalls, f.publishCalls)
	}
}

// Без пароля проход не подписывает, но и не падает: строка объясняет причину.
func TestSignAllWithoutPassword(t *testing.T) {
	f := &fakeReleaseBackend{
		checks: map[string]*signing.Check{
			"workshop-v1.0.0": check("workshop-v1.0.0", signing.ProductWorkshop, true, false),
		},
	}
	app := newBatchApp(f)
	res := app.SignAll([]string{"workshop-v1.0.0"}, "", "req")

	if len(res.Items) != 1 || res.Items[0].OK || res.Items[0].Message != "Не введён пароль ключа" {
		t.Fatalf("строка %+v", res.Items)
	}
	if len(f.signCalls) != 0 {
		t.Fatalf("подпись трогали: %v", f.signCalls)
	}
}

// Сообщения о ходе несут заявку прохода: окно отсеивает по ней чужие события.
func TestSignAllProgressCarriesRequest(t *testing.T) {
	f := &fakeReleaseBackend{
		checks: map[string]*signing.Check{
			"workshop-v1.0.0": check("workshop-v1.0.0", signing.ProductWorkshop, true, false),
		},
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var seen []signing.Progress
	app := &App{ctx: ctx, cancel: cancel, gh: f, emit: func(p signing.Progress) { seen = append(seen, p) }}
	app.SignAll([]string{"workshop-v1.0.0"}, "pass", "req-42")

	if len(seen) == 0 {
		t.Fatal("о ходе ничего не сообщено")
	}
	for _, p := range seen {
		if p.RequestID != "req-42" {
			t.Fatalf("заявка %q, ожидалась req-42", p.RequestID)
		}
		if p.CheckID == "" {
			t.Fatal("у сообщения нет опознавателя проверки")
		}
		if p.Tag != "workshop-v1.0.0" {
			t.Fatalf("тег %q", p.Tag)
		}
	}
}

// Итог по выпуску уходит окну во время прохода, а не после него: строка
// экрана получает галочку сразу после своего выпуска, пока подписывается
// следующий (замечание владельца 05.12.2026).
func TestSignAllReportsEachItemDuringPass(t *testing.T) {
	f := &fakeReleaseBackend{
		checks: map[string]*signing.Check{
			"desktop-v1.0.0":  check("desktop-v1.0.0", signing.ProductDesktop, true, false),
			"workshop-v1.0.0": check("workshop-v1.0.0", signing.ProductWorkshop, true, false),
		},
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var seen []BatchProgress
	app := &App{
		ctx: ctx, cancel: cancel, gh: f,
		emit:     func(signing.Progress) {},
		emitItem: func(p BatchProgress) { seen = append(seen, p) },
	}
	// Пока подписывается второй выпуск, итог первого уже у окна.
	f.sign = func(tag, keyPath, pass string) (bool, string, error) {
		if tag == "workshop-v1.0.0" && len(seen) != 1 {
			t.Errorf("итогов у окна %d на подписи второго выпуска, ожидался 1", len(seen))
		}
		return true, "", nil
	}
	res := app.SignAll([]string{"desktop-v1.0.0", "workshop-v1.0.0"}, "pass", "req-7")

	if len(seen) != 2 {
		t.Fatalf("итогов у окна %d, ожидалось 2", len(seen))
	}
	for i, want := range []string{"desktop-v1.0.0", "workshop-v1.0.0"} {
		if seen[i].RequestID != "req-7" {
			t.Fatalf("итог %d: заявка %q, ожидалась req-7", i, seen[i].RequestID)
		}
		if seen[i].Item.Tag != want || !seen[i].Item.OK {
			t.Fatalf("итог %d: %+v, ожидался успешный %s", i, seen[i].Item, want)
		}
		got, final := seen[i].Item, res.Items[i]
		if got.Tag != final.Tag || got.OK != final.OK || got.Signed != final.Signed || got.Published != final.Published || got.Message != final.Message {
			t.Fatalf("итог %d расходится с итогом ответа: %+v против %+v", i, got, final)
		}
	}
}
