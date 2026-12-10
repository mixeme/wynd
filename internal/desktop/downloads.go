package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Папка загрузок окна (план 84). Клиент при «Скачать» зовёт оболочку; она
// качает файл через тот же выбранный сервер и токен сессии, что и «Копии по
// расписанию», и кладёт его в свою папку — без диалога «куда сохранить»,
// если человек не включил «Спрашивать, куда сохранять».
//
// Wails v3.1.0 не перехватывает скачивания WebView2, поэтому скачивание идёт
// через оболочку, а не браузерным путём окна.

// DownloadConfig — настройки папки загрузок (downloads.json в папке окна).
type DownloadConfig struct {
	// Folder — куда сохранять; пусто — системная папка загрузок.
	Folder string `json:"folder,omitempty"`
	// Ask — каждый раз спрашивать, куда сохранить.
	Ask bool `json:"ask,omitempty"`
}

func DefaultDownloadConfig() DownloadConfig {
	return DownloadConfig{}
}

// NormalizeDownloadConfig проверяет форму: папка либо пуста (умолчание),
// либо существующий каталог.
func NormalizeDownloadConfig(cfg DownloadConfig) (DownloadConfig, error) {
	cfg.Folder = strings.TrimSpace(cfg.Folder)
	if cfg.Folder == "" {
		return cfg, nil
	}
	info, err := os.Stat(cfg.Folder)
	if err != nil {
		return DownloadConfig{}, errors.New("downloads: папка не найдена")
	}
	if !info.IsDir() {
		return DownloadConfig{}, errors.New("downloads: это не папка")
	}
	return cfg, nil
}

// downloadNameLimit — предел имени файла в байтах (меньше лимита ФС).
const downloadNameLimit = 180

// safeDownloadName приводит имя из заголовка или подсказки клиента к
// безопасному имени файла: без путей, управляющих символов и пустого имени.
func safeDownloadName(name string) string {
	name = strings.TrimSpace(name)
	// Отбрасываем каталог, если пришёл путь.
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		name = name[i+1:]
	}
	// Запрещённые в Windows символы и управляющие.
	clean := make([]rune, 0, len(name))
	for _, r := range name {
		switch r {
		case '<', '>', ':', '"', '/', '\\', '|', '?', '*':
			clean = append(clean, '_')
		default:
			if r < 0x20 || r == 0x7f {
				clean = append(clean, '_')
				continue
			}
			clean = append(clean, r)
		}
	}
	name = strings.TrimSpace(string(clean))
	name = strings.Trim(name, ".")
	if name == "" || name == "_" {
		name = "wynd-file"
	}
	if len(name) > downloadNameLimit {
		ext := filepath.Ext(name)
		if len(ext) > 20 {
			ext = ""
		}
		keep := downloadNameLimit - len(ext)
		if keep < 1 {
			keep = 1
		}
		name = name[:keep] + ext
	}
	return name
}

// nameFromDisposition достаёт имя файла из Content-Disposition (RFC 6266:
// filename*=UTF-8''… или filename="…"). Пусто — заголовок бесполезен.
func nameFromDisposition(value string) string {
	if value == "" {
		return ""
	}
	_, params, err := mime.ParseMediaType(value)
	if err != nil {
		return ""
	}
	if name := params["filename"]; name != "" {
		return name
	}
	return ""
}

// uniqueDownloadPath подбирает путь, не затирая существующий файл:
// «имя (2).ext», «имя (3).ext».
func uniqueDownloadPath(folder, name string) string {
	path := filepath.Join(folder, name)
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return path
	}
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 2; i < 1000; i++ {
		candidate := filepath.Join(folder, fmt.Sprintf("%s (%d)%s", base, i, ext))
		if _, err := os.Stat(candidate); errors.Is(err, os.ErrNotExist) {
			return candidate
		}
	}
	return filepath.Join(folder, fmt.Sprintf("%s-%d%s", base, time.Now().UnixNano(), ext))
}

// SaveDownload скачивает файл по адресу сервера и кладёт его в папку.
// Возвращает путь сохранённого файла. target — адрес на выбранном сервере
// (абсолютный https://… или путь /api/v1/…); чужие адреса отклоняются.
func SaveDownload(ctx context.Context, client *http.Client, origin, token, folder, target, suggested string) (string, error) {
	if folder == "" {
		return "", errors.New("downloads: папка не выбрана")
	}
	u, err := downloadTarget(origin, target)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("downloads: сервер ответил %d", res.StatusCode)
	}
	name := nameFromDisposition(res.Header.Get("Content-Disposition"))
	if name == "" {
		name = suggested
	}
	if name == "" {
		name = filepath.Base(u.Path)
	}
	name = safeDownloadName(name)
	if err := os.MkdirAll(folder, 0o700); err != nil {
		return "", err
	}
	path := uniqueDownloadPath(folder, name)
	tmp := path + ".part"
	file, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	_, copyErr := io.Copy(file, res.Body)
	closeErr := file.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(tmp)
		if copyErr != nil {
			return "", copyErr
		}
		return "", closeErr
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	return path, nil
}

// SaveDownloadTo скачивает файл по адресу сервера и кладёт его по точному
// пути (диалог «Спросить, куда сохранить» уже выбрал имя).
func SaveDownloadTo(ctx context.Context, client *http.Client, origin, token, path, target string) (string, error) {
	if path == "" {
		return "", errors.New("downloads: путь не выбран")
	}
	u, err := downloadTarget(origin, target)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("downloads: сервер ответил %d", res.StatusCode)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", err
	}
	tmp := path + ".part"
	file, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	_, copyErr := io.Copy(file, res.Body)
	closeErr := file.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(tmp)
		if copyErr != nil {
			return "", copyErr
		}
		return "", closeErr
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	return path, nil
}

// downloadTarget проверяет, что адрес ведёт на выбранный сервер, а не наружу:
// страница не должна заставлять оболочку качать произвольные адреса.
func downloadTarget(origin, target string) (*url.URL, error) {
	base, err := url.Parse(origin)
	if err != nil || base.Scheme == "" || base.Host == "" {
		return nil, errors.New("downloads: неизвестный сервер")
	}
	u, err := url.Parse(target)
	if err != nil {
		return nil, errors.New("downloads: неверный адрес")
	}
	if !u.IsAbs() {
		u = base.ResolveReference(u)
	}
	if u.Scheme != base.Scheme || u.Host != base.Host {
		return nil, errors.New("downloads: чужой адрес")
	}
	return u, nil
}

// ReadDownloadConfig читает downloads.json; отсутствие файла — умолчания.
func ReadDownloadConfig(path string) (DownloadConfig, error) {
	cfg := DefaultDownloadConfig()
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal(b, &cfg); err != nil {
		return DefaultDownloadConfig(), err
	}
	return cfg, nil
}

// WriteDownloadConfig пишет downloads.json атомарно (через .tmp).
func WriteDownloadConfig(path string, cfg DownloadConfig) error {
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
