package workshop

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/releasepages"
	"gitea.mixdep.ru/mix/wynd/internal/relver"
	"gitea.mixdep.ru/mix/wynd/internal/selfupdate"
)

// Самообновление Мастерской (план 45; кадры 10а–10в). Не молча: Мастерская
// только сообщает о новой версии, обновляет человек. Не сразу: выпуск
// предлагается через UpdateDelay после выхода — подменённый успеют заметить.
// Подпись — ключом владельца (Ed25519); открытая часть зашита в сборку
// (SigningKey), закрытая у владельца, не на GitHub. Без подписи не ставим.

// ReleasesURL — выпуски Мастерской: GitHub Releases открытого репозитория.
const ReleasesURL = "https://api.github.com/repos/mixeme/wynd/releases?per_page=100"

// ReleasesPage — страница выпусков для человека (10в, 7ж2).
const ReleasesPage = "https://github.com/mixeme/wynd/releases"

// AttestationsPage — удостоверения сборки репозитория: GitHub Actions,
// тег и происхождение файлов выпуска. Сюда ведут «проверить» на 12в и
// «Проверить сборку» в полосе обновления (план 78), а не страница выпуска.
const AttestationsPage = "https://github.com/mixeme/wynd/attestations"

// workshopTag — метка выпуска Мастерской: «workshop-v0.2.0».
const workshopTag = "workshop-v"

// UpdateDelay — через сколько после выхода предлагать (решение 2 плана 45:
// «через несколько дней»; три дня — мой выбор, не замер).
// До 1.0.0 отлёжка снята (решение владельца 2026-11-26): выпуск предлагается
// сразу после публикации. Вернуть 72 * time.Hour при выходе 1.0.0.
var UpdateDelay = time.Duration(0)

// SigningKey — открытый ключ подписи выпусков, base64; задаётся при сборке
// (-ldflags "-X …SigningKey=…"). Пусто — самообновление выключено.
var SigningKey = ""

// updateKind — чем обновляется эта сборка: exe Windows, AppImage или пакет
// .deb Linux. От этого зависит, какой файл выпуска скачивать и как его ставить
// (план 45, Linux-сборка).
type updateKind int

const (
	updateNone updateKind = iota
	updateExe
	updateAppImage
	updateDeb
)

// workshopExe — файл выпуска для Windows.
const workshopExe = "wynd-workshop.exe"

// SelfUpdate — что знает окно о новой Мастерской.
type SelfUpdate struct {
	Available bool     `json:"available"`
	Version   string   `json:"version,omitempty"`
	Notes     []string `json:"notes,omitempty"`
	// Attestation — страница удостоверения сборки на GitHub (10б, «проверить»).
	Attestation string `json:"attestation,omitempty"`
	fileURL     string
	sigURL      string
	kind        updateKind
	target      string
}

type ghRelease struct {
	TagName     string    `json:"tag_name"`
	Body        string    `json:"body"`
	Draft       bool      `json:"draft"`
	Prerelease  bool      `json:"prerelease"`
	PublishedAt time.Time `json:"published_at"`
	HTMLURL     string    `json:"html_url"`
	Assets      []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	} `json:"assets"`
}

// CheckSelfUpdate спрашивает GitHub, есть ли Мастерская новее current.
func CheckSelfUpdate(ctx context.Context, client *http.Client, current string, now time.Time) SelfUpdate {
	if SigningKey == "" {
		return SelfUpdate{}
	}
	kind, target := detectUpdateKind()
	if kind == updateNone {
		return SelfUpdate{}
	}
	return checkSelfUpdate(ctx, client, current, now, kind, target)
}

// checkSelfUpdate — общая часть без определения способа обновления: тесты
// страниц выпусков проверяют её на любом хосте, а не только на Windows.
func checkSelfUpdate(ctx context.Context, client *http.Client, current string, now time.Time, kind updateKind, target string) SelfUpdate {
	rels, err := selfUpdateReleases(ctx, client)
	if err != nil {
		return SelfUpdate{}
	}
	return pickRelease(rels, current, now, kind, target)
}

func selfUpdateReleases(ctx context.Context, client *http.Client) ([]ghRelease, error) {
	return releasepages.Collect(ctx, func(page int) ([]ghRelease, bool, error) {
		// Construct pages on the fixed API origin; never follow arbitrary Link URLs.
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s&page=%d", ReleasesURL, page), nil)
		if err != nil {
			return nil, false, err
		}
		req.Header.Set("Accept", "application/vnd.github+json")
		res, err := client.Do(req)
		if err != nil {
			return nil, false, err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return nil, false, fmt.Errorf("GitHub releases: HTTP %d", res.StatusCode)
		}
		var rows []ghRelease
		if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&rows); err != nil {
			return nil, false, err
		}
		return rows, strings.Contains(res.Header.Get("Link"), `rel="next"`), nil
	})
}

// matchesAsset — файл выпуска для этой сборки. Подписи сюда не попадают:
// «.sig» не оканчивается именем установочного файла.
func (k updateKind) matchesAsset(name string) bool {
	switch k {
	case updateExe:
		return name == workshopExe
	case updateAppImage:
		return strings.HasPrefix(name, "Wynd-Workshop-") && strings.HasSuffix(name, "-x86_64.AppImage")
	case updateDeb:
		return strings.HasPrefix(name, "wynd-workshop_") && strings.HasSuffix(name, "_amd64.deb")
	}
	return false
}

// updateKindFor — что подменять в этой сборке: AppImage, пакет .deb или exe.
// Отдельно от detectUpdateKind, чтобы проверять без запуска приложения и без
// настоящего dpkg (как у окна, план 69).
func updateKindFor(goos, appImage, exe string, dpkgOwns func(string) bool) (updateKind, string) {
	if goos == "linux" {
		if appImage != "" {
			return updateAppImage, appImage
		}
		if exe != "" && dpkgOwns != nil && dpkgOwns(exe) {
			return updateDeb, exe
		}
		return updateNone, ""
	}
	if exe != "" {
		return updateExe, exe
	}
	return updateNone, ""
}

func pickRelease(rels []ghRelease, current string, now time.Time, kind updateKind, target string) SelfUpdate {
	cur, _ := relver.Number(current)
	var best *ghRelease
	var bestN [3]int
	for i := range rels {
		r := &rels[i]
		v, ok := strings.CutPrefix(r.TagName, workshopTag)
		if !ok || r.Draft || r.Prerelease || now.Sub(r.PublishedAt) < UpdateDelay {
			continue
		}
		n, ok := relver.Number(v)
		if !ok || !relver.Less(cur, n) || best != nil && !relver.Less(bestN, n) {
			continue
		}
		// Выпуск без файла и подписи для этой сборки не предлагаем: иначе
		// максимальный тег с одним Windows-файлом скрывал бы более старый, но
		// пригодный Linux-выпуск (аудит 2026-11-29). Правило то же, что у окна.
		hasFile, hasSig := false, false
		for _, a := range r.Assets {
			if kind.matchesAsset(a.Name) {
				hasFile = true
			}
			if strings.HasSuffix(a.Name, ".sig") && kind.matchesAsset(strings.TrimSuffix(a.Name, ".sig")) {
				hasSig = true
			}
		}
		if !hasFile || !hasSig {
			continue
		}
		best, bestN = r, n
	}
	if best == nil {
		return SelfUpdate{}
	}
	up := SelfUpdate{
		Version:     strings.TrimPrefix(best.TagName, workshopTag),
		Attestation: AttestationsPage,
		kind:        kind,
		target:      target,
	}
	urls := make(map[string]string, len(best.Assets))
	for _, a := range best.Assets {
		urls[a.Name] = a.URL
	}
	for name, url := range urls {
		if kind.matchesAsset(name) {
			up.fileURL = url
			up.sigURL = urls[name+".sig"]
		}
	}
	for _, line := range strings.Split(best.Body, "\n") {
		if item, ok := strings.CutPrefix(strings.TrimSpace(line), "- "); ok {
			up.Notes = append(up.Notes, item)
		}
	}
	up.Available = up.fileURL != "" && up.sigURL != ""
	return up
}

// ErrBadSignature — подпись не сошлась (10в). Общий отказ самообновления
// всех программ Wynd.
var ErrBadSignature = selfupdate.ErrBadSignature

// VerifySignature проверяет подпись выпуска ключом key (base64).
func VerifySignature(key string, exe, sig []byte) error {
	return selfupdate.VerifySignature(key, exe, sig)
}

// UpdateProgress — ход скачивания обновления (общий тип selfupdate.Progress).
type UpdateProgress = selfupdate.Progress

// ApplySelfUpdate скачивает новую Мастерскую, проверяет подпись и ставит её
// на место: Windows — exe, Linux — AppImage или пакет .deb через pkexec.
// Возвращает путь, который запускать после обновления; прежний файл остаётся
// рядом (.old) до следующего запуска.
// progress (необязательный) получает ход скачивания для полосы обновления.
func ApplySelfUpdate(
	ctx context.Context,
	client *http.Client,
	up SelfUpdate,
	progress func(done, total int64),
) (string, error) {
	if !up.Available {
		return "", ErrBadSignature
	}
	switch up.kind {
	case updateExe:
		return selfupdate.Apply(ctx, client, SigningKey, up.fileURL, up.sigURL, progress)
	case updateAppImage:
		return selfupdate.ApplyTo(ctx, client, SigningKey, up.fileURL, up.sigURL, up.target, progress)
	case updateDeb:
		return applyDeb(ctx, client, up, progress)
	}
	return "", ErrBadSignature
}

// CleanOldSelf убирает прежнюю программу после обновления (при запуске).
// У AppImage это сам .AppImage рядом с ним, а не временный бинарник образа.
func CleanOldSelf() {
	if kind, target := detectUpdateKind(); kind == updateAppImage && target != "" {
		selfupdate.CleanOldSelfAt(target)
		return
	}
	selfupdate.CleanOldSelf()
}
