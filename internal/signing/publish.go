package signing

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"gitea.mixdep.ru/mix/wynd/internal/workshop"
)

// PublishDraft снимает отметку черновика с уже подписанного выпуска: ключ и
// пароль не нужны. Подпись, лежащая в выпуске, сверяется с открытым ключом
// тега (у старых сборок его в теге нет — тогда сверка невозможна, об этом
// говорит этап). Текст берётся из «Что нового» в репозитории на теге: без
// него черновик остаётся черновиком — так же решает и обычная подпись.
// Нужен «Подписать всё» (окно «Wynd Подпись»): уже подписанный черновик
// проверяется и публикуется без повторной подписи.
func (g GitHub) PublishDraft(ctx context.Context, c *Check, report func(Progress)) (published bool, err error) {
	p := newProgress(c.Tag, "sign", report,
		Step{ID: "release", Title: "Проверяем состояние выпуска"},
		Step{ID: "signature", Title: "Проверяем подпись в выпуске"},
		Step{ID: "publish", Title: "Публикуем выпуск"},
	)
	defer func() {
		if err != nil {
			p.fail()
		}
	}()
	p.start("release")
	if c.Problem != "" {
		return false, errors.New(c.Problem)
	}
	// Состояние читаем заново: за время проверки черновик могли опубликовать.
	draft, err := g.isDraft(ctx, c.Tag)
	if err != nil {
		return false, err
	}
	if !draft {
		// Уже опубликован: второй раз не трогаем и ничего не загружаем.
		p.done("release", "уже опубликован")
		p.done("signature", "")
		p.done("publish", "")
		return true, nil
	}
	p.done("release", "")
	p.start("signature")
	note := ""
	if c.PubKey == "" {
		note = "открытого ключа в теге нет — подпись не сверена"
	} else if err := g.verifyReleaseSig(ctx, c); err != nil {
		return false, err
	}
	p.done("signature", note)
	if c.Notes == "" {
		// Текста версии нет: не публикуем (как и после обычной подписи).
		return false, nil
	}
	p.start("publish")
	notes := filepath.Join(c.dir, "notes.md")
	if err := os.WriteFile(notes, []byte(c.Notes+"\n"), 0o644); err != nil {
		return false, err
	}
	if _, err := g.gh(ctx, "release", "edit", c.Tag, "-R", g.Repo, "--notes-file", notes, "--draft=false"); err != nil {
		return false, fmt.Errorf("опубликовать выпуск не получилось: %w", err)
	}
	p.done("publish", "")
	return true, nil
}

// verifyReleaseSig сверяет подпись, лежащую в выпуске, с открытым ключом
// тега. Скачанный exe уже проверен по сумме и удостоверению сборки в Fetch,
// поэтому отдельно его не перепроверяем.
func (g GitHub) verifyReleaseSig(ctx context.Context, c *Check) error {
	name := filepath.Base(c.exe) + ".sig"
	if _, err := g.gh(ctx, "release", "download", c.Tag, "-R", g.Repo, "-D", c.dir, "-p", name, "--clobber"); err != nil {
		return fmt.Errorf("скачать подпись выпуска не получилось: %w", err)
	}
	data, err := os.ReadFile(c.exe)
	if err != nil {
		return err
	}
	sig, err := os.ReadFile(filepath.Join(c.dir, name))
	if err != nil {
		return err
	}
	if err := workshop.VerifySignature(c.PubKey, data, sig); err != nil {
		return errors.New("подпись в выпуске не сходится с открытым ключом из тега")
	}
	return nil
}
