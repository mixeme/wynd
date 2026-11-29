package desktop

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	// ErrUnknownServer — сервера нет в списке источников.
	ErrUnknownServer = errors.New("unknown server")
	// ErrSelectedServer — текущий источник нельзя убрать до переключения.
	ErrSelectedServer = errors.New("selected server")
	// ErrUnknownSource — неизвестный источник интерфейса.
	ErrUnknownSource = errors.New("unknown interface source")
)

// Источник интерфейса (план 66, функция 9): вшитый клиент из exe или страницы
// выбранного сервера. Вшитый — по умолчанию: клиент больше не зависит от
// версии сервера, а серверный режим остаётся явным выбором для отката.
const (
	SourceEmbedded = "embedded"
	SourceServer   = "server"
)

// Server — добавленный сервер. Токенов и паролей здесь нет: вход живёт в
// сессии клиента, а список серверов — только адреса и имена.
type Server struct {
	Origin           string `json:"origin"`
	Name             string `json:"name"`
	Version          string `json:"version,omitempty"`
	RegistrationMode string `json:"registration_mode,omitempty"`
	// Роли независимы: удаление источника не отключает существующий вход.
	Interface bool      `json:"interface,omitempty"`
	Account   bool      `json:"account,omitempty"`
	Allowed   bool      `json:"allowed,omitempty"`
	AddedAt   time.Time `json:"added_at"`
}

// storeVersion — версия формата servers.json (Н-1, план 71). Файл без поля —
// первая версия: роли выводятся по прежнему правилу; неизвестная версия не
// читается, чтобы будущий формат не разобрать по текущим правилам.
const storeVersion = 2

type storeFile struct {
	Version  int    `json:"version,omitempty"`
	Selected string `json:"selected"`
	// Source — откуда окно берёт страницы: embedded (по умолчанию, в том числе
	// для старых файлов без поля) или server. Выбранный сервер остаётся
	// источником данных в обоих режимах.
	Source  string   `json:"source,omitempty"`
	Servers []Server `json:"servers"`
}

// Store — servers.json в папке настроек. Все изменения пишутся сразу, атомарно
// через временный файл: оборванная запись не оставляет половину списка.
type Store struct {
	mu   sync.Mutex
	path string
	data storeFile
}

// OpenStore читает список; отсутствие файла — пустой список, а не ошибка.
func OpenStore(path string) (*Store, error) {
	s := &Store{path: path, data: storeFile{Version: storeVersion}}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read servers: %w", err)
	}
	if len(b) == 0 {
		return s, nil
	}
	var file storeFile
	if err := json.Unmarshal(b, &file); err != nil {
		return nil, fmt.Errorf("parse servers: %w", err)
	}
	s.data = file
	// Версия формата (Н-1, план 71): файл без поля — первая версия.
	migrated := false
	if s.data.Version > storeVersion {
		return nil, fmt.Errorf("servers: неизвестная версия %d", s.data.Version)
	}
	if s.data.Version == 0 {
		// До разделения ролей все сохранённые серверы были и источниками, и
		// разрешёнными для входа. Сохраняем оба поведения при первом чтении.
		for i := range s.data.Servers {
			server := &s.data.Servers[i]
			if !server.Interface && !server.Account && !server.Allowed {
				server.Interface = true
				server.Account = true
				migrated = true
			}
		}
		s.data.Version = storeVersion
		migrated = true
	}
	// Выбран может быть только источник интерфейса, а не адрес для входа.
	if s.data.Selected != "" {
		i := s.find(s.data.Selected)
		if i < 0 || !s.data.Servers[i].Interface {
			s.data.Selected = ""
		}
	}
	if s.data.Selected == "" {
		for _, server := range s.data.Servers {
			if server.Interface {
				s.data.Selected = server.Origin
				break
			}
		}
	}
	if migrated {
		if err := s.writeLocked(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *Store) find(origin string) int {
	for i, server := range s.data.Servers {
		if server.Origin == origin {
			return i
		}
	}
	return -1
}

// Snapshot — выбранный адрес и копия списка.
func (s *Store) Snapshot() (string, []Server) {
	s.mu.Lock()
	defer s.mu.Unlock()
	servers := make([]Server, len(s.data.Servers))
	copy(servers, s.data.Servers)
	return s.data.Selected, servers
}

// Source — текущий источник интерфейса. Пусто в файле (и в старых записях)
// означает вшитый клиент; серверный режим без выбранного сервера невозможен.
func (s *Store) Source() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sourceLocked()
}

func (s *Store) sourceLocked() string {
	if s.data.Source == SourceServer && s.data.Selected != "" {
		return SourceServer
	}
	return SourceEmbedded
}

// SetSource сохраняет выбор источника интерфейса. Серверный режим требует
// выбранного сервера: без него окно не знает, чьи страницы показывать.
func (s *Store) SetSource(source string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if source != SourceEmbedded && source != SourceServer {
		return ErrUnknownSource
	}
	if source == SourceServer && s.data.Selected == "" {
		return ErrUnknownServer
	}
	s.data.Source = source
	return s.writeLocked()
}

// Put добавляет сервер или обновляет имя; selectIt делает его выбранным.
func (s *Store) Put(server Server, selectIt bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if server.Origin == "" {
		return ErrInvalidAddress
	}
	if server.AddedAt.IsZero() {
		server.AddedAt = time.Now().UTC()
	}
	if i := s.find(server.Origin); i >= 0 {
		previous := s.data.Servers[i]
		server.Interface = server.Interface || previous.Interface
		server.Account = server.Account || previous.Account
		server.Allowed = server.Allowed || previous.Allowed
		s.data.Servers[i] = server
	} else {
		s.data.Servers = append(s.data.Servers, server)
	}
	if selectIt {
		s.data.Selected = server.Origin
	}
	return s.writeLocked()
}

// Select делает источник интерфейса выбранным.
func (s *Store) Select(origin string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.find(origin)
	if i < 0 || !s.data.Servers[i].Interface {
		return ErrUnknownServer
	}
	s.data.Selected = origin
	return s.writeLocked()
}

// ClearSelection снимает выбор, оставляя серверы в списке. Без выбранного
// сервера источник возвращается к вшитому: серверных страниц показывать не от
// кого.
func (s *Store) ClearSelection() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Selected = ""
	s.data.Source = SourceEmbedded
	return s.writeLocked()
}

// Remove убирает сервер; выбранным становится следующий источник.
func (s *Store) Remove(origin string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.find(origin)
	if i < 0 {
		return ErrUnknownServer
	}
	s.data.Servers = append(s.data.Servers[:i], s.data.Servers[i+1:]...)
	if s.data.Selected == origin {
		s.data.Selected = ""
		for _, server := range s.data.Servers {
			if server.Interface {
				s.data.Selected = server.Origin
				break
			}
		}
		if s.data.Selected == "" {
			s.data.Source = SourceEmbedded
		}
	}
	return s.writeLocked()
}

// RemoveInterface снимает только роль источника. Запись остаётся, если адрес
// нужен существующему входу или уже разрешённой проверке входа через прокси.
func (s *Store) RemoveInterface(origin string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.find(origin)
	if i < 0 || !s.data.Servers[i].Interface {
		return ErrUnknownServer
	}
	if s.data.Selected == origin {
		return ErrSelectedServer
	}
	server := s.data.Servers[i]
	server.Interface = false
	if server.Account || server.Allowed {
		s.data.Servers[i] = server
	} else {
		s.data.Servers = append(s.data.Servers[:i], s.data.Servers[i+1:]...)
	}
	return s.writeLocked()
}

func (s *Store) writeLocked() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return fmt.Errorf("create config dir: %w", err)
	}
	b, err := json.MarshalIndent(s.data, "", "\t")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return fmt.Errorf("write servers: %w", err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return fmt.Errorf("replace servers: %w", err)
	}
	return nil
}
